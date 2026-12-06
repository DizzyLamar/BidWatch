import { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Clock3, Database, RefreshCw, ShieldAlert } from 'lucide-react';
import { api } from './platform';

type QueueHealth = {
  status: 'available' | 'unavailable' | 'source-not-configured';
  pending?: number;
  processing?: number;
  completed?: number;
  dead?: number;
  expiredLeases?: number;
  completedLast24Hours?: number;
  oldestPendingAt?: string | null;
  oldestPendingAgeMinutes?: number | null;
};
type SourceHealth = {
  id: string;
  name: string;
  health: string;
  ageHours: number | null;
  lastRun: null | {
    status?: string;
    checkedAt?: string;
    fetchedCount?: number;
    parsedCount?: number;
    relevantCount?: number;
    failedCount?: number;
    durationMs?: number;
    message?: string;
  };
};
type HealthResponse = { checkedAt: string; queue: QueueHealth; sources: SourceHealth[] };

function timestamp(value?: string | null) {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not recorded' : date.toLocaleString();
}
function ageLabel(minutes?: number | null) {
  if (minutes == null) return 'No pending jobs';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  return remaining ? `${hours}h ${remaining}m` : `${hours}h`;
}
function statusLabel(status: string) {
  return status.replaceAll('-', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
}

export default function ProcurementOperations() {
  const [data, setData] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const response = await api.get('/api/opportunities/source-health');
      setData(response.data as HealthResponse);
    } catch (reason: any) {
      setError(reason?.message || 'Could not load procurement operations health.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const queue = data?.queue;
  const queueAvailable = queue?.status === 'available';
  const queueMetrics = [
    { label: 'Pending', value: queue?.pending, note: 'Waiting for a worker', icon: <Clock3 size={17} /> },
    { label: 'Processing', value: queue?.processing, note: 'Currently leased', icon: <Activity size={17} /> },
    { label: 'Completed', value: queue?.completed, note: 'All-time completed', icon: <CheckCircle2 size={17} /> },
    { label: 'Dead letter', value: queue?.dead, note: 'Needs investigation', icon: <ShieldAlert size={17} /> },
  ];

  return (
    <div className="procurement-ops-page">
      <header className="page-head procurement-ops-head">
        <div>
          <h1>Procurement operations</h1>
          <p>Source discovery, MANePS detail processing and queue health.</p>
        </div>
        <button className="secondary procurement-ops-refresh" onClick={() => void load(true)} disabled={loading || refreshing}>
          <RefreshCw size={15} className={refreshing ? 'ops-spin' : ''} />
          {refreshing ? 'Refreshing' : 'Refresh'}
        </button>
      </header>

      {error && <div className="procurement-ops-alert" role="alert"><AlertTriangle size={17} /><span>{error}</span></div>}
      {loading && !data ? <section className="panel procurement-ops-empty">Loading procurement operations health…</section> : null}

      {data && (
        <>
          <section className="procurement-ops-section">
            <div className="procurement-ops-section-head">
              <div><span className="ops-eyebrow">DURABLE DETAIL PIPELINE</span><h2>MANePS queue</h2></div>
              <span className={queueAvailable ? 'ops-state ops-state-good' : 'ops-state ops-state-warn'}>
                {queueAvailable ? 'Queue connected' : statusLabel(queue?.status || 'unavailable')}
              </span>
            </div>
            {queueAvailable ? (
              <>
                <div className="procurement-ops-metrics">
                  {queueMetrics.map(metric => (
                    <article className="panel procurement-ops-metric" key={metric.label}>
                      <div className="ops-metric-label">{metric.icon}<span>{metric.label}</span></div>
                      <strong>{metric.value ?? 0}</strong>
                      <small>{metric.note}</small>
                    </article>
                  ))}
                </div>
                <div className="panel procurement-ops-details">
                  <div><span>Expired leases</span><strong>{queue?.expiredLeases ?? 0}</strong><small>Processing jobs whose lease time elapsed</small></div>
                  <div><span>Completed in 24 hours</span><strong>{queue?.completedLast24Hours ?? 0}</strong><small>Detail jobs completed recently</small></div>
                  <div><span>Oldest pending job</span><strong>{ageLabel(queue?.oldestPendingAgeMinutes)}</strong><small>{timestamp(queue?.oldestPendingAt)}</small></div>
                </div>
                {(Number(queue?.dead) > 0 || Number(queue?.expiredLeases) > 0) && (
                  <div className="procurement-ops-alert"><AlertTriangle size={17} /><span>Queue attention required. Review dead-letter jobs and expired leases before assuming the source is fully processed.</span></div>
                )}
              </>
            ) : (
              <div className="panel procurement-ops-empty">
                <Database size={20} />
                <div><strong>Queue metrics unavailable</strong><p>The queue migration may not be installed on this environment, or the MANePS source is not configured. This does not confirm that the queue is empty.</p></div>
              </div>
            )}
          </section>

          <section className="procurement-ops-section">
            <div className="procurement-ops-section-head">
              <div><span className="ops-eyebrow">DISCOVERY ADAPTERS</span><h2>Source health</h2></div>
              <small>Last checked {timestamp(data.checkedAt)}</small>
            </div>
            <div className="panel procurement-ops-source-list">
              {data.sources?.length ? data.sources.map(source => (
                <article className="procurement-ops-source" key={source.id}>
                  <div className="ops-source-main">
                    <strong>{source.name}</strong>
                    <span>{source.lastRun?.message || (source.lastRun ? `${source.lastRun.fetchedCount ?? 0} fetched · ${source.lastRun.parsedCount ?? 0} parsed · ${source.lastRun.relevantCount ?? 0} relevant` : 'No discovery run recorded')}</span>
                  </div>
                  <div className="ops-source-meta">
                    <span className={source.health === 'healthy' || source.health === 'success-empty' ? 'ops-state ops-state-good' : 'ops-state ops-state-warn'}>{statusLabel(source.health)}</span>
                    <small>{source.ageHours == null ? 'No run' : `${source.ageHours}h ago`}</small>
                  </div>
                </article>
              )) : <div className="procurement-ops-empty">No procurement sources are registered.</div>}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
