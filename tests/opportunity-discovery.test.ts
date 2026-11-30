import test from 'node:test';
import assert from 'node:assert/strict';
import { deduplicateSourceNotices, opportunityGroupingKey, type Opportunity, type OpportunityUpdate } from '../backend/opportunity-discovery';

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
