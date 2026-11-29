import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOpportunityShadowComparison } from '../backend/opportunity-shadow';
import { readPagedLegacyInventory } from '../backend/legacy-opportunity-inventory';

test('shadow comparison uses the deterministic Phase 2B legacy mapping', () => {
  const report = buildOpportunityShadowComparison([
    { id: 'legacy-a', sourceId: 'ppda', state: 'new' },
    { id: 'legacy-b', sourceId: 'maneps', state: 'imported' },
    { id: 'legacy-c', sourceId: 'pppc', state: 'dismissed' },
  ], [
    { canonical_key: 'legacy:ppda:legacy-a', state: 'new' },
    { canonical_key: 'legacy:maneps:legacy-b', state: 'converted' },
    { canonical_key: 'legacy:pppc:legacy-c', state: 'new' },
    { canonical_key: 'legacy:ppda:unrelated', state: 'new' },
  ]);
  assert.deepEqual(report, {
    legacyCount: 3, canonicalCount: 4, matchedCount: 3,
    missingCanonicalCount: 0, unmatchedCanonicalCount: 1,
    stateMismatchCount: 1, duplicateCanonicalKeyCount: 0, invalidLegacyStateCount: 0, complete: true,
  });
});

test('shadow comparison reports missing rows and duplicate canonical keys', () => {
  const report = buildOpportunityShadowComparison([
    { id: 'legacy-a', sourceId: 'ppda', state: 'new' },
    { id: 'legacy-b', sourceId: 'maneps', state: 'new' },
  ], [
    { canonical_key: 'legacy:ppda:legacy-a', state: 'new' },
    { canonical_key: 'legacy:ppda:legacy-a', state: 'new' },
  ], false);
  assert.equal(report.matchedCount, 1);
  assert.equal(report.missingCanonicalCount, 1);
  assert.equal(report.duplicateCanonicalKeyCount, 1);
  assert.equal(report.complete, false);
});

test('shadow comparison never assumes a match from a similar title or source alone', () => {
  const report = buildOpportunityShadowComparison(
    [{ id: 'legacy-a', sourceId: 'ppda', state: 'new' }],
    [
      { canonical_key: 'legacy:ppda:another-record', state: 'new' },
      { canonical_key: 'legacy:maneps:legacy-a', state: 'new' },
    ],
  );
  assert.equal(report.matchedCount, 0);
  assert.equal(report.missingCanonicalCount, 1);
});


test('shadow comparison flags unsupported legacy workflow states instead of treating them as new', () => {
  const report = buildOpportunityShadowComparison(
    [{ id: 'legacy-a', sourceId: 'ppda', state: 'unexpected-state' }],
    [{ canonical_key: 'legacy:ppda:legacy-a', state: 'new' }],
  );
  assert.equal(report.matchedCount, 1);
  assert.equal(report.invalidLegacyStateCount, 1);
  assert.equal(report.stateMismatchCount, 1);
});

test('unmatched canonical count includes every canonical row without a legacy identity', () => {
  const report = buildOpportunityShadowComparison(
    [{ id: 'legacy-a', sourceId: 'ppda', state: 'new' }],
    [
      { canonical_key: 'legacy:ppda:legacy-a', state: 'new' },
      { canonical_key: 'legacy:unknown:extra', state: 'new' },
      { canonical_key: 'legacy:unknown:extra', state: 'new' },
    ],
  );
  assert.equal(report.unmatchedCanonicalCount, 2);
  assert.equal(report.duplicateCanonicalKeyCount, 1);
});


type InventoryRecord = { id: string; createdAt: string; sourceId?: string; state?: string };

function keysetList(records: InventoryRecord[], onFirstPage?: () => void) {
  let first = true;
  return async ({ limit, cursor }: { limit: number; cursor?: { createdAt: string; id: string } }) => {
    const ordered = [...records].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    const eligible = cursor
      ? ordered.filter(item => item.createdAt < cursor.createdAt
        || (item.createdAt === cursor.createdAt && item.id < cursor.id))
      : ordered;
    const selected = eligible.slice(0, limit + 1);
    const items = selected.slice(0, limit);
    const last = items[items.length - 1];
    if (first) {
      first = false;
      onFirstPage?.();
    }
    return {
      items,
      nextCursor: selected.length > limit && last
        ? { createdAt: last.createdAt, id: last.id }
        : null,
    };
  };
}

test('legacy inventory uses stable keyset pages when new records arrive during traversal', async () => {
  const records: InventoryRecord[] = Array.from({ length: 1205 }, (_, id) => ({
    id: `legacy-${String(id).padStart(4, '0')}`,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, id)).toISOString(),
    sourceId: 'ppda',
    state: 'new',
  }));
  const result = await readPagedLegacyInventory(
    keysetList(records, () => records.push({
      id: 'new-arrival',
      createdAt: new Date(Date.UTC(2027, 0, 1)).toISOString(),
    })),
    { maxRecords: 5000, pageSize: 500 },
  );
  assert.equal(result.items.length, 1205);
  assert.equal(result.complete, true);
  assert.equal(new Set(result.items.map(item => item.id)).size, 1205);
  assert.ok(!result.items.some(item => item.id === 'new-arrival'));
});

test('legacy inventory is incomplete when the configured comparison bound is exceeded', async () => {
  const records: InventoryRecord[] = Array.from({ length: 5001 }, (_, id) => ({
    id: `legacy-${id}`,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, id)).toISOString(),
  }));
  const result = await readPagedLegacyInventory(keysetList(records), { maxRecords: 5000, pageSize: 500 });
  assert.equal(result.items.length, 5000);
  assert.equal(result.complete, false);
});

test('legacy inventory reports an exactly-full bounded inventory as complete', async () => {
  const records: InventoryRecord[] = Array.from({ length: 5000 }, (_, id) => ({
    id: `legacy-${id}`,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, id)).toISOString(),
  }));
  const result = await readPagedLegacyInventory(keysetList(records), { maxRecords: 5000, pageSize: 500 });
  assert.equal(result.items.length, 5000);
  assert.equal(result.complete, true);
});
