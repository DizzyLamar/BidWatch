export type TenantMatchingProfile = {
  profileVersion: number;
  capabilityCategories?: string[];
  capabilityTerms?: string[];
  excludedCategories?: string[];
  excludedTerms?: string[];
  preferredBuyers?: string[];
  excludedBuyers?: string[];
  geographies?: string[];
  minimumRelevanceScore?: number;
  partnerInterest?: boolean;
};

export type BaseOpportunityClassification = {
  relevanceScore: number;
  categories: string[];
  matchedTerms: string[];
  fitLevel: 'direct' | 'partner' | 'peripheral';
  reason: string;
};

export type TenantOpportunityEvidence = {
  title: string;
  description?: string;
  buyerName?: string;
  geography?: string;
  category?: string;
};

export type TenantMatchResult = {
  decision: 'matched' | 'excluded' | 'insufficient_evidence';
  fitLevel: 'direct' | 'partner' | 'peripheral' | null;
  relevanceScore: number;
  profileVersion: number;
  classifierVersion: string;
  matchedCategories: string[];
  matchedTerms: string[];
  preferenceSignals: string[];
  reasonCodes: string[];
  reason: string;
};

const DIRECT_CATEGORIES = new Set([
  'software & development', 'cybersecurity', 'it support',
  'data & analytics', 'digital services', 'consulting',
]);
const PARTNER_CATEGORIES = new Set([
  'ict hardware', 'it infrastructure', 'telecommunications',
]);

function normalize(value: unknown): string {
  return String(value ?? '').slice(0, 100000).normalize('NFKC').toLocaleLowerCase('en')
    .replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
}

function boundedList(values: unknown, maxItems = 64, maxLength = 120): string[] {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.slice(0, maxItems)
    .map(value => normalize(value).slice(0, maxLength))
    .filter(Boolean))];
}

function containsTerm(haystack: string, term: string): boolean {
  const normalized = normalize(term);
  if (!normalized) return false;
  // Word boundaries avoid matching short terms inside unrelated words.
  const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(^|[^\\p{L}\\p{N}])' + escaped + '($|[^\\p{L}\\p{N}])', 'u').test(haystack);
}

export function matchOpportunityToOrganisation(
  evidence: TenantOpportunityEvidence,
  base: BaseOpportunityClassification,
  profile: TenantMatchingProfile,
  classifierVersion = 'rules-v2',
): TenantMatchResult {
  const score = Number.isFinite(base.relevanceScore)
    ? Math.max(0, Math.min(100, base.relevanceScore))
    : 0;
  const categories = boundedList(base.categories, 100, 120);
  const categoryText = normalize(evidence.category);
  // The raw source category is independent evidence and must participate in
  // positive matching even when the baseline classifier omitted it.
  const evidenceCategories = [...new Set([
    ...categories,
    ...(categoryText ? [categoryText] : []),
  ])];
  // Bound each untrusted evidence field before concatenation, not only after
  // joining, so a single oversized source field cannot force a huge allocation.
  // Match each bounded evidence field independently so a phrase cannot be
  // fabricated by concatenating the end of one field with the start of another.
  const searchableFields = [
    evidence.title, evidence.description, evidence.buyerName,
    evidence.geography, evidence.category,
  ].map(value => normalize(String(value ?? '').slice(0, 20000))).filter(Boolean);
  const buyer = normalize(evidence.buyerName);

  const excludedCategories = boundedList(profile.excludedCategories);
  const excludedTerms = boundedList(profile.excludedTerms);
  const excludedBuyers = boundedList(profile.excludedBuyers);
  const categoryExclusions = [...new Set([
    ...categories.filter(category => excludedCategories.includes(normalize(category))),
    ...(categoryText && excludedCategories.includes(categoryText) ? [categoryText] : []),
  ])];
  const termExclusions = excludedTerms.filter(term => searchableFields.some(field => containsTerm(field, term)));
  const buyerExclusions = excludedBuyers.filter(name => buyer && containsTerm(buyer, name));

  const baseResult = {
    relevanceScore: score,
    profileVersion: Number.isFinite(profile.profileVersion)
      ? Math.max(1, Math.trunc(profile.profileVersion))
      : 1,
    classifierVersion: String(classifierVersion).slice(0, 80),
    matchedCategories: evidenceCategories,
    matchedTerms: boundedList(base.matchedTerms, 100, 120),
    preferenceSignals: [] as string[],
  };

  if (categoryExclusions.length || termExclusions.length || buyerExclusions.length) {
    const reasonCodes = [
      ...(categoryExclusions.length ? ['excluded_category'] : []),
      ...(termExclusions.length ? ['excluded_term'] : []),
      ...(buyerExclusions.length ? ['excluded_buyer'] : []),
    ];
    return {
      ...baseResult,
      decision: 'excluded',
      fitLevel: null,
      reasonCodes,
      reason: 'Excluded by explicit organisation profile rules: ' + reasonCodes.join(', ') + '.',
    };
  }

  const configuredCategories = boundedList(profile.capabilityCategories);
  const configuredTerms = boundedList(profile.capabilityTerms);
  const categoryMatches = evidenceCategories.filter(category => configuredCategories.includes(normalize(category)));
  const termMatches = configuredTerms.filter(term => searchableFields.some(field => containsTerm(field, term)));
  const hasPositivePreferences = configuredCategories.length > 0 || configuredTerms.length > 0;
  const positiveMatch = !hasPositivePreferences || categoryMatches.length > 0 || termMatches.length > 0;

  const minimumScore = Number.isFinite(profile.minimumRelevanceScore)
    ? Math.max(0, Math.min(100, profile.minimumRelevanceScore as number))
    : 0;
  if (score < minimumScore) {
    return {
      ...baseResult,
      decision: 'insufficient_evidence',
      fitLevel: null,
      reasonCodes: ['below_minimum_relevance'],
      reason: 'Base relevance score is below the organisation minimum.',
    };
  }

  if (!positiveMatch) {
    return {
      ...baseResult,
      decision: 'insufficient_evidence',
      fitLevel: null,
      reasonCodes: ['no_profile_capability_match'],
      reason: 'No configured organisation category or capability term matched the opportunity evidence.',
    };
  }

  const partnerOnly = base.fitLevel === 'partner'
    || (categoryMatches.length > 0 && categoryMatches.every(category => PARTNER_CATEGORIES.has(normalize(category))));
  if (partnerOnly && profile.partnerInterest !== true) {
    return {
      ...baseResult,
      decision: 'excluded',
      fitLevel: null,
      reasonCodes: ['partner_opportunities_disabled'],
      reason: 'The opportunity appears to require a partner delivery model, which this profile has disabled.',
    };
  }

  const preferenceSignals = [
    ...(categoryMatches.length ? ['capability_category'] : []),
    ...(termMatches.length ? ['capability_term'] : []),
    ...(boundedList(profile.preferredBuyers).some(name => buyer && containsTerm(buyer, name))) ? ['preferred_buyer'] : [],
    ...(boundedList(profile.geographies).some(place => containsTerm(normalize(evidence.geography), place))) ? ['preferred_geography'] : [],
  ];
  const fitLevel = partnerOnly ? 'partner'
    : evidenceCategories.some(category => DIRECT_CATEGORIES.has(normalize(category))) || termMatches.length ? 'direct'
    : base.fitLevel || 'peripheral';

  return {
    ...baseResult,
    decision: 'matched',
    fitLevel,
    matchedCategories: evidenceCategories,
    matchedTerms: boundedList([...boundedList(base.matchedTerms, 100, 120), ...termMatches], 100, 120),
    preferenceSignals,
    reasonCodes: ['profile_match'],
    reason: 'Matched using ' + (preferenceSignals.length ? preferenceSignals.join(', ') : 'the baseline opportunity classification') + '.',
  };
}
