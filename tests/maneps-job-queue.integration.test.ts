import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SECRET_KEY;

test('MANePS durable queue enforces real PostgreSQL leases, retries and service-role boundaries', async t => {
  assert.ok(supabaseUrl && anonKey && serviceKey, 'Export local Supabase credentials before running integration tests.');
  const host = new URL(supabaseUrl!).hostname;
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(host), 'Refusing to run MANePS queue integration tests against a remote project.');

  const admin = createClient(supabaseUrl!, serviceKey!, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const anon = createClient(supabaseUrl!, anonKey!, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });

  const source = await admin.from('procurement_sources')
    .select('id').eq('source_key', 'maneps').single();
  assert.ifError(source.error);
  assert.ok(source.data?.id, 'MANePS source registry must be installed by migrations.');

  const prefix = 'integration-' + randomUUID();
  const externalIds = Array.from({ length: 7 }, (_, index) => prefix + '-' + index);
  const jobIds: string[] = [];
  const enqueue = async (externalId: string, hash = 'hash-v1') => {
    const result = await admin.rpc('enqueue_procurement_source_jobs', {
      p_source_key: 'maneps',
      p_items: [{
        external_id: externalId,
        index_payload: { external_id: externalId, title: 'Integration fixture' },
        index_hash: hash,
      }],
    });
    assert.ifError(result.error);
    return Number(result.data);
  };
  const claim = async (limit = 1, leaseSeconds = 60) => {
    const result = await admin.rpc('claim_procurement_source_jobs', {
      p_source_key: 'maneps',
      p_limit: limit,
      p_lease_seconds: leaseSeconds,
    });
    assert.ifError(result.error);
    return result.data as Array<{
      id: string;
      external_id: string;
      status: string;
      attempts: number;
      max_attempts: number;
      lease_token: string;
      locked_until: string;
    }>;
  };

  try {
    await t.test('concurrent workers never receive the same job', async () => {
      for (const externalId of externalIds.slice(0, 4)) {
        assert.equal(await enqueue(externalId), 1);
      }
      const [workerA, workerB] = await Promise.all([claim(2), claim(2)]);
      const combined = [...workerA, ...workerB];
      assert.equal(combined.length, 4);
      assert.equal(new Set(combined.map(job => job.id)).size, 4);
      assert.equal(new Set(combined.map(job => job.lease_token)).size, 4);
      jobIds.push(...combined.map(job => job.id));
      for (const job of combined) {
        assert.equal(job.status, 'processing');
        assert.ok(job.locked_until);
      }
    });

    await t.test('expired leases are reclaimed and stale lease tokens are fenced', async () => {
      const original = (await admin.from('procurement_source_jobs')
        .select('id,lease_token').in('id', jobIds).limit(1).single());
      assert.ifError(original.error);
      assert.ok(original.data);
      const expired = await admin.from('procurement_source_jobs')
        .update({ locked_until: new Date(Date.now() - 5_000).toISOString() })
        .eq('id', original.data.id);
      assert.ifError(expired.error);

      const reclaimed = (await claim(1)).find(job => job.id === original.data!.id);
      assert.ok(reclaimed, 'an expired processing job should be claimable again');
      assert.notEqual(reclaimed.lease_token, original.data.lease_token, 'reclaim must issue a new fencing token');

      const staleCompletion = await admin.rpc('complete_procurement_source_job', {
        p_job_id: original.data.id,
        p_lease_token: original.data.lease_token,
        p_detail_payload: { stale: true },
      });
      assert.ifError(staleCompletion.error);
      assert.equal(staleCompletion.data, false, 'a worker with an expired token must not complete the job');

      const currentCompletion = await admin.rpc('complete_procurement_source_job', {
        p_job_id: reclaimed.id,
        p_lease_token: reclaimed.lease_token,
        p_detail_payload: { detail: 'current worker' },
      });
      assert.ifError(currentCompletion.error);
      assert.equal(currentCompletion.data, true);
    });

    await t.test('retry backoff can be resumed and the maximum attempt becomes dead-lettered', async () => {
      const externalId = externalIds[4];
      assert.equal(await enqueue(externalId), 1);
      const inserted = await admin.from('procurement_source_jobs')
        .select('id').eq('source_id', source.data.id).eq('external_id', externalId).single();
      assert.ifError(inserted.error);
      assert.ok(inserted.data);
      jobIds.push(inserted.data.id);

      const setAttempts = await admin.from('procurement_source_jobs')
        .update({ max_attempts: 2 }).eq('id', inserted.data.id);
      assert.ifError(setAttempts.error);

      const first = (await claim(1)).find(job => job.id === inserted.data!.id);
      assert.ok(first);
      const firstFailure = await admin.rpc('fail_procurement_source_job', {
        p_job_id: first.id, p_lease_token: first.lease_token, p_safe_error: 'fixture transient failure',
      });
      assert.ifError(firstFailure.error);
      assert.equal(firstFailure.data, true);

      const releaseBackoff = await admin.from('procurement_source_jobs')
        .update({ next_attempt_at: new Date(Date.now() - 1_000).toISOString() })
        .eq('id', inserted.data.id);
      assert.ifError(releaseBackoff.error);

      const second = (await claim(1)).find(job => job.id === inserted.data!.id);
      assert.ok(second);
      assert.equal(second.attempts, 2);
      const finalFailure = await admin.rpc('fail_procurement_source_job', {
        p_job_id: second.id, p_lease_token: second.lease_token, p_safe_error: 'fixture terminal failure',
      });
      assert.ifError(finalFailure.error);
      assert.equal(finalFailure.data, true);

      const dead = await admin.from('procurement_source_jobs')
        .select('status,attempts,lease_token,locked_until')
        .eq('id', inserted.data.id).single();
      assert.ifError(dead.error);
      assert.equal(dead.data.status, 'dead');
      assert.equal(dead.data.attempts, 2);
      assert.equal(dead.data.lease_token, null);
      assert.equal(dead.data.locked_until, null);
    });

    await t.test('a changed index hash requeues completed work and clears stale detail', async () => {
      const externalId = externalIds[5];
      assert.equal(await enqueue(externalId), 1);
      const first = (await claim(1)).find(job => job.external_id === externalId);
      assert.ok(first);
      const completed = await admin.rpc('complete_procurement_source_job', {
        p_job_id: first.id, p_lease_token: first.lease_token, p_detail_payload: { version: 1 },
      });
      assert.ifError(completed.error);
      assert.equal(completed.data, true);

      assert.equal(await enqueue(externalId, 'hash-v2'), 1);
      const refreshed = await admin.from('procurement_source_jobs')
        .select('status,attempts,detail_payload,index_hash')
        .eq('id', first.id).single();
      assert.ifError(refreshed.error);
      assert.equal(refreshed.data.status, 'pending');
      assert.equal(refreshed.data.attempts, 0);
      assert.equal(refreshed.data.detail_payload, null);
      assert.equal(refreshed.data.index_hash, 'hash-v2');
    });

    await t.test('browser roles cannot inspect or execute internal queue operations', async () => {
      const tableRead = await anon.from('procurement_source_jobs').select('id').limit(1);
      assert.ok(tableRead.error, 'anon must not read internal queue rows');

      const rpcCall = await anon.rpc('claim_procurement_source_jobs', {
        p_source_key: 'maneps', p_limit: 1, p_lease_seconds: 60,
      });
      assert.ok(rpcCall.error, 'anon must not execute the internal worker claim function');
    });
  } finally {
    if (jobIds.length) {
      await admin.from('procurement_source_jobs').delete().in('id', [...new Set(jobIds)]);
    }
    await admin.from('procurement_source_jobs').delete()
      .eq('source_id', source.data.id).in('external_id', externalIds);
  }
});
