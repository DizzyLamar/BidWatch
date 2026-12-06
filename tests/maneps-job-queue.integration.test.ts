import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SECRET_KEY;

test('MANePS durable queue enforces concurrent claims, leases, retries, re-enqueue and service-role boundaries', async () => {
  assert.ok(supabaseUrl && anonKey && serviceKey, 'Export local Supabase credentials before running queue integration tests.');
  const host = new URL(supabaseUrl!).hostname;
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(host), 'Refusing to run queue integration tests against a remote project.');

  const admin = createClient(supabaseUrl!, serviceKey!, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const anon = createClient(supabaseUrl!, anonKey!, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const suffix = randomUUID();
  const ids = {
    concurrent: Array.from({ length: 20 }, (_, index) => `test-${suffix}-parallel-${index}`),
    lease: `test-${suffix}-lease`,
    dead: `test-${suffix}-dead`,
    changed: `test-${suffix}-changed`,
  };
  const allIds = [...ids.concurrent, ids.lease, ids.dead, ids.changed];
  const enqueue = async (externalId: string, hash: string, title = externalId) => {
    const result = await admin.rpc('enqueue_procurement_source_jobs', {
      p_source_key: 'maneps',
      p_items: [{ external_id: externalId, index_hash: hash, index_payload: { title } }],
    });
    assert.ifError(result.error);
    return result.data as number;
  };
  const claim = async (limit: number, leaseSeconds = 30) => {
    const result = await admin.rpc('claim_procurement_source_jobs', {
      p_source_key: 'maneps', p_limit: limit, p_lease_seconds: leaseSeconds,
    });
    assert.ifError(result.error);
    return result.data as Array<{ id: string; external_id: string; attempts: number; lease_token: string }>;
  };
  const readJob = async (externalId: string) => {
    const result = await admin.from('procurement_source_jobs')
      .select('id,status,attempts,max_attempts,lease_token,locked_until,detail_payload,index_hash')
      .eq('external_id', externalId).single();
    assert.ifError(result.error);
    return result.data!;
  };

  try {
    const source = await admin.from('procurement_sources').select('id').eq('source_key', 'maneps').single();
    assert.ifError(source.error);
    assert.ok(source.data, 'The MANePS source registry row must be installed by migrations.');

    const browserRead = await anon.from('procurement_source_jobs').select('id').limit(1);
    assert.ok(browserRead.error, 'Anonymous clients must not read internal source jobs.');
    const browserClaim = await anon.rpc('claim_procurement_source_jobs', {
      p_source_key: 'maneps', p_limit: 1, p_lease_seconds: 30,
    });
    assert.ok(browserClaim.error, 'Anonymous clients must not execute queue worker RPCs.');

    const batch = ids.concurrent.map((external_id, index) => ({
      external_id, index_hash: `hash-${index}`, index_payload: { title: `Parallel ${index}` },
    }));
    const inserted = await admin.rpc('enqueue_procurement_source_jobs', { p_source_key: 'maneps', p_items: batch });
    assert.ifError(inserted.error);
    assert.equal(inserted.data, 20);

    const [first, second] = await Promise.all([claim(10), claim(10)]);
    const claimedIds = [...first, ...second].map(job => job.external_id);
    assert.equal(claimedIds.length, 20);
    assert.equal(new Set(claimedIds).size, 20, 'Concurrent workers must never receive the same live lease.');
    assert.deepEqual(new Set(claimedIds), new Set(ids.concurrent));

    await enqueue(ids.lease, 'lease-hash');
    const [initialLease] = await claim(1);
    assert.equal(initialLease.external_id, ids.lease);
    const leaseRow = await readJob(ids.lease);
    const expired = await admin.from('procurement_source_jobs')
      .update({ locked_until: new Date(Date.now() - 5_000).toISOString() }).eq('id', leaseRow.id);
    assert.ifError(expired.error);

    const [reclaimed] = await claim(1);
    assert.equal(reclaimed.external_id, ids.lease);
    assert.notEqual(reclaimed.lease_token, initialLease.lease_token, 'Expired leases must be fenced with a new token.');
    const staleCompletion = await admin.rpc('complete_procurement_source_job', {
      p_job_id: leaseRow.id, p_lease_token: initialLease.lease_token, p_detail_payload: { records: [] },
    });
    assert.ifError(staleCompletion.error);
    assert.equal(staleCompletion.data, false, 'A stale worker must not complete a reclaimed job.');

    const currentCompletion = await admin.rpc('complete_procurement_source_job', {
      p_job_id: leaseRow.id, p_lease_token: reclaimed.lease_token, p_detail_payload: { records: [{ id: 'detail-1' }] },
    });
    assert.ifError(currentCompletion.error);
    assert.equal(currentCompletion.data, true);
    assert.equal((await readJob(ids.lease)).status, 'completed');

    await enqueue(ids.dead, 'dead-hash');
    const deadRow = await admin.from('procurement_source_jobs').update({ max_attempts: 1 })
      .eq('external_id', ids.dead).select('id').single();
    assert.ifError(deadRow.error);
    const [deadClaim] = await claim(1);
    assert.equal(deadClaim.external_id, ids.dead);
    const failed = await admin.rpc('fail_procurement_source_job', {
      p_job_id: deadRow.data.id, p_lease_token: deadClaim.lease_token, p_safe_error: 'integration failure',
    });
    assert.ifError(failed.error);
    assert.equal(failed.data, true);
    const deadState = await readJob(ids.dead);
    assert.equal(deadState.status, 'dead');
    assert.equal(deadState.attempts, 1);

    await enqueue(ids.changed, 'original-hash');
    const [changedClaim] = await claim(1);
    assert.equal(changedClaim.external_id, ids.changed);
    const changedRow = await readJob(ids.changed);
    const done = await admin.rpc('complete_procurement_source_job', {
      p_job_id: changedRow.id, p_lease_token: changedClaim.lease_token, p_detail_payload: { records: [{ id: 'old' }] },
    });
    assert.ifError(done.error);
    assert.equal(done.data, true);

    await enqueue(ids.changed, 'updated-hash', 'Updated notice');
    const refreshed = await readJob(ids.changed);
    assert.equal(refreshed.status, 'pending');
    assert.equal(refreshed.attempts, 0);
    assert.equal(refreshed.detail_payload, null);
    assert.equal(refreshed.index_hash, 'updated-hash');
  } finally {
    const source = await admin.from('procurement_sources').select('id').eq('source_key', 'maneps').maybeSingle();
    if (source.data) {
      await admin.from('procurement_source_jobs').delete()
        .eq('source_id', source.data.id).in('external_id', allIds);
    }
  }
});
