import test from 'node:test';
import assert from 'node:assert/strict';
import { canMarkSourceRecordsMissing } from '../backend/opportunity-discovery';

test('only complete successful source snapshots can mark previous records as missing', () => {
  assert.equal(canMarkSourceRecordsMissing({ status: 'ok' }), true);
  assert.equal(canMarkSourceRecordsMissing({ status: 'ok', snapshotComplete: true }), true);
  assert.equal(canMarkSourceRecordsMissing({ status: 'ok', snapshotComplete: false }), false);
  assert.equal(canMarkSourceRecordsMissing({ status: 'error', snapshotComplete: true }), false);
});
