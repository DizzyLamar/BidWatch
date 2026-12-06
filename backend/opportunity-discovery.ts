import { db } from './runtime';
import { manepsJobQueue } from './maneps-job-queue';

export const OPPORTUNITY_SOURCES = [
  { id: 'maneps', name: 'MANePS procurement notices', url: 'https://maneps.mw/procurement-notice', kind: 'api' as const },
  { id: 'ppda', name: 'PPDA procurement notices', url: 'https://ppda.mw/tenders', kind: 'public' as const },
  { id: 'malawi-gov', name: 'Malawi Government tenders', url: 'https://www.malawi.gov.mw/index.php/resources/publications/tenders', kind: 'public' as const },
  { id: 'careersmw', name: 'Careers Malawi tenders & bids', url: 'https://careersmw.com/tenders-and-non-consultancy-services/', kind: 'public' as const },
  { id: 'careersmw-consultancies', name: 'Careers Malawi consultancies', url: 'https://careersmw.com/consultancies-tenders/', kind: 'public' as const },
] as const;

export type RelevanceLevel = 'high' | 'medium' | 'low';
export type FitLevel = 'direct' | 'partner' | 'peripheral';
export type CapabilityCategory =
  | 'IT Support' | 'Telecommunications' | 'Data & Analytics' | 'Digital Services' | 'Consulting'
  | 'Physical Security & Access Control' | 'Construction & Engineering'
  | 'Manufacturing & Industrial' | 'Healthcare & Medical' | 'Education & Training';
  | 'IT Support' | 'Telecommunications' | 'Data & Analytics' | 'Digital Services' | 'Consulting';

type Classification = {
  relevanceScore: number;
  relevanceLevel: RelevanceLevel;
  fitLevel: FitLevel;
  categories: CapabilityCategory[];
  matchedTerms: string[];
  matchedSections: string[];
  reason: string;
};

const CATEGORY_TERMS: Record<CapabilityCategory, string[]> = {
  Cybersecurity: ['cybersecurity','cyber security','information security','penetration testing','penetration test','vulnerability assessment','security assessment','security audit','soc','siem','endpoint security','edr','xdr','firewall','network security','identity and access management','iam','zero trust','privileged access','mfa','multi-factor authentication','data protection','privacy','digital forensics','incident response','iso 27001','pci dss','dlp','managed detection','managed security','cloud security'],
  Cybersecurity: ['cybersecurity','cyber security','information security','penetration testing','penetration test','vulnerability assessment','security assessment','security audit','soc','siem','endpoint security','edr','xdr','firewall','network security','identity and access management','iam','zero trust','privileged access','mfa','multi-factor authentication','data protection','privacy','digital forensics','incident response','iso 27001','pci dss','dlp','managed detection','managed security','cloud security','access control','biometric','cctv','surveillance','smart gate','truck parking','parking management','stock management system','real time stock management','fleet management','vehicle tracking','pos system','point of sale','electronic records','document management','digital registration','telemetry','iot','radio communication','pabx','public address system','generator monitoring','ups battery'],
  'IT Infrastructure': ['server','data centre','data center','network','router','switch','wireless','wi-fi','wifi','structured cabling','lan','wan','cloud','backup','disaster recovery','business continuity','ups','virtualization','virtualisation','storage'],
  'ICT Hardware': ['ict equipment','ict devices','computer','computers','desktop','laptop','tablet','printer','scanner','server equipment','storage device','computer accessories','communication gadgets','hardware'],
  'IT Support': ['ict support','it support','technical support','helpdesk','help desk','managed services','maintenance','computer maintenance','software maintenance','hardware maintenance','system administration','repair and maintenance','it consulting'],
  Telecommunications: ['internet services','internet connectivity','connectivity','telecommunications','telecommunication','pabx','voip','voice over ip','communication system'],
  'Digital Services': ['digital transformation','digital services','online platform','e-commerce','online system','electronic system','digital platform','online portal','fleet management','vehicle tracking','pos system','point of sale','electronic records','document management','digital registration','stock management system'],
  'Digital Services': ['digital transformation','digital services','online platform','e-commerce','online system','electronic system','digital platform','online portal'],
  'Physical Security & Access Control': ['access control system','access control','biometric access','biometric system','cctv','closed circuit television','video surveillance','surveillance system','smart gate','gate barrier','truck parking system','parking access system','security scanner','x-ray baggage scanner','intrusion detection','perimeter security','alarm system','security cameras'],
  'Construction & Engineering': ['construction works','civil works','civil engineering','building works','building construction','road works','road construction','road rehabilitation','bridge construction','bridges','culverts','water reticulation','water infrastructure','plumbing','painting','roofing','masonry','carpentry','architectural design','quantity surveying','structural engineering','construction supervision','renovation works','rehabilitation works','borehole construction','irrigation scheme'],
  'Manufacturing & Industrial': ['manufacturing equipment','industrial machinery','production line','processing plant','milling plant','fabrication','machine tools','factory equipment','industrial equipment','plant and machinery','food processing equipment','packaging equipment','agro-processing','textile machinery','welding equipment'],
  'Healthcare & Medical': ['medical supplies','medical equipment','medicines','pharmaceuticals','pharmaceutical products','vaccine','vaccines','laboratory equipment','diagnostic equipment','hospital equipment','surgical equipment','medical consumables','x-ray equipment','radiology equipment','pathology equipment','blood bank equipment','patient monitoring equipment','clinical equipment'],
  'Education & Training': ['educational materials','teaching materials','learning materials','textbooks','school furniture','classroom furniture','school supplies','training services','vocational training','e-learning','learning management system','school management system','curriculum development','education technology'],
  Consulting: ['ict consultancy','it consultancy','technology consulting','ict consulting','cybersecurity consulting','information security consultancy','advisory services','technology advisory'],
};

const SECTION_WEIGHTS: Record<string, number> = { title: 5, description: 3, scope: 4, requirements: 3, category: 3 };
const WEAK_CONTEXT_TERMS = ['computer-generated','electronic submission','digital copy','submit electronically','email correspondence','online application','electronic copy'];
const CONSTRUCTION_TERMS = ['construction','civil works','building works','road works','roads','bridge','bridges','water reticulation','plumbing','painting','roofing','masonry','carpentry','architectural','quantity surveying','structural engineering','mixed-use development'];
const DIRECT_CATEGORIES = new Set<CapabilityCategory>(['Software & Development','Cybersecurity','IT Support','Data & Analytics','Digital Services','Consulting']);
const PARTNER_CATEGORIES = new Set<CapabilityCategory>(['ICT Hardware','IT Infrastructure','Telecommunications']);

export type Opportunity = {
  title?: string; organisation?: string; reference?: string; deadline?: string; description?: string;
  noticeType?: string; url?: string; sourceId: string; source: string; sourceUrl: string;
  matchedTerms: string[]; matchedSections?: string[]; categories?: CapabilityCategory[];
  details?: { publishedAt?: string; procurementMethod?: string; documents?: Array<{ title: string; url: string }> };
  relevanceScore?: number; relevanceLevel?: RelevanceLevel; fitLevel?: FitLevel;
  classificationReason?: string; classifierVersion?: string; rawText?: string; contentHash?: string; externalId?: string;
};

export type OpportunitySourceResult = {
  sourceId: string; source: string; sourceUrl: string;
  status: 'ok' | 'authentication_required' | 'error';
  accessMethod: 'public-page' | 'public-ocds-api';
  notices: Opportunity[];
  fetchedCount: number;
  parsedCount: number;
  relevantCount: number;
  failedCount: number;
  snapshotComplete?: boolean;
  durationMs: number;
  checkedAt: string;
  message: string;
};

export type OpportunityUpdate = Opportunity & {
  id: string; state: 'new' | 'imported' | 'dismissed'; firstSeenAt: string; lastSeenAt: string; importedTenderId?: string;
};
export type OpportunityChange = {
  id: string; opportunityUpdateId: string; reference?: string; title?: string; source: string;
  changedFields: string[]; before: Record<string, unknown>; after: Record<string, unknown>; detectedAt: string;
};
export type OpportunitySourceRun = OpportunitySourceResult & { id: string; scanType: 'scheduled' | 'manual' };

function text(value: unknown) { return String(value ?? '').replace(/\s+/g, ' ').trim(); }
function firstString(...values: unknown[]) { return values.map(text).find(Boolean) || ''; }
function normalizeForMatch(value: string) { return text(value).toLowerCase().replace(/[–—]/g, '-'); }
function dateString(value: unknown) { const candidate = text(value); if (!candidate) return ''; const time = new Date(candidate).getTime(); return Number.isFinite(time) ? new Date(time).toISOString() : ''; }
function activeEnough(candidate: Record<string, unknown>) {
  const status = text(candidate.status || candidate.procurementStatus).toLowerCase();
  if (/cancel|closed|complete|terminated|awarded|contracted|finalised|finalized/.test(status)) return false;
  const deadline = dateString(candidate.deadline);
  return !deadline || new Date(deadline).getTime() >= Date.now() - 86400000;
}
function hashContent(value: string) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) { hash ^= value.charCodeAt(i); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0).toString(16);
}

export function classifyTender(fields: { title: string; description: string; scope?: string; requirements?: string; category?: string }): Classification {
  const sections = [
    ['title', normalizeForMatch(fields.title)], ['description', normalizeForMatch(fields.description)],
    ['scope', normalizeForMatch(fields.scope || '')], ['requirements', normalizeForMatch(fields.requirements || '')],
    ['category', normalizeForMatch(fields.category || '')],
  ] as const;
  const constructionHeavy = CONSTRUCTION_TERMS.some(term => sections.some(([, value]) => value.includes(term)));
  const scores = new Map<CapabilityCategory, number>();
  const matched = new Map<string, Set<string>>();

  for (const [category, terms] of Object.entries(CATEGORY_TERMS) as Array<[CapabilityCategory, string[]]>) {
    for (const term of terms) for (const [section, value] of sections) {
      if (!value.includes(term)) continue;
      scores.set(category, (scores.get(category) || 0) + (SECTION_WEIGHTS[section] || 1));
      const sectionMatches = matched.get(term) || new Set<string>();
      sectionMatches.add(section); matched.set(term, sectionMatches);
    }
  }

  const strongCategories = Array.from(scores.entries()).filter(([, score]) => score >= 4).sort((a, b) => b[1] - a[1]);
  const matchedTerms = Array.from(matched.keys()).sort((a, b) => {
    const score = (term: string) => Array.from(scores.entries()).find(([category]) => CATEGORY_TERMS[category].includes(term))?.[1] || 0;
    return score(b) - score(a);
  }).slice(0, 16);
  if (constructionHeavy && !explicitCyber && !strongCategories.some(([category]) => category === 'Construction & Engineering')) relevanceScore = Math.max(0, relevanceScore - 12);
  const explicitCyber = strongCategories.some(([category]) => category === 'Cybersecurity');
  if (constructionHeavy && !explicitCyber && strongCategories.length) relevanceScore = Math.max(0, relevanceScore - 12);
  const weakContextHits = WEAK_CONTEXT_TERMS.filter(term => sections.some(([, value]) => value.includes(term)));
  if (weakContextHits.length && !strongCategories.length) relevanceScore = 0;

  const categories = strongCategories.slice(0, 4).map(([category]) => category);
  const relevanceLevel: RelevanceLevel = relevanceScore >= 24 ? 'high' : relevanceScore >= 10 ? 'medium' : 'low';
  const fitLevel: FitLevel = categories.some(category => DIRECT_CATEGORIES.has(category)) ? 'direct'
    : categories.some(category => PARTNER_CATEGORIES.has(category)) ? 'partner' : 'peripheral';
  const matchedSections = Array.from(new Set(matchedTerms.flatMap(term => Array.from(matched.get(term) || []))));
  let reason = categories.length
    ? 'Matched ' + categories.slice(0, 3).join(', ') + ' capability areas from the tender content.'
    : 'No strong technology capability signal was found.';
  if (constructionHeavy && !explicitCyber) reason += ' Construction/civil-work signals reduced the technology relevance score.';
  if (weakContextHits.length && !categories.length) reason += ' Generic electronic/online wording was treated as weak context rather than an ICT opportunity.';

  return { relevanceScore, relevanceLevel, fitLevel, categories, matchedTerms, matchedSections, reason };
}

function normalizeCandidate(candidate: Record<string, unknown>, sourceId: string, source: string, sourceUrl: string, externalId = '', rawText = ''): Opportunity | null {
  const title = firstString(candidate.title, candidate.name);
  const description = firstString(candidate.description, candidate.summary, candidate.scope, candidate.title);
  const scope = firstString(candidate.scope, candidate.deliverables);
  const requirements = firstString(candidate.requirements, candidate.eligibility);
  const category = text(candidate.category);
  if (!title || !activeEnough({ ...candidate, deadline: candidate.deadline })) return null;
  const classification = classifyTender({ title, description, scope, requirements, category });
  if (classification.relevanceScore < 4) return null;
  const deadline = dateString(candidate.deadline);
  const reference = firstString(candidate.reference, candidate.tenderId, candidate.id, externalId);
  const normalizedRaw = text(rawText).slice(0, 30000);
  return {
    title, organisation: firstString(candidate.organisation, candidate.buyerName, candidate.buyer), reference, deadline,
    description, noticeType: firstString(candidate.noticeType, candidate.procurementMethod, 'Procurement notice'),
    url: firstString(candidate.url, sourceUrl), sourceId, source, sourceUrl,
    matchedTerms: classification.matchedTerms, matchedSections: classification.matchedSections,
    classificationReason: classification.reason, classifierVersion: 'rules-v3',
    relevanceLevel: classification.relevanceLevel, fitLevel: classification.fitLevel,
    classificationReason: classification.reason, classifierVersion: 'rules-v2',
    rawText: normalizedRaw, contentHash: hashContent(normalizedRaw || [title, description, reference].join('|')),
    externalId: externalId || reference || title,
  };
}

function extractMarkdownLinks(content: string) {
  const links: Array<{ title: string; url: string }> = [];
  const seen = new Set<string>();
  const markdown = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  for (const match of content.matchAll(markdown)) {
    const title = text(match[1]); const url = text(match[2]);
    if (!title || !url || seen.has(url)) continue;
    seen.add(url); links.push({ title, url });
  }
  return links;
}

async function fetchJson(url: string, init: RequestInit = {}) {
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal, headers: { Accept: 'application/json', ...(init.headers || {}) } });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return await response.json();
  } finally { clearTimeout(timer); }
}

async function fetchText(url: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'text/html,application/xhtml+xml' },
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

function decodeHtml(value: string) {
  return value
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|li|td|th|tr|h[1-6])>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#8217;/gi, "'")
    .replace(/&#8211;/gi, '-')
    .replace(/&#8212;/gi, '—')
    .replace(/\s+/g, ' ')
    .trim();
}

function absoluteUrl(value: string, base: string) {
  try { return new URL(value, base).toString(); } catch { return ''; }
}

function extractDate(value: string) {
  const normalized = value.replace(/(\d{1,2})(st|nd|rd|th)/gi, '$1');
  const patterns = [
    /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{1,2}:\d{2}(?::\d{2})?)?\b/,
    /\b\d{1,2}[\/-]\d{1,2}[\/-]\d{4}\b/,
    /\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{4}\b/i,
    /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2},?\s+\d{4}\b/i,
  ];
  for (const pattern of patterns) {
    const match = normalized.match(pattern);
    if (!match) continue;
    const parsed = new Date(match[0]).getTime();
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  return '';
}

function extractDeadline(value: string) {
  const context = value.match(/(?:deadline|closing\s+(?:date|time)?|submission\s+(?:deadline|date|time)|bid\s+closing|tender\s+closing|proposal\s+due|due\s+date)[^.;]{0,220}/i)?.[0] || value;
  return extractDate(context);
}

function extractReference(value: string) {
  const match = value.match(/(?:procurement\s+reference(?:\s+number)?|reference\s*(?:number|no\.?)|procurement\s+number|tender\s*(?:no\.?|number))\s*[:#-]?\s*([A-Z0-9][A-Z0-9/_ .-]{3,100})/i);
  return match ? match[1].replace(/\s+/g, ' ').trim().replace(/[.,;:]+$/, '') : '';
}

function extractOrganisation(value: string) {
  const patterns = [
    /(?:employer|procuring\s+entity|contracting\s+authority|procurement\s+entity|purchasing\s+entity|procuring\s+agency)\s*[:\-]\s*([^.;\n]{3,180})/i,
    /(?:the\s+)?(?:Malawi\s+Revenue\s+Authority|National\s+Food\s+Reserve\s+Agency|University\s+of\s+Malawi|SADC\s+Secretariat|Ministry\s+of\s+[A-Z][A-Za-z &'’-]{2,100}|Roads\s+Authority|Electricity\s+Supply\s+Corporation\s+of\s+Malawi(?:\s+Limited)?)/i,
  ];
  for (const pattern of patterns) {
    const match = value.match(pattern);
    if (match) return text(match[1] || match[0]);
  }
  return '';
}

function extractRows(html: string) {
  const rows: Array<{ cells: string[]; links: string[] }> = [];
  for (const row of html.match(/<tr[\s\S]*?<\/tr>/gi) || []) {
    const cells = (row.match(/<(?:td|th)[^>]*>[\s\S]*?<\/(?:td|th)>/gi) || []).map(decodeHtml).filter(Boolean);
    if (cells.length < 2) continue;
    const links = Array.from(row.matchAll(/href\s*=\s*["']([^"']+)["']/gi)).map(match => match[1]);
    rows.push({ cells, links });
  }
  return rows;
}

function linkCandidates(html: string, baseUrl: string) {
  const candidates: Array<{ title: string; url: string }> = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = absoluteUrl(match[1], baseUrl);
    const title = decodeHtml(match[2]);
    if (!url || !title || title.length < 12 || title.length > 320 || seen.has(url)) continue;
    if (/^(home|login|contact|about|read more|details|download|subscribe|next|previous)$/i.test(title)) continue;
    seen.add(url);
    candidates.push({ title, url });
  }
  return candidates;
export function extractNextPageUrl(html: string, baseUrl: string): string {
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attributes = match[1];
    const href = attributes.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1] || '';
    if (!href) continue;
    const rel = attributes.match(/\brel\s*=\s*["']([^"']+)["']/i)?.[1] || '';
    const ariaLabel = attributes.match(/\baria-label\s*=\s*["']([^"']+)["']/i)?.[1] || '';
    const title = attributes.match(/\btitle\s*=\s*["']([^"']+)["']/i)?.[1] || '';
    const className = attributes.match(/\bclass\s*=\s*["']([^"']+)["']/i)?.[1] || '';
    const linkText = decodeHtml(match[2]).replace(/\s+/g, ' ').trim();
    const explicitNext = /\bnext\b/i.test(rel + ' ' + ariaLabel + ' ' + title + ' ' + className);
    const nextText = /^(?:next(?:\s*(?:page|»|›|→|&raquo;))?|older(?:\s+posts?)?|»|›|→)$/i.test(linkText);
    if (!explicitNext && !nextText) continue;
    const resolved = absoluteUrl(href, baseUrl);
    try {
      if (new URL(resolved).origin === new URL(baseUrl).origin) return resolved;
    } catch {
      // Ignore malformed pagination links and keep looking for a valid one.
    }
  }
  return '';
}

const MAX_PUBLIC_LISTING_PAGES = 3;

async function fetchPublicListingPages(startUrl: string) {
  const pages: Array<{ url: string; html: string }> = [];
  const seen = new Set<string>();
  let nextUrl = startUrl;
  let failedCount = 0;
  while (nextUrl && pages.length < MAX_PUBLIC_LISTING_PAGES && !seen.has(nextUrl)) {
    seen.add(nextUrl);
    try {
      const html = await fetchText(nextUrl);
      pages.push({ url: nextUrl, html });
      nextUrl = extractNextPageUrl(html, nextUrl);
    } catch {
      failedCount += 1;
      break;
    }
  }
  return { pages, failedCount, hasMore: Boolean(nextUrl && pages.length >= MAX_PUBLIC_LISTING_PAGES) };
}

function publicCandidates(html: string, source: typeof OPPORTUNITY_SOURCES[number], pageUrl = source.url) {

function publicCandidates(html: string, source: typeof OPPORTUNITY_SOURCES[number]) {
  const candidates: Array<Record<string, unknown>> = [];
  for (const row of extractRows(html)) {
    const joined = row.cells.join(' ');
    const headerOnly = row.cells.every(cell => /^(title|institution|reference(?: no\.?)?|publish(?:ed)? date|closing date|attachment)$/i.test(cell));
    if (headerOnly) continue;
    candidates.push({
      title: row.cells[0],
      organisation: row.cells[1],
      reference: row.cells[2],
      publishedAt: extractDate(row.cells[3] || ''),
      deadline: extractDeadline(joined),
      url: absoluteUrl(row.links[0] || '', pageUrl) || pageUrl,
      noticeType: 'Procurement notice',
      url: absoluteUrl(row.links[0] || '', source.url) || source.url,
    });
  return linkCandidates(html, pageUrl).map(link => ({
  if (candidates.length) return candidates;
  return linkCandidates(html, source.url).map(link => ({
    title: link.title,
    organisation: '',
    reference: extractReference(link.title),
    publishedAt: extractDate(link.title),
    deadline: extractDeadline(link.title),
    description: link.title,
    noticeType: 'Procurement notice',
    url: link.url,
  }));
export function deduplicateSourceNotices(notices: Opportunity[]): Opportunity[] {
  const unique = new Map<string, Opportunity>();
  for (const item of notices) {
    unique.set((item.reference + '|' + item.url + '|' + item.title).toLowerCase(), item);
  }
  return Array.from(unique.values());
}

}

function sourceResult(source: typeof OPPORTUNITY_SOURCES[number], started: number, rawCount: number, parsedCount: number, notices: Opportunity[], failedCount: number, message: string, status: 'ok' | 'error' = 'ok', accessMethod: 'public-page' | 'public-ocds-api' = 'public-page'): OpportunitySourceResult {
  return {
    sourceId: source.id, source: source.name, sourceUrl: source.url, status, accessMethod, notices,
    fetchedCount: rawCount, parsedCount, relevantCount: notices.length, failedCount,
    durationMs: Date.now() - started, checkedAt: new Date().toISOString(), message,
  };
}

async function scanCareersMalawiPage(
  source: typeof OPPORTUNITY_SOURCES[number],
): Promise<OpportunitySourceResult> {
  const started = Date.now();

  // Careers Malawi protects individual article pages with a 403 in some
  // environments. The category listing remains public and exposes stable
  // numeric post IDs in the article URLs. Use those IDs with the WordPress
  // REST API so we get the full article body without crawling protected
    const listing = await fetchPublicListingPages(source.url);
    if (!listing.pages.length) throw new Error('No Careers Malawi listing page could be fetched.');
    const linksByUrl = new Map<string, { title: string; url: string }>();
    for (const page of listing.pages) {
      for (const link of linkCandidates(page.html, page.url)
        .filter(link => link.url.startsWith('https://careersmw.com/'))
        .filter(link => !/\/page\/\d+\/?$|\/category\/|\/tag\//i.test(link.url))) {
        linksByUrl.set(link.url, link);
      }
    }
    const links = Array.from(linksByUrl.values());
      .filter(link => link.url.startsWith('https://careersmw.com/'))
      .filter(link => !/\/page\/\d+\/?$|\/category\/|\/tag\//i.test(link.url));

    const postIds = Array.from(new Set(
      links
        .map(link => link.url.match(/\/(\d+)(?:-\d+)?\/?$/)?.[1] || '')
        .filter(Boolean),
    ));
    const listingLinkByTitle = new Map(
      links.map(link => [normalizeForMatch(link.title), link.url]),
    );

    let failed = listing.failedCount;
    let parsed = 0;
    let failed = 0;

    // WordPress accepts up to 100 IDs in one request. Batch defensively in
    // case the listing grows beyond that.
    for (let offset = 0; offset < postIds.length; offset += 100) {
      const ids = postIds.slice(offset, offset + 100);
      if (!ids.length) continue;

      try {
        const apiUrl =
          'https://careersmw.com/wp-json/wp/v2/posts?include=' +
          encodeURIComponent(ids.join(',')) +
          '&per_page=100&orderby=date&order=desc&_fields=id,date,link,title,content';
        const payload = await fetchJson(apiUrl);
        const posts = Array.isArray(payload)
          ? payload as Array<Record<string, unknown>>
          : [];

        for (const post of posts) {
          try {
            const titleObj = post.title && typeof post.title === 'object'
              ? post.title as Record<string, unknown> : {};
            const contentObj = post.content && typeof post.content === 'object'
              ? post.content as Record<string, unknown> : {};
            const title = decodeHtml(text(titleObj.rendered));
            const articleHtml = text(contentObj.rendered);
            const articleText = decodeHtml(articleHtml);
            if (!title || !articleText) {
              failed += 1;
              continue;
            }
            parsed += 1;

            const candidate = {
              title,
              organisation: extractOrganisation(articleText),
              reference: extractReference(articleText),
              deadline: extractDeadline(articleText),
              publishedAt: dateString(post.date),
              description: articleText.slice(0, 12000),
              noticeType: source.id === 'careersmw-consultancies'
                ? 'Tender / consultancy'
                : 'Tender / bid',
              // IMPORTANT: use the URL from the actual tender/consultancy
              // category listing, not post.link from the generic WordPress API.
              // Careers Malawi can reuse numeric WordPress IDs across content
              // types; post.link has previously resolved to a job such as
              // /215999/ even when the listing entry was a tender.
              url: listingLinkByTitle.get(normalizeForMatch(title)) || '',
            };

            const notice = normalizeCandidate(
              candidate,
              source.id,
              source.name,
              source.url,
              text(candidate.reference) || text(post.id),
              articleText,
            );

            if (notice) {
              const documentLinks: Array<{ title: string; url: string }> = [];
              const seenDocuments = new Set<string>();
              for (const match of articleHtml.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
                const url = absoluteUrl(match[1], firstString(post.link) || source.url);
                const linkTitle = decodeHtml(match[2]);
                if (!url || !linkTitle || seenDocuments.has(url)) continue;
                if (!/^https:\/\/careersmw\.com\//i.test(url)) continue;
                if (/download|document|attachment|pdf|docx?|xlsx?|tender|rfp|quotation|proposal/i.test(url + ' ' + linkTitle)) {
                  seenDocuments.add(url);
                  documentLinks.push({ title: linkTitle, url });
                }
              }

              notice.details = {
                publishedAt: dateString(candidate.publishedAt),
                procurementMethod: /national competitive bidding|ncb/i.test(articleText)
                  ? 'National Competitive Bidding'
                  : /request for proposals|rfp/i.test(articleText)
                    ? 'Request for Proposals'
                    : /request for quotations|rfq/i.test(articleText)
                      ? 'Request for Quotations'
                      : '',
                documents: documentLinks.slice(0, 20),
              };
              notices.push(notice);
            }
          } catch {
            failed += 1;
          }
        }
      } catch {
        // Keep the source visible as a successful listing fetch even if the
        // REST API batch is temporarily unavailable; title-only candidates
        // provide a degraded but useful discovery result.
        for (const link of links.slice(offset, offset + 100)) {
          try {
            const title = text(link.title);
            if (!title) continue;
            const notice = normalizeCandidate(
              {
                title,
                organisation: '',
                reference: extractReference(title),
                deadline: extractDeadline(title),
                description: title,
                noticeType: source.id === 'careersmw-consultancies'
                  ? 'Tender / consultancy'
                  : 'Tender / bid',
                url: link.url,
              },
              source.id,
              source.name,
              source.url,
              extractReference(title),
              title,
            );
            if (notice) notices.push(notice);
          } catch {
            failed += 1;
          }
        }
      }
    const unique = deduplicateSourceNotices(notices);
      );
    }

    return sourceResult(
      source,
      started,
      unique,
      parsed || links.length,
      Array.from(unique.values()).slice(0, 100),
      failed,
      'Careers Malawi ' +
        ' unique notice links across ' + listing.pages.length + ' page(s)' +
        (listing.hasMore ? ' (stopped at the ' + MAX_PUBLIC_LISTING_PAGES + '-page safety cap)' : '') +
        '; WordPress API parsed ' + parsed +
        (listing.failedCount ? '; ' + listing.failedCount + ' listing page request(s) failed' : '') +
        '; ' + unique.length +
        ' records; WordPress API parsed ' + parsed +
        '; ' + unique.size +
        ' matched the technology classifier.',
    );
  } catch (error) {
    return sourceResult(
      source,
      started,
      0,
      0,
      [],
      1,
      'Careers Malawi ' +
        (source.id === 'careersmw-consultancies' ? 'consultancies' : 'tenders') +
        ' could not be scanned: ' +
        (error instanceof Error ? error.message : String(error)),
      'error',
    );
  }
}

async function scanCareersMalawi(): Promise<OpportunitySourceResult[]> {
  return Promise.all([
    scanCareersMalawiPage(tenderSource),
    scanCareersMalawiPage(consultancySource),
  ]);
    await scanCareersMalawiPage(consultancySource),
  ];
}
async function scanPublicPage(source: typeof OPPORTUNITY_SOURCES[number]): Promise<OpportunitySourceResult> {
    const listing = await fetchPublicListingPages(source.url);
    if (!listing.pages.length || listing.pages.every(page => page.html.length < 120)) {
      return sourceResult(source, started, 0, 0, [], Math.max(1, listing.failedCount), 'The public listing pages did not expose enough procurement content for extraction.', 'error');
    }
    const raw = listing.pages.flatMap(page =>
      page.html.length >= 120 ? publicCandidates(page.html, source, page.url) : [],
    );
    if (html.length < 120) return sourceResult(source, started, 0, 0, [], 1, 'The public page did not expose enough procurement content for extraction.', 'error');
    const raw = publicCandidates(html, source);
    const unique = deduplicateSourceNotices(notices);
    const unique = new Map<string, Opportunity>();
    for (const item of notices) unique.set((item.reference + '|' + item.url + '|' + item.title).toLowerCase(), item);
    // A candidate rejected by the classifier is still a successfully parsed
    // procurement notice. "failedCount" is reserved for extraction/fetch
    // failures, so source health does not report irrelevant notices as errors.
    return sourceResult(
      source,
      started,
      unique,
      listing.failedCount,
      Array.from(unique.values()).slice(0, 100),
        ? 'Fetched and parsed ' + raw.length + ' public records across ' + listing.pages.length + ' page(s)' +
          (listing.hasMore ? ' (stopped at the ' + MAX_PUBLIC_LISTING_PAGES + '-page safety cap)' : '') +
          (listing.failedCount ? '; ' + listing.failedCount + ' listing page request(s) failed' : '') +
          '; ' + unique.length + ' matched the technology classifier.'
        : 'Source responded successfully across ' + listing.pages.length + ' page(s) but exposed no procurement records to the deterministic extractor.',
        ? 'Fetched and parsed ' + raw.length + ' public records; ' + unique.size + ' matched the technology classifier.'
        : 'Source responded successfully but exposed no procurement records to the deterministic extractor.',
    );
  } catch (error) {
    return sourceResult(source, started, 0, 0, [], 1, 'The public source could not be scanned: ' + (error instanceof Error ? error.message : 'unknown source error'), 'error');
  }
}

function extractOcdsCandidates(payload: unknown): Array<Record<string, unknown>> {
  const candidates: Array<Record<string, unknown>> = []; const seen = new Set<string>();
  const walk = (node: unknown, inheritedOcid = '') => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const item of node) walk(item, inheritedOcid); return; }
    const obj = node as Record<string, unknown>;
    const ocid = firstString(obj.ocid, inheritedOcid);
    const release = obj.compiledRelease && typeof obj.compiledRelease === 'object' ? obj.compiledRelease as Record<string, unknown> : obj;
    const tender = release.tender && typeof release.tender === 'object' ? release.tender as Record<string, unknown> : null;
    if (tender) {
      const buyer = release.buyer && typeof release.buyer === 'object' ? release.buyer as Record<string, unknown> : {};
      const key = firstString(tender.id, ocid, release.id);
      if (key && !seen.has(key)) {
        seen.add(key);
        candidates.push({
          id: tender.id, tenderId: tender.id, title: tender.title, description: tender.description,
          category: Array.isArray(tender.items) ? (tender.items as unknown[]).map((item: unknown) => typeof item === 'object' && item !== null ? text((item as Record<string, unknown>).description) : '').join(' ') : '',
          procurementMethod: tender.procurementMethodDetails || tender.procurementMethod,
          noticeType: Array.isArray(release.tag) ? release.tag.join(', ') : '',
          deadline: typeof tender.tenderPeriod === 'object' && tender.tenderPeriod ? (tender.tenderPeriod as Record<string, unknown>).end : '',
          buyerName: buyer.name,
          url: firstString(tender.documents && Array.isArray(tender.documents) ? (tender.documents[0] as Record<string, unknown>)?.url : '', release.url),
          reference: tender.id || ocid, status: tender.status,
        });
      }
    }
    for (const [key, value] of Object.entries(obj)) { if (key === 'compiledRelease' || key === 'tender' || key === 'buyer') continue; walk(value, ocid); }
  };
  walk(payload); return candidates;
}

async function scanManepsLegacyIncomplete(
  source: typeof OPPORTUNITY_SOURCES[number],
  started: number,
  apiBase: string,
): Promise<OpportunitySourceResult> {
  const index = await fetchJson(apiBase + '/get-records', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ skip: 0, take: 250 }),
  });
  const items: Array<Record<string, unknown>> = Array.isArray(index?.items) ? index.items as Array<Record<string, unknown>> : [];
  const detailResults = await Promise.all(items.slice(0, 120).map(async item => {
    const ocid = text(item?.ocid);
    if (!ocid) return { payload: null, failed: true };
    try {
      return { payload: await fetchJson(apiBase + '/record-package/' + encodeURIComponent(ocid)), failed: false };
    } catch {
      try {
        return { payload: await fetchJson(apiBase + '/release-package/' + encodeURIComponent(ocid)), failed: false };
      } catch {
        return { payload: null, failed: true };
      }
    }
  }));
  const parsedDetails = detailResults.filter(item => item.payload !== null);
  const failedDetails = detailResults.filter(item => item.failed).length;
    const unique = deduplicateSourceNotices(notices);
      .map(candidate => normalizeCandidate(candidate, source.id, source.name, source.url, text(candidate.reference)))
      .filter((item): item is Opportunity => Boolean(item))
  );
  const unique = new Map<string, Opportunity>();
  for (const item of notices) unique.set((item.reference + '|' + item.url + '|' + item.title).toLowerCase(), item);
  return {
    ...sourceResult(
      source, started, items.length, parsedDetails.length, Array.from(unique.values()), failedDetails,
      'MANePS fallback returned ' + items.length + ' index records and parsed ' + parsedDetails.length +
      ' details. The resumable queue is unavailable, so this is not a complete source snapshot.',
      'ok', 'public-ocds-api'
    ),
  // Sources are independent. Run them concurrently while preserving the
  // declared source order in the returned diagnostics.
  const batches = await Promise.all(OPPORTUNITY_SOURCES
    .filter(source => source.id !== 'careersmw-consultancies')
    .map(async source => {
      try {
        if (source.id === 'maneps') return [await scanManeps()];
        if (source.id === 'careersmw') return await scanCareersMalawi();
        return [await scanPublicPage(source)];
      } catch (error) {
        return [sourceResult(
          source,
          Date.now(),
          0,
          0,
          [],
          1,
          'Source scan failed unexpectedly: ' + (error instanceof Error ? error.message : String(error)),
          'error',
        )];
      }
    }));
  return batches.flat();
  try {
    const indexed = new Map<string, Record<string, unknown>>();
    let indexComplete = false;
    let invalidIndexRecords = 0;

    for (let pageNumber = 0; pageNumber < maxPages; pageNumber += 1) {
      const page = await fetchJson(apiBase + '/get-records', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skip: pageNumber * pageSize, take: pageSize }),
      });
      if (!Array.isArray(page?.items)) throw new Error('MANePS index page did not contain an items array.');
      const items = page.items as Array<Record<string, unknown>>;
      for (const item of items) {
        const ocid = text(item?.ocid);
        if (!ocid) { invalidIndexRecords += 1; continue; }
        indexed.set(ocid, item);
      }
      if (items.length < pageSize) {
        indexComplete = true;
/**
 * Cross-source display identity. A reference without a buyer is only unique
 * within its source; never merge it globally. Canonical URLs and identical
 * content hashes remain useful corroborating signals across publishers.
 */
export function opportunityGroupingKey(item: Pick<OpportunityUpdate, 'sourceId' | 'reference' | 'organisation' | 'url' | 'contentHash' | 'title'>) {
  const reference = normalizeIdentityPart(item.reference);
  const organisation = normalizeIdentityPart(item.organisation);
  const canonicalUrl = text(item.url).toLowerCase().replace(/#.*$/, '').replace(/\/$/, '');
  const contentKey = item.contentHash ? 'content:' + item.contentHash : 'title:' + normalizeForMatch(text(item.title));
  return reference && organisation ? 'reference-org:' + reference + '|' + organisation
    : reference ? 'source-reference:' + item.sourceId + '|' + reference
    : canonicalUrl ? 'url:' + canonicalUrl
    : item.contentHash ? contentKey
    : 'source-content:' + item.sourceId + '|' + contentKey;
}

        break;
      }
    }

    const indexRecords = Array.from(indexed.values());
    await manepsJobQueue.enqueueIndexRecords(indexRecords);

    const externalIds = Array.from(indexed.keys());
    const jobs = await manepsJobQueue.listJobs(externalIds);
    const byExternalId = new Map(jobs.map(job => [job.external_id, job]));
    const completed = externalIds
      .map(id => byExternalId.get(id))
      .filter((job): job is NonNullable<typeof job> => Boolean(job && job.status === 'completed' && job.detail_payload));
    const failedJobs = jobs.filter(job => job.status === 'dead').length;
    const allDetailsComplete = externalIds.length === jobs.length
      && externalIds.every(id => {
        const job = byExternalId.get(id);
        return job?.status === 'completed' && Boolean(job.detail_payload);
      });
    const snapshotComplete = indexComplete && invalidIndexRecords === 0 && allDetailsComplete;
    const notices = completed.flatMap(job =>
        const fields = ['title','organisation','reference','deadline','description','noticeType','url','relevanceScore','relevanceLevel','fitLevel','classificationReason','classifierVersion','contentHash','categories','matchedTerms','matchedSections'];
        .map(candidate => normalizeCandidate(candidate, source.id, source.name, source.url, text(candidate.reference)))
        .filter((item): item is Opportunity => Boolean(item))
    );
    const unique = new Map<string, Opportunity>();
    for (const item of notices) unique.set((item.reference + '|' + item.url + '|' + item.title).toLowerCase(), item);

    return {
      ...sourceResult(
        source, started, externalIds.length, completed.length, Array.from(unique.values()),
        failedJobs + invalidIndexRecords,
        'MANePS index contains ' + externalIds.length + ' unique records; ' + completed.length +
        ' detail packages are complete. ' +
        (snapshotComplete ? 'The source snapshot is complete.' : 'The source snapshot is incomplete; prior notices will be retained.'),
        'ok', 'public-ocds-api'
      ),
      snapshotComplete,
    };
  } catch {
    try {
      const fallback = await scanManepsLegacyIncomplete(source, started, apiBase);
      return {
        ...fallback,
        message: fallback.message + ' Queue processing failed; no MANePS missing-record reconciliation was performed.',
      };
    } catch {
      return {
        ...sourceResult(source, started, 0, 0, [], 1,
          'MANePS public OCDS endpoint or resumable queue could not be reached. BidWatch did not use a supplier login or browser session.',
          'error', 'public-ocds-api'),
        snapshotComplete: false,
      };
    }
  }
}

export async function processManepsDetailQueue(limit = 10) {
  const apiBase = 'https://maneps.mw/rms/api/ocds';
  const claimed = await manepsJobQueue.claim(limit, 180);
  let completed = 0;
  let failed = 0;
  let leaseLost = 0;

  await Promise.all(claimed.map(async job => {
    try {
      let payload: Record<string, unknown>;
      try {
        payload = await fetchJson(apiBase + '/record-package/' + encodeURIComponent(job.external_id));
      } catch {
        payload = await fetchJson(apiBase + '/release-package/' + encodeURIComponent(job.external_id));
      }
      if (await manepsJobQueue.complete(job, payload)) completed += 1;
      else leaseLost += 1;
    } catch {
      try {
        if (await manepsJobQueue.fail(job, 'MANePS detail endpoint could not return a usable record package.')) failed += 1;
        else leaseLost += 1;
      } catch {
        leaseLost += 1;
      }
    }
  }));
const INDUSTRY_CAPABILITY_CATEGORIES: Record<string, CapabilityCategory[] | null> = {
  'ict and technology': [
    'Software & Development', 'Cybersecurity', 'IT Infrastructure', 'ICT Hardware',
    'IT Support', 'Telecommunications', 'Data & Analytics', 'Digital Services', 'Consulting',
    'Physical Security & Access Control',
  ],
  cybersecurity: ['Cybersecurity'],
  'consulting and professional services': ['Consulting'],
  'construction and engineering': ['Construction & Engineering'],
  manufacturing: ['Manufacturing & Industrial'],
  healthcare: ['Healthcare & Medical'],
  education: ['Education & Training'],
};

function categoriesForIndustry(industry?: string | null): Set<string> | null {
  const key = text(industry).toLocaleLowerCase('en');
  if (!key || key === 'general procurement' || key === 'other') return null;
  const categories = INDUSTRY_CAPABILITY_CATEGORIES[key];
  // Unknown/legacy values retain the broad feed rather than silently hiding records.
  return categories === undefined ? null : new Set(categories);
}

export function filterOpportunityUpdatesForIndustry<T extends { categories?: string[] }>(
  updates: T[],
  industry?: string | null,
): T[] {
  const allowed = categoriesForIndustry(industry);
  if (allowed === null) return updates;
  return updates.filter(item =>
    Array.isArray(item.categories) && item.categories.some(category => allowed.has(category)),
  );
}

export function filterOpportunitySourceResultsForIndustry(
  results: OpportunitySourceResult[],
  industry?: string | null,
): OpportunitySourceResult[] {
  const allowed = categoriesForIndustry(industry);
  if (allowed === null) return results;
  return results.map(result => {
    const notices = result.notices.filter(item =>
      Array.isArray(item.categories) && item.categories.some(category => allowed.has(category)),
    );
    return {
      ...result,
      notices,
      relevantCount: notices.length,
      message: result.message + ' Organisation industry filter: ' + notices.length + ' matching notices.',
    };
  });
}

export function normalizeOpportunityReadLimit(limit: number): number {
  return Number.isFinite(limit) ? Math.min(5000, Math.max(1, Math.floor(limit))) : 5000;
}

export async function listOpportunityUpdates(limit = 5000, industry?: string | null) {
  // The scoped record repository supports up to 5,000 records per read.
  // Honour smaller callers (for example, the post-scan deadline verification
  // pass) while allowing the feed endpoint to request the full supported page.
  const safeLimit = normalizeOpportunityReadLimit(limit);
  const result = await db.list<OpportunityUpdate>('opportunity_updates', { limit: safeLimit });
}

export async function discoverPlatformOpportunities() {
  const results: OpportunitySourceResult[] = [];
  for (const source of OPPORTUNITY_SOURCES) {
    if (source.id === 'maneps') results.push(await scanManeps());
    else if (source.id === 'careersmw') {
      const careersResults = await scanCareersMalawi();
    const key = opportunityGroupingKey(item);
  return normalizeForMatch(text(value))
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function canMarkSourceRecordsMissing(
  result: Pick<OpportunitySourceResult, 'status' | 'snapshotComplete'>,
): boolean {
  return result.status === 'ok' && result.snapshotComplete !== false;
}

function updateKey(item: Opportunity) {
  const reference = normalizeIdentityPart(item.reference);
      categories: Array.from(new Set(group.flatMap(item => item.categories || []))),
      matchedTerms: Array.from(new Set(group.flatMap(item => item.matchedTerms || []))),
  const organisation = normalizeIdentityPart(item.organisation);
  if (reference && organisation) return item.sourceId + '|ref-org|' + reference + '|' + organisation;
  if (reference) return item.sourceId + '|ref|' + reference;
  const canonicalUrl = text(item.url).toLowerCase().replace(/#.*$/, '').replace(/\/$/, '');
  return filterOpportunityUpdatesForIndustry(merged, industry)
  return item.sourceId + '|content|' + (item.contentHash || hashContent([item.title, item.organisation, item.deadline].join('|')));
}

export async function persistOpportunityUpdates(
  results: OpportunitySourceResult[],
  scanType: 'scheduled' | 'manual' = 'manual',
  options: { recordSourceRuns?: boolean } = {},
) {
  const existing = await db.list<OpportunityUpdate & { sourceStatus?: string; sourceMissingAt?: string | null }>('opportunity_updates', { limit: 2000 });
  const byKey = new Map(existing.items.map(item => [updateKey(item), item]));
  const timestamp = new Date().toISOString();

  for (const result of results) {
    const { notices: _notices, ...sourceSummary } = result;
    if (options.recordSourceRuns !== false) {
      await db.add('opportunity_source_runs', [{ ...sourceSummary, scanType }]);
    }

    const seenKeys = new Set<string>();
    for (const opportunity of result.notices) {
      const key = updateKey(opportunity);
      seenKeys.add(key);
      const current = byKey.get(key);
      if (current) {
        const fields = ['title','organisation','reference','deadline','description','noticeType','url','relevanceScore','relevanceLevel','fitLevel','classificationReason','contentHash','categories','matchedTerms'];
        const changedFields = fields.filter(field => JSON.stringify((current as any)[field] ?? null) !== JSON.stringify((opportunity as any)[field] ?? null));
        if (changedFields.length) {
          await db.add('opportunity_changes', [{
            opportunityUpdateId: current.id,
            reference: opportunity.reference,
            title: opportunity.title,
            source: opportunity.source,
            changedFields,
            before: Object.fromEntries(changedFields.map(field => [field, (current as any)[field] ?? null])),
            after: Object.fromEntries(changedFields.map(field => [field, (opportunity as any)[field] ?? null])),
            detectedAt: timestamp
          }]);
        }
        await db.update('opportunity_updates', [{
          id: current.id,
          record: {
            ...current,
            ...opportunity,
            sourceStatus: 'active',
            sourceMissingAt: null,
            firstSeenAt: current.firstSeenAt || timestamp,
            lastSeenAt: timestamp
          }
        }]);
      } else {
        const [id] = await db.add('opportunity_updates', [{
          ...opportunity,
          state: 'new',
          sourceStatus: 'active',
          sourceMissingAt: null,
          firstSeenAt: timestamp,
          lastSeenAt: timestamp
        }]);
        if (id) {
          byKey.set(key, { ...opportunity, id, state: 'new', sourceStatus: 'active', sourceMissingAt: null, firstSeenAt: timestamp, lastSeenAt: timestamp });
        }
      }
    }

    // A source scan is a snapshot. If a previously seen notice is absent from
    // a successful scan, retain it for history but mark it as no longer seen.
    // Never delete or dismiss it automatically: a source can temporarily omit
    // records, and the bid history must remain auditable.
    if (canMarkSourceRecordsMissing(result)) {
      for (const current of existing.items.filter(item => item.sourceId === result.sourceId)) {
        const key = updateKey(current);
        if (seenKeys.has(key)) continue;
        if ((current as any).sourceStatus === 'not-seen') continue;
        await db.update('opportunity_updates', [{
          id: current.id,
          record: {
            ...current,
            sourceStatus: 'not-seen',
            sourceMissingAt: timestamp
          }
        }]);
      }
    }
  }
  return timestamp;
}
export async function listOpportunityUpdates(limit = 100) {
  const result = await db.list<OpportunityUpdate>('opportunity_updates', { limit: 2000 });
  const current = result.items.filter(item => item.state !== 'dismissed');

  // Discovery is persisted per source so provenance is never lost. The UI, however,
  // should not make the same procurement notice look like multiple opportunities.
  // Collapse corroborating records by procurement reference first, then canonical URL,
  // while retaining every source in alsoListedOn.
  const groups = new Map<string, OpportunityUpdate[]>();
  for (const item of current) {
    const reference = normalizeIdentityPart(item.reference);
    const organisation = normalizeIdentityPart(item.organisation);
    const canonicalUrl = text(item.url).toLowerCase().replace(/#.*$/, '').replace(/\/$/, '');
    const contentKey = item.contentHash ? 'content:' + item.contentHash : 'title:' + normalizeForMatch(text(item.title));
    const key = reference && organisation ? 'reference-org:' + reference + '|' + organisation
      : reference ? 'reference:' + reference
      : canonicalUrl ? 'url:' + canonicalUrl
      : contentKey;
    const group = groups.get(key) || [];
    group.push(item);
    groups.set(key, group);
  }

  const merged = Array.from(groups.values()).map(group => {
    const ranked = [...group].sort((a, b) =>
      (b.relevanceScore || 0) - (a.relevanceScore || 0) ||
      new Date(b.lastSeenAt || b.firstSeenAt).getTime() - new Date(a.lastSeenAt || a.firstSeenAt).getTime()
    );
    const representative = ranked[0];
    const sources = Array.from(new Set(group.map(item => item.source))).filter(Boolean);
    return {
      ...representative,
      alsoListedOn: sources.filter(source => source !== representative.source),
    };
  });

  return merged
    .sort((a, b) =>
      (b.relevanceScore || 0) - (a.relevanceScore || 0) ||
      new Date(b.lastSeenAt || b.firstSeenAt).getTime() - new Date(a.lastSeenAt || a.firstSeenAt).getTime()
    )
    .slice(0, limit);
}
