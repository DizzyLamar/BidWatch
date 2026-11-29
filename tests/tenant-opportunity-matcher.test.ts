import test from 'node:test';
import assert from 'node:assert/strict';
import { matchOpportunityToOrganisation, type BaseOpportunityClassification, type TenantOpportunityEvidence, type TenantMatchingProfile } from '../backend/tenant-opportunity-matcher';

const evidence: TenantOpportunityEvidence = {
  title: 'Supply, installation and configuration of network security equipment',
  description: 'Firewall, endpoint protection and managed cybersecurity services.',
  buyerName: 'Malawi Revenue Authority',
  geography: 'Malawi',
  category: 'Cybersecurity',
};

const base: BaseOpportunityClassification = {
  relevanceScore: 82,
  categories: ['Cybersecurity', 'IT Infrastructure'],
  matchedTerms: ['firewall', 'endpoint protection'],
  fitLevel: 'direct',
  reason: 'Matched cybersecurity and infrastructure capability areas.',
};

function profile(overrides: Partial<TenantMatchingProfile> = {}): TenantMatchingProfile {
  return { profileVersion: 1, ...overrides };
}

test('an empty profile preserves the baseline classifier result', () => {
  const result = matchOpportunityToOrganisation(evidence, base, profile());
  assert.equal(result.decision, 'matched');
  assert.equal(result.fitLevel, 'direct');
  assert.equal(result.relevanceScore, 82);
  assert.equal(result.profileVersion, 1);
  assert.deepEqual(result.reasonCodes, ['profile_match']);
});

test('tenant category and custom term preferences produce explainable matches', () => {
  const result = matchOpportunityToOrganisation(evidence, base, profile({
    profileVersion: 3,
    capabilityCategories: ['Cybersecurity'],
    capabilityTerms: ['endpoint protection'],
    preferredBuyers: ['Malawi Revenue Authority'],
    geographies: ['Malawi'],
  }));
  assert.equal(result.decision, 'matched');
  assert.deepEqual(result.preferenceSignals, [
    'capability_category', 'capability_term', 'preferred_buyer', 'preferred_geography',
  ]);
  assert.ok(result.matchedTerms.includes('endpoint protection'));
  assert.equal(result.classifierVersion, 'rules-v2');
});

test('explicit excluded category takes precedence over positive capability matches', () => {
  const result = matchOpportunityToOrganisation(evidence, base, profile({
    capabilityCategories: ['Cybersecurity'],
    excludedCategories: ['Cybersecurity'],
  }));
  assert.equal(result.decision, 'excluded');
  assert.deepEqual(result.reasonCodes, ['excluded_category']);
  assert.equal(result.fitLevel, null);
});

test('raw evidence category is excluded even when baseline categories are empty', () => {
  const result = matchOpportunityToOrganisation({
    title: 'General procurement notice',
    category: 'Cybersecurity',
  }, {
    relevanceScore: 90,
    categories: [],
    matchedTerms: [],
    fitLevel: 'direct',
    reason: 'Baseline category unavailable',
  }, profile({ excludedCategories: ['Cybersecurity'] }));
  assert.equal(result.decision, 'excluded');
  assert.deepEqual(result.reasonCodes, ['excluded_category']);
});

test('explicit excluded terms and buyers prevent a match', () => {
  const termResult = matchOpportunityToOrganisation(evidence, base, profile({
    capabilityTerms: ['firewall'],
    excludedTerms: ['endpoint protection'],
  }));
  assert.equal(termResult.decision, 'excluded');
  assert.deepEqual(termResult.reasonCodes, ['excluded_term']);

  const buyerResult = matchOpportunityToOrganisation(evidence, base, profile({
    capabilityCategories: ['Cybersecurity'],
    excludedBuyers: ['Malawi Revenue Authority'],
  }));
  assert.equal(buyerResult.decision, 'excluded');
  assert.deepEqual(buyerResult.reasonCodes, ['excluded_buyer']);
});

test('unknown buyer or geography does not become an implicit exclusion', () => {
  const result = matchOpportunityToOrganisation({
    title: 'Cybersecurity assessment and penetration testing',
    description: 'Vulnerability assessment services',
  }, {
    relevanceScore: 60,
    categories: ['Cybersecurity'],
    matchedTerms: ['penetration testing'],
    fitLevel: 'direct',
    reason: 'Cybersecurity signal',
  }, profile({
    capabilityCategories: ['Cybersecurity'],
    preferredBuyers: ['Known Authority'],
    geographies: ['Northern Region'],
  }));
  assert.equal(result.decision, 'matched');
  assert.deepEqual(result.preferenceSignals, ['capability_category']);
});

test('partner-only category detection is case-insensitive even when baseline fit says direct', () => {
  const result = matchOpportunityToOrganisation({
    title: 'Supply of laptops and ICT equipment',
    category: 'ICT Hardware',
  }, {
    relevanceScore: 45,
    categories: ['ict hardware'],
    matchedTerms: ['laptops'],
    fitLevel: 'direct',
    reason: 'Baseline classifier did not identify partner delivery.',
  }, profile({
    capabilityCategories: ['ICT Hardware'],
    partnerInterest: false,
  }));
  assert.equal(result.decision, 'excluded');
  assert.deepEqual(result.reasonCodes, ['partner_opportunities_disabled']);
});

test('raw evidence category participates in positive matching when baseline categories are empty', () => {
  const result = matchOpportunityToOrganisation({
    title: 'General procurement notice',
    category: 'Cybersecurity',
  }, {
    relevanceScore: 75,
    categories: [],
    matchedTerms: [],
    fitLevel: 'peripheral',
    reason: 'Baseline classifier omitted category.',
  }, profile({ capabilityCategories: ['Cybersecurity'] }));
  assert.equal(result.decision, 'matched');
  assert.deepEqual(result.matchedCategories, ['cybersecurity']);
  assert.deepEqual(result.preferenceSignals, ['capability_category']);
});

test('partner-only opportunities are excluded when partner interest is disabled', () => {
  const result = matchOpportunityToOrganisation({
    title: 'Supply of laptops and ICT equipment',
    category: 'ICT Hardware',
  }, {
    relevanceScore: 45,
    categories: ['ICT Hardware'],
    matchedTerms: ['laptops'],
    fitLevel: 'partner',
    reason: 'Hardware opportunity',
  }, profile({
    capabilityCategories: ['ICT Hardware'],
    partnerInterest: false,
  }));
  assert.equal(result.decision, 'excluded');
  assert.deepEqual(result.reasonCodes, ['partner_opportunities_disabled']);
});

test('minimum relevance threshold returns insufficient evidence without mutating lifecycle state', () => {
  const result = matchOpportunityToOrganisation(evidence, base, profile({
    capabilityCategories: ['Cybersecurity'],
    minimumRelevanceScore: 90,
  }));
  assert.equal(result.decision, 'insufficient_evidence');
  assert.deepEqual(result.reasonCodes, ['below_minimum_relevance']);
  assert.equal(result.relevanceScore, 82);
});

test('the same canonical evidence is evaluated independently for different organisations', () => {
  const direct = matchOpportunityToOrganisation(evidence, base, profile({
    capabilityCategories: ['Cybersecurity'],
  }));
  const excluded = matchOpportunityToOrganisation(evidence, base, profile({
    capabilityCategories: ['Software & Development'],
    excludedTerms: ['firewall'],
  }));
  assert.equal(direct.decision, 'matched');
  assert.equal(excluded.decision, 'excluded');
  assert.notDeepEqual(direct, excluded);
});


test('non-finite profile version and threshold values fall back safely', () => {
  const result = matchOpportunityToOrganisation(evidence, base, profile({
    profileVersion: Number.POSITIVE_INFINITY,
    minimumRelevanceScore: Number.NaN,
  }));
  assert.equal(result.profileVersion, 1);
  assert.equal(result.decision, 'matched');
});


test('short capability terms match as complete tokens', () => {
  const result = matchOpportunityToOrganisation({
    title: 'AI procurement advisory and automation services',
  }, {
    relevanceScore: 70,
    categories: [],
    matchedTerms: [],
    fitLevel: 'peripheral',
    reason: 'No baseline category.',
  }, profile({ capabilityTerms: ['AI'] }));
  assert.equal(result.decision, 'matched');
  assert.deepEqual(result.preferenceSignals, ['capability_term']);
  assert.ok(result.matchedTerms.includes('ai'));
});

test('short excluded terms match complete tokens but not substrings', () => {
  const excluded = matchOpportunityToOrganisation({
    title: 'AI implementation services',
  }, {
    relevanceScore: 70,
    categories: [],
    matchedTerms: [],
    fitLevel: 'peripheral',
    reason: 'No baseline category.',
  }, profile({ excludedTerms: ['AI'] }));
  assert.equal(excluded.decision, 'excluded');
  assert.deepEqual(excluded.reasonCodes, ['excluded_term']);

  const unrelated = matchOpportunityToOrganisation({
    title: 'Chair procurement and office furniture',
  }, {
    relevanceScore: 70,
    categories: [],
    matchedTerms: [],
    fitLevel: 'peripheral',
    reason: 'No baseline category.',
  }, profile({ excludedTerms: ['AI'] }));
  assert.equal(unrelated.decision, 'matched');
});

test('capability and exclusion phrases cannot span separate evidence fields', () => {
  const baseWithoutCategory: BaseOpportunityClassification = {
    relevanceScore: 70,
    categories: [],
    matchedTerms: [],
    fitLevel: 'peripheral',
    reason: 'No baseline category.',
  };
  const splitEvidence = {
    title: 'AI',
    description: 'services for public institutions',
  };
  const falsePositiveMatch = matchOpportunityToOrganisation(
    splitEvidence,
    baseWithoutCategory,
    profile({ capabilityTerms: ['AI services'] }),
  );
  assert.equal(falsePositiveMatch.decision, 'insufficient_evidence');

  const falsePositiveExclusion = matchOpportunityToOrganisation(
    splitEvidence,
    baseWithoutCategory,
    profile({ excludedTerms: ['AI services'] }),
  );
  assert.equal(falsePositiveExclusion.decision, 'matched');

  const sameFieldMatch = matchOpportunityToOrganisation(
    { title: 'AI services for public institutions' },
    baseWithoutCategory,
    profile({ capabilityTerms: ['AI services'] }),
  );
  assert.equal(sameFieldMatch.decision, 'matched');
  assert.deepEqual(sameFieldMatch.preferenceSignals, ['capability_term']);
});

test('buyer and geography preferences use phrase boundaries rather than arbitrary substrings', () => {
  const result = matchOpportunityToOrganisation({
    title: 'Cybersecurity assessment',
    buyerName: 'Commonwealth Bank',
    geography: 'Northern Malawi',
  }, {
    relevanceScore: 50,
    categories: ['Cybersecurity'],
    matchedTerms: ['cybersecurity'],
    fitLevel: 'direct',
    reason: 'Cybersecurity signal',
  }, profile({
    capabilityCategories: ['Cybersecurity'],
    excludedBuyers: ['Health'],
    preferredBuyers: ['Healthy Systems'],
    geographies: ['North'],
  }));
  assert.equal(result.decision, 'matched');
  assert.deepEqual(result.preferenceSignals, ['capability_category']);
});


test('partner-only opportunities require explicit opt-in', () => {
  const result = matchOpportunityToOrganisation({
    title: 'Supply of laptops and ICT equipment',
    category: 'ICT Hardware',
  }, {
    relevanceScore: 45,
    categories: ['ICT Hardware'],
    matchedTerms: ['laptops'],
    fitLevel: 'partner',
    reason: 'Hardware opportunity',
  }, profile({ capabilityCategories: ['ICT Hardware'] }));
  assert.equal(result.decision, 'excluded');
  assert.deepEqual(result.reasonCodes, ['partner_opportunities_disabled']);
});
