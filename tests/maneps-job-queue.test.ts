import test from 'node:test';
import assert from 'node:assert/strict';
import { createManepsJobQueue, isManepsQueueUnavailableError, type ClaimedManepsJob } from '../backend/maneps-job-queue';
import { canMarkSourceRecordsMissing } from '../backend/opportunity-discovery';

function mockClient(handler: (name: string, args: Record<string, unknown>) => unknown) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  return {
    calls,
    rpc(name: string, args: Record<string, unknown>) {
      calls.push({ name, args });
      return Promise.resolve({ data: handler(name, args), error: null });
    },
  };
}

test('incomplete MANePS snapshots never mark prior notices missing', () => {
  assert.equal(canMarkSourceRecordsMissing({ status: 'ok', snapshotComplete: false }), false);
  assert.equal(canMarkSourceRecordsMissing({ status: 'error', snapshotComplete: true }), false);
  assert.equal(canMarkSourceRecordsMissing({ status: 'ok', snapshotComplete: true }), true);
  assert.equal(canMarkSourceRecordsMissing({ status: 'ok' }), true);
});

test('enqueue deduplicates OCIDs and hashes index payload deterministically', async () => {
  const client = mockClient((name, args) => {
    assert.equal(name, 'enqueue_procurement_source_jobs');
    return (args.p_items as unknown[]).length;
  });
  const queue = createManepsJobQueue(client);
  const count = await queue.enqueueIndexRecords([
    { ocid: 'ocds-a', title: 'A', buyer: { name: 'Buyer' } },
    { ocid: 'ocds-a', buyer: { name: 'Buyer' }, title: 'A' },
    { ocid: 'ocds-b', title: 'B' },
    { title: 'Missing OCID' },
  ]);
  assert.equal(count, 2);
  const payload = client.calls[0].args.p_items as Array<{ external_id: string; index_hash: string }>;
  assert.deepEqual(payload.map(item => item.external_id), ['ocds-a', 'ocds-b']);
  assert.equal(payload[0].index_hash.length, 64);
});

test('empty enqueue still verifies that the durable queue is installed', async () => {
  const client = mockClient((name, args) => {
    assert.equal(name, 'enqueue_procurement_source_jobs');
    assert.deepEqual(args.p_items, []);
    return 0;
  });
  const queue = createManepsJobQueue(client);
  assert.equal(await queue.enqueueIndexRecords([]), 0);
  assert.equal(client.calls.length, 1);
});

test('enqueue splits large input into bounded batches', async () => {
  const client = mockClient((_name, args) => (args.p_items as unknown[]).length);
  const queue = createManepsJobQueue(client);
  const records = Array.from({ length: 1001 }, (_, i) => ({ ocid: 'ocds-' + i }));
  assert.equal(await queue.enqueueIndexRecords(records), 1001);
  assert.deepEqual(client.calls.map(call => (call.args.p_items as unknown[]).length), [500, 500, 1]);
});

test('claim validates limits and returns only leased processing jobs', async () => {
  const job = {
    id: 'job-1', external_id: 'ocds-1', index_payload: {}, index_hash: 'hash',
    status: 'processing', attempts: 1, max_attempts: 8,
    lease_token: 'lease-1', locked_until: '2026-12-04T12:00:00.000Z', detail_payload: null,
  } as ClaimedManepsJob;
  const client = mockClient(() => [job, { ...job, id: 'bad', lease_token: null }]);
  const queue = createManepsJobQueue(client);
  assert.deepEqual(await queue.claim(10, 120), [job]);
  await assert.rejects(() => queue.claim(0), /Claim limit/);
  await assert.rejects(() => queue.claim(10, 10), /Lease duration/);
});

test('completion and failure are fenced by the exact lease token', async () => {
  const client = mockClient((name, args) => {
    assert.equal(args.p_lease_token, 'lease-current');
    return name === 'complete_procurement_source_job';
  });
  const queue = createManepsJobQueue(client);
  const job = {
    id: 'job-1', external_id: 'ocds-1', index_payload: {}, index_hash: 'hash',
    status: 'processing', attempts: 1, max_attempts: 8,
    lease_token: 'lease-current', locked_until: '2026-12-04T12:00:00.000Z', detail_payload: null,
  } as ClaimedManepsJob;
  assert.equal(await queue.complete(job, { records: [] }), true);
  assert.equal(await queue.fail(job, 'upstream unavailable'), false);
  assert.equal(client.calls[0].args.p_job_id, 'job-1');
  assert.equal(client.calls[1].args.p_safe_error, 'upstream unavailable');
});


test('scan lease acquisition is bounded and release is token-scoped', async () => {
  const client = mockClient((name, args) => {
    if (name === 'acquire_procurement_source_scan_lease') return 'scan-lease';
    assert.equal(name, 'release_procurement_source_scan_lease');
    assert.equal(args.p_lease_token, 'scan-lease');
    return true;
  });
  const queue = createManepsJobQueue(client);
  assert.equal(await queue.acquireScanLease(900), 'scan-lease');
  assert.equal(await queue.releaseScanLease('scan-lease'), true);
  await assert.rejects(() => queue.acquireScanLease(30), /Scan lease duration/);
});

test('missing Supabase client fails closed', async () => {
  const queue = createManepsJobQueue(null);
  await assert.rejects(() => queue.claim(), /Supabase is not configured/);
});

test('only missing queue schema/configuration errors permit legacy fallback', () => {
  assert.equal(isManepsQueueUnavailableError(new Error('Supabase is not configured.')), true);
  assert.equal(isManepsQueueUnavailableError(Object.assign(new Error('Could not find function'), { code: 'PGRST202' })), true);
  assert.equal(isManepsQueueUnavailableError(Object.assign(new Error('relation missing'), { code: '42P01' })), true);
  assert.equal(isManepsQueueUnavailableError(Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' })), false);
  assert.equal(isManepsQueueUnavailableError(new Error('timeout')), false);
});
