import test from 'node:test';
import assert from 'node:assert/strict';
import { canMarkSourceRecordsMissing, classifyTender, deduplicateSourceNotices, extractNextPageUrl, filterOpportunitySourceResultsForIndustry, filterOpportunityUpdatesForIndustry, mapWithConcurrency, normalizeOpportunityReadLimit, opportunityGroupingKey, type Opportunity, type OpportunitySourceResult, type OpportunityUpdate } from '../backend/opportunity-discovery';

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

test('ICT industry receives ICT capability categories rather than the unfiltered feed', () => {
  const updates = [
    opportunity({ id: 'cyber', categories: ['Cybersecurity'] }),
    opportunity({ id: 'software', categories: ['Software & Development'] }),
    opportunity({ id: 'construction', categories: [] }),
  ];
  assert.deepEqual(
    filterOpportunityUpdatesForIndustry(updates, 'ICT and technology').map(item => item.id),
    ['cyber', 'software'],
  );
});

test('Cybersecurity industry receives only cybersecurity-classified notices', () => {
  const updates = [
    opportunity({ id: 'cyber', categories: ['Cybersecurity'] }),
    opportunity({ id: 'infra', categories: ['IT Infrastructure'] }),
    opportunity({ id: 'software', categories: ['Software & Development'] }),
  ];
  assert.deepEqual(
    filterOpportunityUpdatesForIndustry(updates, 'Cybersecurity').map(item => item.id),
    ['cyber'],
  );
});

test('general procurement and legacy organisations retain the broad feed', () => {
  const updates = [
    opportunity({ id: 'cyber', categories: ['Cybersecurity'] }),
    opportunity({ id: 'infra', categories: ['IT Infrastructure'] }),
  ];
  assert.equal(filterOpportunityUpdatesForIndustry(updates, null), updates);
  assert.equal(filterOpportunityUpdatesForIndustry(updates, 'General procurement'), updates);
  assert.equal(filterOpportunityUpdatesForIndustry(updates, 'legacy custom value'), updates);
});

test('construction organisations receive construction opportunities rather than unrelated ICT notices', () => {
  const updates = [
    opportunity({ id: 'cyber', categories: ['Cybersecurity'] }),
    opportunity({ id: 'works', categories: ['Construction & Engineering'] }),
  ];
  assert.deepEqual(
    filterOpportunityUpdatesForIndustry(updates, 'Construction and engineering').map(item => item.id),
    ['works'],
  );
});

test('manufacturing, healthcare and education industry filters map to their own capability categories', () => {
  const updates = [
    opportunity({ id: 'manufacturing', categories: ['Manufacturing & Industrial'] }),
    opportunity({ id: 'healthcare', categories: ['Healthcare & Medical'] }),
    opportunity({ id: 'education', categories: ['Education & Training'] }),
    opportunity({ id: 'cyber', categories: ['Cybersecurity'] }),
  ];
  assert.deepEqual(filterOpportunityUpdatesForIndustry(updates, 'Manufacturing').map(item => item.id), ['manufacturing']);
  assert.deepEqual(filterOpportunityUpdatesForIndustry(updates, 'Healthcare').map(item => item.id), ['healthcare']);
  assert.deepEqual(filterOpportunityUpdatesForIndustry(updates, 'Education').map(item => item.id), ['education']);
});

test('classification distinguishes physical security equipment from cybersecurity', () => {
  const physical = classifyTender({
    title: 'Supply and installation of CCTV and biometric access control system',
    description: 'Supply, installation, configuration and commissioning of CCTV cameras and access control equipment.',
  });
  assert.ok(physical.categories.includes('Physical Security & Access Control'));
  assert.equal(physical.categories.includes('Cybersecurity'), false);

  const cyber = classifyTender({
    title: 'Supply and implementation of network firewall and security monitoring solution',
    description: 'Network security, SIEM monitoring and incident response capability.',
  });
  assert.ok(cyber.categories.includes('Cybersecurity'));
});

test('classifier identifies construction, manufacturing, healthcare and education procurement', () => {
  const cases = [
    {
      fields: { title: 'Construction of bridges and culverts', description: 'Civil engineering and road construction works.' },
      category: 'Construction & Engineering' as const,
    },
    {
      fields: { title: 'Supply of industrial milling plant', description: 'Food processing equipment and production line machinery.' },
      category: 'Manufacturing & Industrial' as const,
    },
    {
      fields: { title: 'Supply and delivery of medical supplies', description: 'Hospital and clinical medical consumables.' },
      category: 'Healthcare & Medical' as const,
    },
    {
      fields: { title: 'Supply of textbooks and teaching materials', description: 'Educational materials and classroom learning resources.' },
      category: 'Education & Training' as const,
    },
  ];
  for (const item of cases) {
    const classification = classifyTender(item.fields);
    assert.ok(classification.categories.includes(item.category), item.category + ' was not classified');
  }
});

test('scan results apply the same industry filter without changing source extraction counts', () => {
  const result: OpportunitySourceResult = {
    sourceId: 'ppda',
    source: 'PPDA',
    sourceUrl: 'https://ppda.mw/tenders',
    status: 'ok',
    accessMethod: 'public-page',
    notices: [
      opportunity({ id: 'cyber', categories: ['Cybersecurity'] }),
      opportunity({ id: 'infra', categories: ['IT Infrastructure'] }),
    ],
    fetchedCount: 10,
    parsedCount: 10,
    relevantCount: 2,
    failedCount: 0,
    durationMs: 100,
    checkedAt: '2026-01-01T00:00:00.000Z',
    message: 'Fetched 10 records.',
  };
  const [filtered] = filterOpportunitySourceResultsForIndustry([result], 'Cybersecurity');
  assert.deepEqual(filtered.notices.map(item => item.id), ['cyber']);
  assert.equal(filtered.fetchedCount, 10);
  assert.equal(filtered.parsedCount, 10);
  assert.equal(filtered.relevantCount, 1);
});

test('incomplete MANePS snapshots never mark previously discovered records as missing', () => {
  assert.equal(canMarkSourceRecordsMissing({ status: 'ok' }), true);
  assert.equal(canMarkSourceRecordsMissing({ status: 'ok', snapshotComplete: false }), false);
  assert.equal(canMarkSourceRecordsMissing({ status: 'error', snapshotComplete: true }), false);
});

test('opportunity list read limit honours small requests and caps the repository ceiling', () => {
  assert.equal(normalizeOpportunityReadLimit(120), 120);
  assert.equal(normalizeOpportunityReadLimit(5000), 5000);
  assert.equal(normalizeOpportunityReadLimit(9000), 5000);
  assert.equal(normalizeOpportunityReadLimit(0), 1);
  assert.equal(normalizeOpportunityReadLimit(-20), 1);
  assert.equal(normalizeOpportunityReadLimit(Number.NaN), 5000);
});

test('publisher next-page links are followed only when explicitly identified', () => {
  assert.equal(
    extractNextPageUrl('<a rel="next" href="/tenders/page/2/">Continue</a>', 'https://example.mw/tenders'),
    'https://example.mw/tenders/page/2/',
  );
  assert.equal(
    extractNextPageUrl('<a class="next page-numbers" href="?page=3">Next »</a>', 'https://example.mw/tenders'),
    'https://example.mw/tenders?page=3',
  );
  assert.equal(
    extractNextPageUrl('<a href="/notice/next-quarter">Next quarter procurement plan</a>', 'https://example.mw/tenders'),
    '',
  );
  assert.equal(
    extractNextPageUrl('<a rel="next" href="https://untrusted.example/page/2">Next</a>', 'https://example.mw/tenders'),
    '',
  );
});
