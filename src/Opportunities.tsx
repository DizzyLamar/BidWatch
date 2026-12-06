import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Check, ExternalLink, Filter, Globe2, LoaderCircle, Plus, RefreshCw, Search, ShieldCheck, X } from 'lucide-react';
import { api } from './platform';

type Opportunity = { id: string; title?: string; organisation?: string; reference?: string; deadline?: string; description?: string; noticeType?: string; url?: string; sourceId: string; source: string; sourceUrl: string; matchedTerms?: string[]; matchedSections?: string[]; categories?: string[]; relevanceScore?: number; relevanceLevel?: 'high' | 'medium' | 'low'; fitLevel?: 'direct' | 'partner' | 'peripheral'; classificationReason?: string; classifierVersion?: string; alsoListedOn?: string[]; sourceStatus?: 'active' | 'not-seen'; sourceMissingAt?: string | null; state: 'new' | 'imported' | 'dismissed'; firstSeenAt?: string; lastSeenAt?: string; details?: { publishedAt?: string; procurementMethod?: string; eligibility?: string; submissionMethod?: string; documents?: Array<{ title: string; url: string }>; contact?: { name?: string; email?: string; phone?: string }; verification?: string } };
type SourceResult = { sourceId: string; source: string; sourceUrl: string; status: 'ok' | 'authentication_required' | 'error'; notices: Opportunity[]; fetchedCount: number; parsedCount: number; relevantCount: number; failedCount: number; durationMs: number; checkedAt: string; message: string };
type SourceHealth = { id: string; name: string; url: string; health: 'never-checked' | 'failed' | 'stale' | 'success-empty' | 'healthy'; ageHours: number | null; lastRun?: SourceResult & { scanType?: string } | null };
type Watchlist = { id: string; name: string; filters: Filters };
type ShadowComparison = { legacyCount: number; canonicalCount: number; matchedCount: number; missingCanonicalCount: number; unmatchedCanonicalCount: number; stateMismatchCount: number; duplicateCanonicalKeyCount: number; invalidLegacyStateCount: number; complete: boolean };
type TenantPursuit = {
  id: string; state: 'new' | 'watching' | 'qualifying' | 'pursuing' | 'dismissed' | 'converted';
  fit_level: string | null; relevance_score: number | null; updated_at: string;
  canonical_opportunities: { id: string; title: string; buyer_name: string | null; reference: string | null; deadline_at: string | null; canonical_url: string | null };
};
type Filters = { search: string; source: string; organisation: string; capability: string; fit: 'all' | 'direct' | 'partner' | 'peripheral'; urgency: 'current' | 'all' | 'overdue' | '0-3' | '4-7' | '8-14' | '15+' | 'none'; state: 'all' | 'new' | 'imported'; sort: 'priority' | 'deadline' | 'newest' };
const CYBER = new Set(['cybersecurity', 'cyber security', 'information security', 'penetration testing', 'penetration test', 'vulnerability assessment', 'security assessment', 'security audit', 'soc', 'siem', 'endpoint security', 'edr', 'xdr', 'firewall', 'network security', 'identity and access management', 'iam', 'zero trust', 'privileged access', 'mfa', 'multi-factor authentication', 'data protection', 'privacy', 'digital forensics', 'incident response', 'iso 27001', 'pci dss', 'dlp', 'managed detection', 'managed security', 'cloud security']);
const CAPABILITY_OPTIONS = ['Cybersecurity', 'Software & Development', 'IT Infrastructure', 'ICT Hardware', 'IT Support', 'Telecommunications', 'Data & Analytics', 'Digital Services', 'Consulting', 'Physical Security & Access Control', 'Construction & Engineering', 'Manufacturing & Industrial', 'Healthcare & Medical', 'Education & Training'];
function isCyber(item: Opportunity) { return (item.matchedTerms || []).some(term => CYBER.has(term.trim().toLowerCase())) || (item.categories || []).some(category => category.trim().toLowerCase() === 'cybersecurity'); }
function importCategory(item: Opportunity) {
  const categories = item.categories || [];
  if (categories.includes('Cybersecurity')) return 'Cybersecurity';
  if (categories.includes('Software & Development') || categories.includes('Digital Services')) return 'Software Development';
  if (categories.some(category => ['IT Infrastructure', 'ICT Hardware', 'Telecommunications', 'Physical Security & Access Control'].includes(category))) return 'ICT Infrastructure';
  if (categories.includes('IT Support')) return 'IT Support';
  if (categories.includes('Data & Analytics')) return 'Data & Analytics';
  if (categories.includes('Consulting')) return 'Consulting';
  return 'Other';
}
function days(value?: string) { if (!value) return null; const time = new Date(value).getTime(); return Number.isFinite(time) ? Math.ceil((time - Date.now()) / 86400000) : null; }
function urgency(value?: string) { const d = days(value); if (d === null) return { label: 'Deadline not published', rank: 99, tone: 'muted' }; if (d < 0) return { label: 'Overdue', rank: 0, tone: 'danger' }; if (d <= 1) return { label: d === 0 ? 'Due today' : 'Due tomorrow', rank: 1, tone: 'danger' }; if (d <= 3) return { label: `Due in ${d} days`, rank: 2, tone: 'danger' }; if (d <= 7) return { label: `Due in ${d} days`, rank: 3, tone: 'warn' }; if (d <= 14) return { label: `Due in ${d} days`, rank: 4, tone: 'neutral' }; return { label: `Due in ${d} days`, rank: 5, tone: 'muted' }; }
function fmt(value?: string) { if (!value) return 'Deadline not published'; const d = new Date(value); return Number.isNaN(d.getTime()) ? value : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }); }
function title(value?: string) { const v = (value || 'Untitled opportunity').trim(); return v === v.toUpperCase() && /[A-Z]/.test(v) ? v.toLowerCase().replace(/\b([a-z])/g, c => c.toUpperCase()) : v; }
function sources(items: Opportunity[]) { return Array.from(new Set(items.map(x => x.source))).sort(); }
function organisations(items: Opportunity[]) { return Array.from(new Set(items.map(x => x.organisation).filter(Boolean) as string[])).sort((a, b) => a.localeCompare(b)); }
function capabilities(items: Opportunity[]) { return Array.from(new Set(items.flatMap(x => x.categories || []))).sort((a, b) => a.localeCompare(b)); }
function relevanceLabel(item: Opportunity) { return item.relevanceLevel === 'high' ? 'High relevance' : item.relevanceLevel === 'medium' ? 'Related' : 'Peripheral'; }
function fitLabel(item: Opportunity) { return item.fitLevel === 'direct' ? 'Direct fit' : item.fitLevel === 'partner' ? 'Partner may be needed' : 'Peripheral fit'; }

export default function Opportunities({ onImported }: { onImported: () => void }) {
  const [results, setResults] = useState<SourceResult[]>([]); const [sourceHealth, setSourceHealth] = useState<SourceHealth[]>([]); const [pursuits, setPursuits] = useState<TenantPursuit[]>([]); const [pursuitCursor, setPursuitCursor] = useState<{ updatedAt: string; id: string } | null>(null); const [pursuitsLoading, setPursuitsLoading] = useState(false); const [watchlists, setWatchlists] = useState<Watchlist[]>([]); const [watchlistName, setWatchlistName] = useState(''); const [updates, setUpdates] = useState<Opportunity[]>([]); const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(true); const [message, setMessage] = useState(''); const [selected, setSelected] = useState<Opportunity | null>(null); const [verifying, setVerifying] = useState(false); const [importing, setImporting] = useState(false); const [showFilters, setShowFilters] = useState(true); const [filters, setFilters] = useState<Filters>({ search: '', source: 'all', organisation: 'all', capability: 'all', fit: 'all', urgency: 'all', state: 'all', sort: 'priority' }); const [page, setPage] = useState(1); const [pageSize, setPageSize] = useState(10); const [shadowComparison, setShadowComparison] = useState<ShadowComparison | null>(null);
  async function load() { try { const response = await api.get('/api/opportunities/updates'); const next = Array.isArray(response.data.updates) ? response.data.updates : []; setUpdates(next); if (!next.length) setMessage('No persisted procurement opportunities were returned by the API.'); } catch (error) { console.error('[BidWatch] Failed to load procurement opportunities', error); setUpdates([]); setMessage(error instanceof Error ? `Could not load procurement opportunities: ${error.message}` : 'Could not load procurement opportunities.'); } finally { setLoading(false); } }
  async function loadSourceHealth() { try { const response = await api.get('/api/opportunities/source-health'); setSourceHealth(Array.isArray(response.data.sources) ? response.data.sources : []); } catch { setSourceHealth([]); } }
  async function loadWatchlists() { try { const response = await api.get('/api/opportunities/watchlists'); setWatchlists(Array.isArray(response.data.watchlists) ? response.data.watchlists : []); } catch { setWatchlists([]); } }
  async function loadShadowComparison() { try { const response = await api.get('/api/opportunities/shadow-compare'); setShadowComparison(response.data.enabled && response.data.mode === 'shadow-only' ? response.data.comparison : null); } catch { setShadowComparison(null); } }
  async function loadPursuits(append = false) {
    setPursuitsLoading(true);
    try {
      const cursor = append && pursuitCursor ? `&cursor=${encodeURIComponent(JSON.stringify(pursuitCursor))}` : '';
      const response = await api.get(`/api/opportunities/pursuits?limit=50${cursor}`);
      const next = Array.isArray(response.data.pursuits) ? response.data.pursuits : [];
      setPursuits(current => append ? [...current, ...next] : next);
      setPursuitCursor(response.data.nextCursor || null);
    } catch {
      if (!append) { setPursuits([]); setPursuitCursor(null); }
    } finally { setPursuitsLoading(false); }
  }
  useEffect(() => { void load(); void loadSourceHealth(); void loadWatchlists(); void loadPursuits(); void loadShadowComparison(); }, []);
  async function saveWatchlist() {
    const name = watchlistName.trim();
    if (!name) return;
    try {
      const response = await api.post('/api/opportunities/watchlists', { name, filters });
      setWatchlists(items => [...items, response.data.watchlist]);
      setWatchlistName('');
      setMessage('Watchlist saved.');
    } catch (error: any) {
      setMessage(error?.message || 'Could not save watchlist.');
    }
  }
  function applyWatchlist(item: Watchlist) {
    setFilters({ ...filters, ...item.filters, sort: item.filters.sort || 'priority' });
    setMessage(`Applied watchlist “${item.name}”.`);
  }
  async function deleteWatchlist(id: string) {
    try {
      await api.delete(`/api/opportunities/watchlists/${id}`);
      setWatchlists(items => items.filter(x => x.id !== id));
    } catch (error: any) {
      setMessage(error?.message || 'Could not delete watchlist.');
    }
  }
  async function scan() { setBusy(true); setMessage(''); try { const response = await api.post('/api/opportunities/scan'); setResults(response.data.sources || []); await load(); await loadSourceHealth(); await loadShadowComparison(); setMessage(`Scan completed at ${new Date(response.data.scannedAt).toLocaleTimeString()}.`); onImported(); } catch { setMessage('The procurement scan could not be completed. Try again shortly.'); } finally { setBusy(false); } }
  async function review(item: Opportunity) { setSelected(item); setVerifying(true); try { let response; try { response = await api.get(`/api/opportunities/${item.id}`); } catch { await new Promise(resolve => setTimeout(resolve, 700)); response = await api.get(`/api/opportunities/${item.id}`); } const next = response.data.opportunity || item; setSelected(next); setUpdates(current => current.map(x => x.id === item.id ? next : x)); } catch { setMessage('The source details could not be loaded. The procurement record may have changed or the service may be temporarily unavailable.'); } finally { setVerifying(false); } }
  async function add(item: Opportunity, form: Record<string, string>) { if (!form.deadline) { setMessage('A published submission deadline is required before an opportunity can become an active bid.'); return; } setImporting(true); try { const response = await api.post('/api/opportunities/import', { ...form, opportunityUpdateId: item.id }); setMessage(response.data.duplicate ? 'That opportunity is already in BidWatch.' : 'Opportunity added to All Bids.'); if (!response.data.duplicate) { onImported(); await load(); await loadShadowComparison(); setSelected(null); } } catch (e: any) { setMessage(e?.message || 'The opportunity could not be added to BidWatch.'); } finally { setImporting(false); } }
  const all = useMemo(() => updates.length ? updates : results.flatMap(x => x.notices), [updates, results]);
  const filtered = useMemo(() => [...all].filter(item => {
    const q = filters.search.trim().toLowerCase();
    const haystack = [item.title, item.organisation, item.reference, item.description, ...(item.matchedTerms || []), ...(item.categories || [])].join(' ').toLowerCase();
    if (q && !haystack.includes(q)) return false;
    if (filters.source !== 'all' && item.source !== filters.source) return false;
    if (filters.organisation !== 'all' && item.organisation !== filters.organisation) return false;
    if (filters.capability !== 'all' && !(item.categories || []).includes(filters.capability)) return false;
    if (filters.fit !== 'all' && item.fitLevel !== filters.fit) return false;
    if (filters.state !== 'all' && item.state !== filters.state) return false;
    const d = days(item.deadline);
    if (filters.urgency === 'current' && (d === null || d < 0)) return false;
    if (filters.urgency === 'none' && d !== null) return false;
    if (filters.urgency === 'overdue' && !(d !== null && d < 0)) return false;
    if (filters.urgency === '0-3' && !(d !== null && d >= 0 && d <= 3)) return false;
    if (filters.urgency === '4-7' && !(d !== null && d >= 4 && d <= 7)) return false;
    if (filters.urgency === '8-14' && !(d !== null && d >= 8 && d <= 14)) return false;
    if (filters.urgency === '15+' && !(d !== null && d >= 15)) return false;
    return true;
  }).sort((a, b) => {
    const au = urgency(a.deadline); const bu = urgency(b.deadline);
    if (filters.sort === 'newest') return new Date(b.lastSeenAt || b.firstSeenAt || '').getTime() - new Date(a.lastSeenAt || a.firstSeenAt || '').getTime();
    if (filters.sort === 'deadline') return au.rank - bu.rank || (days(a.deadline) ?? 9999) - (days(b.deadline) ?? 9999);
    return (b.relevanceScore || 0) - (a.relevanceScore || 0) || au.rank - bu.rank || (days(a.deadline) ?? 9999) - (days(b.deadline) ?? 9999);
  }), [all, filters]); const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize)); const currentPage = Math.min(page, pageCount); const paged = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize); useEffect(() => { setPage(1); }, [filters, pageSize]);
  const sourceRows = results.length > 0
    ? results.map(source => ({
        id: source.sourceId,
        name: source.source,
        url: source.sourceUrl,
        health: source.status === 'error' ? 'failed' : source.fetchedCount === 0 ? 'success-empty' : 'healthy',
        ageHours: 0,
        lastRun: source,
      }))
    : sourceHealth;
  const sourceStrip = sourceRows.length > 0 ? (
    <div className="opportunity-source-strip">
      {sourceRows.map(source => {
        const run = source.lastRun;
        const label = source.health === 'healthy' ? 'Healthy'
          : source.health === 'success-empty' ? 'Checked · no records'
          : source.health === 'stale' ? 'Stale'
          : source.health === 'failed' ? 'Unavailable' : 'Not scanned';
        const tone = source.health === 'healthy' ? 'success'
          : source.health === 'success-empty' ? 'neutral'
          : source.health === 'stale' ? 'warn'
          : source.health === 'failed' ? 'danger' : 'neutral';
        return (
          <div key={source.id} className="opportunity-source-health">
            <div><span className={`status ${tone}`}>{label}</span><b>{source.name}</b></div>
            <small>{run ? `${run.fetchedCount} fetched · ${run.parsedCount} parsed · ${run.relevantCount} relevant · ${run.failedCount} failed · ${new Date(run.checkedAt).toLocaleString()}` : 'No completed scan recorded yet.'}</small>
          </div>
        );
      })}
    </div>
  ) : null;
  const pipeline = pursuits.length > 0 ? (
    <section className="opportunity-pursuit-board panel">
      <div className="opportunity-results-head">
        <div><h2>Organisation pipeline</h2><p>Tenant-owned pursuit decisions are separate from the shared discovery feed.</p></div>
        <span>{pursuits.length} tracked</span>
      </div>
      <div className="opportunity-pursuit-list">
        {pursuits.map(pursuit => (
          <div className="opportunity-pursuit-row" key={pursuit.id}>
            <div>
              <b>{title(pursuit.canonical_opportunities?.title)}</b>
              <small>{pursuit.canonical_opportunities?.buyer_name || 'Buyer not published'} · {pursuit.canonical_opportunities?.reference || 'No reference'}</small>
            </div>
            <span className={`pursuit-state state-${pursuit.state}`}>{pursuit.state.replace('_', ' ')}</span>
            <small>{pursuit.relevance_score === null ? 'Unscored' : `${pursuit.relevance_score}/100`}</small>
          </div>
        ))}
      </div>
      {pursuitCursor && (
        <button className="secondary opportunity-pursuit-more" disabled={pursuitsLoading} onClick={() => void loadPursuits(true)}>
          {pursuitsLoading ? 'Loading…' : 'Load more tracked opportunities'}
        </button>
      )}
    </section>
  ) : null;
  return <section className="opportunities-page"><div className="page-head"><div><span className="eyebrow">PROCUREMENT DISCOVERY</span><h1>Find opportunities</h1><p>Review platform-discovered ICT and cybersecurity opportunities before turning them into active BidWatch work.</p></div><button className="primary" onClick={() => void scan()} disabled={busy}>{busy ? <LoaderCircle size={17} className="spin" /> : <RefreshCw size={17} />}{busy ? 'Scanning…' : 'Scan sources'}</button></div>{message && <div className="panel opportunity-message" role="status">{message}</div>}{shadowComparison && <section className="panel opportunity-message" aria-label="Shadow comparison report"><b>Canonical model shadow comparison</b><p>Read-only comparison against the legacy discovery records. The existing discovery screen remains the active read path.</p><div className="opportunity-toolbar-main"><span>{shadowComparison.matchedCount} of {shadowComparison.legacyCount} legacy records mapped</span><span>{shadowComparison.missingCanonicalCount} missing canonical</span><span>{shadowComparison.unmatchedCanonicalCount} unmatched canonical</span><span>{shadowComparison.stateMismatchCount} state mismatches</span></div>{!shadowComparison.complete && <small>Partial comparison: more records remain beyond the bounded page.</small>}{shadowComparison.duplicateCanonicalKeyCount > 0 && <small>Duplicate canonical mapping keys detected: {shadowComparison.duplicateCanonicalKeyCount}</small>}{shadowComparison.invalidLegacyStateCount > 0 && <small>Legacy records with unsupported workflow states: {shadowComparison.invalidLegacyStateCount}</small>}</section>}<div className="opportunity-toolbar panel"><div className="opportunity-toolbar-main"><button className="secondary" onClick={() => setShowFilters(v => !v)}><Filter size={15} /> {showFilters ? 'Hide filters' : 'Filter opportunities'}</button><span>{filtered.length} matching · {all.length} discovered</span><label className="opportunity-page-size"><span>Rows</span><select value={pageSize} onChange={e => setPageSize(Number(e.target.value))}><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option></select></label></div><div className="opportunity-watchlist-bar"><select value="" onChange={e => { const item = watchlists.find(x => x.id === e.target.value); if (item) applyWatchlist(item); }}><option value="">Saved watchlists</option>{watchlists.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select><input value={watchlistName} onChange={e => setWatchlistName(e.target.value)} placeholder="Name current filters…" /><button className="secondary" onClick={() => void saveWatchlist()} disabled={!watchlistName.trim()}>Save watchlist</button>{watchlists.length > 0 && <div className="opportunity-watchlist-list">{watchlists.map(item => <button className="text-btn" key={item.id} onClick={() => void deleteWatchlist(item.id)} aria-label={`Delete watchlist ${item.name}`}>Remove {item.name}</button>)}</div>}</div>{showFilters && <div className="opportunity-filter-grid">
<label><span>Search</span><div className="input-icon"><Search size={15} /><input value={filters.search} onChange={e => setFilters({ ...filters, search: e.target.value })} placeholder="Title, organisation, reference, capability…" /></div></label>
<label><span>Source</span><select value={filters.source} onChange={e => setFilters({ ...filters, source: e.target.value })}><option value="all">All sources</option>{sources(all).map(x => <option key={x}>{x}</option>)}</select></label>
<label><span>Organisation</span><select value={filters.organisation} onChange={e => setFilters({ ...filters, organisation: e.target.value })}><option value="all">All organisations</option>{organisations(all).map(x => <option key={x}>{x}</option>)}</select></label>
<label><span>Capability</span><select value={filters.capability} onChange={e => setFilters({ ...filters, capability: e.target.value })}><option value="all">All capabilities</option>{(capabilities(all).length ? capabilities(all) : CAPABILITY_OPTIONS).map(x => <option key={x}>{x}</option>)}</select></label>
<label><span>Fit</span><select value={filters.fit} onChange={e => setFilters({ ...filters, fit: e.target.value as Filters['fit'] })}><option value="all">Any fit</option><option value="direct">Direct fit</option><option value="partner">Partner likely</option><option value="peripheral">Peripheral</option></select></label>
<label><span>Deadline</span><select value={filters.urgency} onChange={e => setFilters({ ...filters, urgency: e.target.value as Filters['urgency'] })}><option value="current">Current deadlines</option><option value="all">Any deadline</option><option value="overdue">Overdue</option><option value="0-3">Due in 0–3 days</option><option value="4-7">Due in 4–7 days</option><option value="8-14">Due in 8–14 days</option><option value="15+">15+ days</option><option value="none">No deadline published</option></select></label>
<label><span>Workflow</span><select value={filters.state} onChange={e => setFilters({ ...filters, state: e.target.value as Filters['state'] })}><option value="all">All discoveries</option><option value="new">New</option><option value="imported">Added to BidWatch</option></select></label>
<label><span>Sort</span><select value={filters.sort} onChange={e => setFilters({ ...filters, sort: e.target.value as Filters['sort'] })}><option value="priority">Relevance, then deadline</option><option value="deadline">Deadline urgency</option><option value="newest">Recently updated</option></select></label>
</div>}</div>{sourceStrip}{pipeline}{loading ? (<div className="panel opportunity-empty"><LoaderCircle size={20} className="spin" /><div><b>Loading discoveries</b><p>Retrieving the latest persisted platform opportunities.</p></div></div>) : !filtered.length ? (<div className="panel opportunity-empty"><Globe2 size={22} /><div><b>No opportunities match these filters</b><p>Broaden the filters or run another scan.</p></div></div>) : (<div className="opportunity-results"><div className="opportunity-results-head"><div><h2>Relevant opportunities</h2><p>Cybersecurity matches are prioritised; deadline urgency breaks ties.</p></div><span>{filtered.length} found</span></div>{paged.map(item => { const u = urgency(item.deadline); const cyberMatch = isCyber(item); return <article className="panel opportunity-card" key={item.id} onClick={() => void review(item)} tabIndex={0} onKeyDown={event => { if (event.key === 'Enter') void review(item); }}><div className="opportunity-card-main"><div className="opportunity-card-kicker"><span className={`status ${cyberMatch ? 'cyber' : 'neutral'}`}>{cyberMatch ? 'Cybersecurity' : item.categories?.[0] || 'Procurement'}</span><span>{item.source}</span>{item.sourceStatus === 'not-seen' && <span className="opportunity-duplicate">Not seen in latest source scan</span>}{item.fitLevel && <span className="opportunity-fit">{item.fitLevel === 'direct' ? 'Direct fit' : item.fitLevel === 'partner' ? 'Partner likely' : 'Peripheral'}</span>}{item.state === 'imported' && <span>Added to BidWatch</span>}{item.alsoListedOn?.length ? <span className="opportunity-duplicate">Also listed on {item.alsoListedOn.join(', ')}</span> : null}</div><h3>{title(item.title)}</h3><p>{item.organisation || 'Organisation not published'} · {item.reference || 'Reference not published'}</p><small className="opportunity-capabilities">{(item.categories || []).slice(0, 3).join(' · ') || 'Technology relevance detected'}</small><strong className={`urgency ${u.tone}`}>{u.label}</strong><small className="opportunity-verification">{item.details?.verification === 'structured-api' || item.details?.verification === 'source-document' ? 'Verified source data' : item.deadline ? 'Deadline published' : 'Deadline needs verification'}</small></div><div className="opportunity-card-actions"><button className="secondary" onClick={event => { event.stopPropagation(); void review(item); }}>Review details</button></div></article>; })}<div className="opportunity-pagination"><button className="secondary" disabled={currentPage <= 1} onClick={() => setPage(value => Math.max(1, value - 1))}>Previous</button><span>Page {currentPage} of {pageCount}</span><button className="secondary" disabled={currentPage >= pageCount} onClick={() => setPage(value => Math.min(pageCount, value + 1))}>Next</button></div></div>)}{selected && <OpportunityDetail item={selected} verifying={verifying} importing={importing} onClose={() => setSelected(null)} onVerify={() => void review(selected)} onImport={form => void add(selected, form)} onLifecycleChanged={() => void loadPursuits()} />}</section>;
}
function OpportunityDetail({ item, verifying, importing, onClose, onVerify, onImport, onLifecycleChanged }: { item: Opportunity; verifying: boolean; importing: boolean; onClose: () => void; onVerify: () => void; onImport: (form: Record<string, string>) => void; onLifecycleChanged: () => void }) {
  const [changes, setChanges] = useState<Array<{ id:string; changedFields:string[]; before:Record<string,unknown>; after:Record<string,unknown>; detectedAt:string }>>([]);
  useEffect(() => { void api.get(`/api/opportunities/${item.id}/changes`).then(response => setChanges(response.data.changes || [])).catch(() => setChanges([])); }, [item.id]);
  const [form, setForm] = useState({ title: item.title || '', organisation: item.organisation || '', reference: item.reference || '', deadline: item.deadline ? item.deadline.slice(0, 16) : '', description: item.description || '', source: item.source || '', url: item.url || item.sourceUrl || '', category: importCategory(item), notes: '' });
  const [editing, setEditing] = useState(false);
  useEffect(() => { setForm(current => ({ ...current, title: item.title || current.title, organisation: item.organisation || current.organisation, reference: item.reference || current.reference, deadline: item.deadline ? item.deadline.slice(0, 16) : current.deadline, description: item.description || current.description, source: item.source || current.source, url: item.url || item.sourceUrl || current.url, category: importCategory(item) })); }, [item]);
  const u = urgency(item.deadline); const cyberMatch = isCyber(item);
  return <div className="modal-backdrop" role="presentation" onClick={onClose}><div className="modal wide opportunity-detail-modal" role="dialog" aria-modal="true" aria-labelledby="opportunity-detail-title" onClick={event => event.stopPropagation()}><div className="modal-head"><div><span className={`status ${cyberMatch ? 'cyber' : 'neutral'}`}>{cyberMatch ? 'Cybersecurity opportunity' : (item.categories?.[0] || 'Procurement') + ' opportunity'}</span><h2 id="opportunity-detail-title">{title(item.title)}</h2><p>{item.organisation || 'Organisation not published'} · {item.reference || 'Reference not published'}</p></div><button className="icon-btn" onClick={onClose}><X size={18} /></button></div><div className="modal-body"><div className={`opportunity-detail-deadline ${u.tone}`}><div><small>Submission deadline</small><b>{fmt(item.deadline)}</b><span>{u.label}</span></div><ShieldCheck size={20} /></div>{verifying && <div className="opportunity-verify"><LoaderCircle size={15} className="spin" /> Verifying against the source…</div>}{!item.deadline && !verifying && <div className="opportunity-warning"><AlertCircle size={17} /><div><b>Deadline not verified</b><span>The source did not expose a deadline in the first pass.</span><button className="text-btn" onClick={onVerify}>Verify source details</button></div></div>}{changes.length > 0 && <section className="opportunity-detail-section"><h3>Recent source changes</h3><div className="workspace-list">{changes.slice(0,5).map(change => <div className="workspace-row" key={change.id}><div className="workspace-row-main"><b>{change.changedFields.map(field => field.replace(/([A-Z])/g,' $1').replace(/^./,x=>x.toUpperCase())).join(', ')}</b><small>{new Date(change.detectedAt).toLocaleString()}</small><span>Source data changed since the previous scan.</span></div></div>)}</div></section>}
        <TenantLifecyclePanel item={item} onChanged={onLifecycleChanged} />
        <section className="opportunity-detail-section"><h3>Notice details</h3><p className="long-text">{item.description || 'No description was published in the accessible source data.'}</p><div className="detail-grid"><div><small>Source</small><b>{item.source}</b></div><div><small>Notice type</small><b>{item.noticeType || 'Procurement notice'}</b></div><div><small>Published</small><b>{item.details?.publishedAt ? fmt(item.details.publishedAt) : 'Not published'}</b></div><div><small>Procurement method</small><b>{item.details?.procurementMethod || 'Not published'}</b></div></div></section>{item.categories?.length || item.matchedTerms?.length ? <section className="opportunity-detail-section"><h3>BidWatch classification</h3>{item.classificationReason && <p>{item.classificationReason}</p>}<div className="detail-grid"><div><small>Relevance</small><b>{relevanceLabel(item)}{item.relevanceScore ? ` · ${item.relevanceScore}/100` : ''}</b></div><div><small>Company fit</small><b>{fitLabel(item)}</b></div><div><small>Capability areas</small><b>{item.categories?.join(', ') || 'ICT'}</b></div><div><small>Classifier</small><b>{item.classifierVersion || 'Legacy'}</b></div></div>{item.matchedTerms?.length ? <div className="opportunity-terms">{item.matchedTerms.map(term => <span key={term}>{term}</span>)}</div> : null}</section> : null}{(item.details?.eligibility || item.details?.submissionMethod) && <section className="opportunity-detail-section"><h3>Participation</h3>{item.details.eligibility && <p><b>Eligibility:</b> {item.details.eligibility}</p>}{item.details.submissionMethod && <p><b>Submission:</b> {item.details.submissionMethod}</p>}</section>}{item.details?.documents?.length ? <section className="opportunity-detail-section"><h3>Available documents</h3><div className="opportunity-document-list">{item.details.documents.map(doc => <a key={doc.url} href={doc.url} target="_blank" rel="noreferrer"><ExternalLink size={14} />{doc.title}</a>)}</div></section> : null}{item.details?.contact && <section className="opportunity-detail-section"><h3>Contact</h3><p>{item.details.contact.name || 'Contact not published'}{item.details.contact.email ? ` · ${item.details.contact.email}` : ''}{item.details.contact.phone ? ` · ${item.details.contact.phone}` : ''}</p></section>}<div className="opportunity-detail-source"><span>{item.sourceStatus === 'not-seen' ? 'Retained for history · not seen in latest source scan' : item.details?.verification === 'structured-api' || item.details?.verification === 'source-document' ? 'Verified from source data' : 'Source record'}</span><a href={item.url || item.sourceUrl} target="_blank" rel="noreferrer">Open original source <ExternalLink size={13} /></a></div>{item.state !== 'imported' && <section className="opportunity-import-form"><div><h3>Turn into a BidWatch bid</h3><p>Source data is pre-filled. Review it and only change what needs correction.</p></div>{!editing ? <div className="opportunity-detail-actions"><button className="secondary" onClick={() => setEditing(true)}>Edit imported fields</button><button className="primary" disabled={!item.deadline || verifying} onClick={() => setEditing(true)}><Plus size={15} /> Prepare import</button></div> : <><div className="opportunity-import-grid"><label><span>Title</span><input value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} /></label><label><span>Organisation</span><input value={form.organisation} onChange={e => setForm({ ...form, organisation: e.target.value })} /></label><label><span>Reference</span><input value={form.reference} onChange={e => setForm({ ...form, reference: e.target.value })} /></label><label><span>Deadline</span><input type="datetime-local" value={form.deadline} onChange={e => setForm({ ...form, deadline: e.target.value })} /></label><label><span>Category</span><select value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}><option>Cybersecurity</option><option>Software Development</option><option>ICT Infrastructure</option><option>IT Support</option><option>Data & Analytics</option><option>Consulting</option><option>Other</option></select></label><label className="wide-field"><span>Description</span><textarea value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} rows={5} /></label></div><div className="opportunity-import-actions"><button className="secondary" onClick={() => setEditing(false)}>Review only</button><button className="primary" disabled={importing || !form.deadline || !form.title || !form.organisation} onClick={() => onImport(form)}>{importing ? <LoaderCircle size={15} className="spin" /> : <Plus size={15} />} Add to BidWatch</button></div></>}</section>}<div className="opportunity-detail-actions"><button className="secondary" onClick={onClose}>Close</button></div></div></div></div>;
}


function TenantLifecyclePanel({ item, onChanged }: { item: Opportunity; onChanged: () => void }) {
  const [mapping, setMapping] = useState<{ canonicalOpportunityId: string | null; pursuit: TenantPursuit | null; canonicalizationAvailable: boolean } | null>(null);
  const [events, setEvents] = useState<Array<{ id: string; event_type: string; from_state: string | null; to_state: string | null; reason: string | null; created_at: string }>>([]);
  const [tenders, setTenders] = useState<Array<{ id: string; title: string }>>([]);
  const [reason, setReason] = useState('');
  const [tenderId, setTenderId] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [showEvents, setShowEvents] = useState(false);

  async function load() {
    try {
      const response = await api.get(`/api/opportunities/${item.id}/lifecycle`);
      setMapping(response.data);
      if (response.data.pursuit?.id) {
        const eventResponse = await api.get(`/api/opportunities/${response.data.pursuit.id}/events`);
        setEvents(eventResponse.data.events || []);
      } else setEvents([]);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Could not load organisation lifecycle.');
      setMapping(null);
    }
  }
  useEffect(() => {
    void load();
    void api.get('/api/tenders').then(response => setTenders(response.data.tenders || [])).catch(() => setTenders([]));
  }, [item.id]);

  async function createPursuit() {
    setBusy(true); setErrorMessage('');
    try {
      await api.post(`/api/opportunities/legacy/${item.id}/pursuit`, {});
      await load(); onChanged();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Could not track this opportunity.');
    } finally { setBusy(false); }
  }
  async function transition(state: string, extra: Record<string, string> = {}) {
    if (state === 'dismissed' && !reason.trim()) {
      setErrorMessage('Add a reason before dismissing this opportunity.');
      return;
    }
    setBusy(true); setErrorMessage('');
    try {
      await api.request('PATCH', `/api/opportunities/${mapping?.pursuit?.id}/state`, {
        state, ...(reason.trim() ? { reason: reason.trim() } : {}), ...extra,
      });
      setReason('');
      await load(); onChanged();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Could not update the opportunity lifecycle.');
    } finally { setBusy(false); }
  }
  const pursuit = mapping?.pursuit;
  return <section className="opportunity-lifecycle-panel">
    <div className="opportunity-lifecycle-head"><div><span className="eyebrow">ORGANISATION WORKFLOW</span><h3>Opportunity lifecycle</h3><p>Private to the active organisation; platform discovery records remain unchanged.</p></div>{pursuit && <span className={`pursuit-state state-${pursuit.state}`}>{pursuit.state.replace('_', ' ')}</span>}</div>
    {!mapping ? <p className="opportunity-lifecycle-muted">Loading tenant pursuit status…</p>
      : !mapping.canonicalizationAvailable ? <p className="opportunity-lifecycle-muted">This discovery has not yet been assigned a canonical procurement identity. Tracking becomes available when its source record has been safely canonicalised.</p>
      : !pursuit ? <div className="opportunity-lifecycle-actions"><span className="opportunity-lifecycle-muted">No organisation pursuit exists yet.</span><button className="primary" disabled={busy} onClick={() => void createPursuit()}>{busy ? 'Tracking…' : 'Track for this organisation'}</button></div>
      : <>
        <div className="opportunity-lifecycle-meta"><span>{pursuit.fit_level || 'Fit not classified'}</span><span>{pursuit.relevance_score === null ? 'Unscored' : `${pursuit.relevance_score}/100 relevance`}</span><span>Updated {new Date(pursuit.updated_at).toLocaleString()}</span></div>
        <div className="opportunity-lifecycle-reason"><label htmlFor="opportunity-lifecycle-reason">Decision note {pursuit.state === 'dismissed' ? '(required to dismiss)' : '(optional)'}</label><input id="opportunity-lifecycle-reason" value={reason} maxLength={500} onChange={event => setReason(event.target.value)} placeholder="Why is the team taking this action?" /></div>
        <div className="opportunity-lifecycle-actions">
          {pursuit.state === 'new' && <><button className="secondary" disabled={busy} onClick={() => void transition('watching')}>Watch</button><button className="secondary" disabled={busy} onClick={() => void transition('qualifying')}>Qualify</button><button className="primary" disabled={busy} onClick={() => void transition('pursuing')}>Pursue</button><button className="text-btn" disabled={busy} onClick={() => void transition('dismissed')}>Dismiss</button></>}
          {pursuit.state === 'watching' && <><button className="secondary" disabled={busy} onClick={() => void transition('new')}>Back to new</button><button className="secondary" disabled={busy} onClick={() => void transition('qualifying')}>Qualify</button><button className="primary" disabled={busy} onClick={() => void transition('pursuing')}>Pursue</button><button className="text-btn" disabled={busy} onClick={() => void transition('dismissed')}>Dismiss</button></>}
          {pursuit.state === 'qualifying' && <><button className="secondary" disabled={busy} onClick={() => void transition('watching')}>Watch</button><button className="primary" disabled={busy} onClick={() => void transition('pursuing')}>Pursue</button><button className="text-btn" disabled={busy} onClick={() => void transition('dismissed')}>Dismiss</button></>}
          {pursuit.state === 'pursuing' && <><button className="secondary" disabled={busy} onClick={() => void transition('watching')}>Watch</button><button className="secondary" disabled={busy} onClick={() => void transition('qualifying')}>Back to qualifying</button><button className="text-btn" disabled={busy} onClick={() => void transition('dismissed')}>Dismiss</button><select aria-label="Tender to convert into" value={tenderId} onChange={event => setTenderId(event.target.value)}><option value="">Select organisation tender…</option>{tenders.map(tender => <option key={tender.id} value={tender.id}>{tender.title}</option>)}</select><button className="primary" disabled={busy || !tenderId} onClick={() => void transition('converted', { tenderId })}>Convert to tender</button></>}
          {pursuit.state === 'dismissed' && <button className="primary" disabled={busy} onClick={() => void transition('new')}>Restore to new</button>}
          {pursuit.state === 'converted' && <span className="opportunity-lifecycle-muted">Converted opportunities are closed to further lifecycle transitions.</span>}
        </div>
        <button className="text-btn opportunity-lifecycle-history-toggle" onClick={() => setShowEvents(value => !value)}>{showEvents ? 'Hide decision history' : `View decision history (${events.length})`}</button>
        {showEvents && <div className="opportunity-lifecycle-events">{events.map(event => <div className="opportunity-lifecycle-event" key={event.id}><b>{event.event_type.replace('_', ' ')}</b><small>{event.from_state ? `${event.from_state} → ${event.to_state}` : event.to_state || 'Created'} · {new Date(event.created_at).toLocaleString()}</small>{event.reason && <span>{event.reason}</span>}</div>)}</div>}
      </>}
    {errorMessage && <p className="opportunity-lifecycle-error" role="alert">{errorMessage}</p>}
  </section>;
}
