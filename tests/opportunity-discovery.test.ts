import test from 'node:test';
import assert from 'node:assert/strict';
import { deduplicateSourceNotices, mapWithConcurrency, opportunityGroupingKey, type Opportunity, type OpportunityUpdate } from '../backend/opportunity-discovery';

function opportunity(overrides: Partial<OpportunityUpdate> = {}): OpportunityUpdate {
  return {
    id: 'record-1',
    title: 'Supply of network switches',
    organisation: 'Ministry of Health',
    reference: 'MOH/ICT/01/2026',
    sourceId: 'ppda',
    source: 'PPDA',
    sourceUrl: 'https://ppda.mw/tenders',
    matchedTerms: ['network'],
    state: 'new',
    firstSeenAt: '2026-01-01T00:00:00.000Z',
    lastSeenAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('same reference and buyer corroborate across sources', () => {
  assert.equal(
    opportunityGroupingKey(opportunity({ sourceId: 'ppda' })),
    opportunityGroupingKey(opportunity({ sourceId: 'maneps' })),
  );
});

test('reference without buyer remains source-scoped', () => {
  const first = opportunity({ organisation: undefined, sourceId: 'ppda' });
  const second = opportunity({ organisation: undefined, sourceId: 'maneps' });
  assert.notEqual(opportunityGroupingKey(first), opportunityGroupingKey(second));
  assert.equal(
    opportunityGroupingKey(first),
    opportunityGroupingKey(opportunity({ organisation: undefined, sourceId: 'ppda' })),
  );
});

test('same canonical notice URL corroborates across sources', () => {
  const first = opportunity({ reference: undefined, organisation: undefined, url: 'https://example.mw/notice/1#documents', sourceId: 'ppda' });
  const second = opportunity({ reference: undefined, organisation: undefined, url: 'https://example.mw/notice/1', sourceId: 'maneps' });
  assert.equal(opportunityGroupingKey(first), opportunityGroupingKey(second));
});

test('content-hash identity corroborates across sources only when a hash exists', () => {
  const first = opportunity({ reference: undefined, organisation: undefined, url: undefined, contentHash: 'abc123', sourceId: 'ppda' });
  const second = opportunity({ reference: undefined, organisation: undefined, url: undefined, contentHash: 'abc123', sourceId: 'maneps' });
  assert.equal(opportunityGroupingKey(first), opportunityGroupingKey(second));
  assert.notEqual(
    opportunityGroupingKey(opportunity({ reference: undefined, organisation: undefined, url: undefined, sourceId: 'ppda' })),
    opportunityGroupingKey(opportunity({ reference: undefined, organisation: undefined, url: undefined, sourceId: 'maneps' })),
  );
});

test('source notice deduplication preserves more than 100 unique matches', () => {
  const notices: Opportunity[] = Array.from({ length: 125 }, (_, index) => ({
    title: 'ICT procurement notice ' + index,
    reference: 'ICT/' + index,
    sourceId: 'maneps',
    source: 'MANePS',
    sourceUrl: 'https://maneps.mw/procurement-notice',
    matchedTerms: ['ICT'],
  }));
  const deduplicated = deduplicateSourceNotices(notices);
  assert.equal(deduplicated.length, 125);
  assert.deepEqual(deduplicateSourceNotices([...notices, notices[0]]), deduplicated);
});

test('bounded mapper respects concurrency and preserves input order', async () => {
  let active = 0;
  let peak = 0;
  const result = await mapWithConcurrency([0, 1, 2, 3, 4, 5], 2, async value => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 2));
    active -= 1;
    return value * 10;
  });
  assert.equal(peak, 2);
  assert.deepEqual(result, [0, 10, 20, 30, 40, 50]);
});

test('bounded mapper continues after an individual item failure when handled by mapper', async () => {
  const result = await mapWithConcurrency([1, 2, 3], 2, async value => {
    try {
      if (value === 2) throw new Error('one record failed');
      return { value, failed: false };
    } catch {
      return { value, failed: true };
    }
  });
  assert.deepEqual(result, [
    { value: 1, failed: false },
    { value: 2, failed: true },
    { value: 3, failed: false },
  ]);
});
