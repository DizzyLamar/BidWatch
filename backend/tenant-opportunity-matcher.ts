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
  'Software & Development', 'Cybersecurity', 'IT Support',
  'Data & Analytics', 'Digital Services', 'Consulting',
]);
const PARTNER_CATEGORIES = new Set([
  'ICT Hardware', 'IT Infrastructure', 'Telecommunications',
]);

function normalize(value: unknown): string {
  return String(value ?? '').normalize('NFKC').toLocaleLowerCase('en')
    .replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function containsTerm(haystack: string, term: string): boolean {
  const normalized = normalize(term);
  if (!normalized || normalized.length < 3) return false;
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
  const categories = unique(base.categories);
  const categoryText = normalize(evidence.category);
  const searchable = normalize([
    evidence.title, evidence.description, evidence.buyerName,
    evidence.geography, evidence.category,
  ].filter(Boolean).join(' '));
  const buyer = normalize(evidence.buyerName);

  const excludedCategories = unique((profile.excludedCategories || []).map(normalize).filter(Boolean));
  const excludedTerms = unique((profile.excludedTerms || []).map(normalize).filter(Boolean));
  const excludedBuyers = unique((profile.excludedBuyers || []).map(normalize).filter(Boolean));
  const categoryExclusions = categories.filter(category => excludedCategories.includes(normalize(category))
    || (categoryText && excludedCategories.includes(categoryText)));
  const termExclusions = excludedTerms.filter(term => containsTerm(searchable, term));
  const buyerExclusions = excludedBuyers.filter(name => buyer && (buyer === name || buyer.includes(name)));

  const baseResult = {
    relevanceScore: score,
    profileVersion: Number.isFinite(profile.profileVersion)
      ? Math.max(1, Math.trunc(profile.profileVersion))
      : 1,
    classifierVersion,
    matchedCategories: categories,
    matchedTerms: unique(base.matchedTerms),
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

  const configuredCategories = unique((profile.capabilityCategories || []).map(normalize).filter(Boolean));
  const configuredTerms = unique((profile.capabilityTerms || []).map(normalize).filter(Boolean));
  const categoryMatches = categories.filter(category => configuredCategories.includes(normalize(category)));
  const termMatches = configuredTerms.filter(term => containsTerm(searchable, term));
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
    || (categoryMatches.length > 0 && categoryMatches.every(category => PARTNER_CATEGORIES.has(category)));
  if (partnerOnly && profile.partnerInterest === false) {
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
    ...(profile.preferredBuyers || []).some(name => normalize(name) && buyer && buyer.includes(normalize(name))) ? ['preferred_buyer'] : [],
    ...(profile.geographies || []).some(place => normalize(place) && normalize(evidence.geography).includes(normalize(place))) ? ['preferred_geography'] : [],
  ];
  const fitLevel = partnerOnly ? 'partner'
    : categories.some(category => DIRECT_CATEGORIES.has(category)) || termMatches.length ? 'direct'
    : base.fitLevel || 'peripheral';

  return {
    ...baseResult,
    decision: 'matched',
    fitLevel,
    matchedCategories: categories,
    matchedTerms: unique([...base.matchedTerms, ...termMatches]),
    preferenceSignals,
    reasonCodes: ['profile_match'],
    reason: 'Matched using ' + (preferenceSignals.length ? preferenceSignals.join(', ') : 'the baseline opportunity classification') + '.',
  };
}
