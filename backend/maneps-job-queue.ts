import { createHash } from 'node:crypto';
import { supabaseAdmin } from './runtime';

export type ManepsIndexRecord = Record<string, unknown> & { ocid?: unknown };
export type ManepsJob = {
  id: string;
  external_id: string;
  index_payload: Record<string, unknown>;
  index_hash: string;
  status: 'pending' | 'processing' | 'completed' | 'dead';
  attempts: number;
  max_attempts: number;
  lease_token: string | null;
  locked_until: string | null;
  detail_payload: Record<string, unknown> | null;
};

export type ClaimedManepsJob = ManepsJob & { lease_token: string; locked_until: string };

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return '{' + Object.keys(object).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(object[key])).join(',') + '}';
  }
  return JSON.stringify(value) ?? 'null';
}

function indexIdentity(record: ManepsIndexRecord): string {
  return typeof record.ocid === 'string' ? record.ocid.trim() : '';
}

function assertRpcResult<T>(result: { data: T; error: { message: string; code?: string } | null }, action: string): T {
  if (result.error) {
    const failure = new Error(action + ': ' + result.error.message);
    if (result.error.code) Object.assign(failure, { code: result.error.code });
    throw failure;
  }
  return result.data;
}

/**
 * Only these failures mean the queue migration/configuration is unavailable.
 * Transient database/network errors must not silently bypass the scan lease.
 */
export function isManepsQueueUnavailableError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.message === 'Supabase is not configured.') return true;
  const code = (error as Error & { code?: string }).code;
  if (code && ['PGRST202', 'PGRST205', '42P01', '42883'].includes(code)) return true;
  return /could not find the function .* in the schema cache|relation .* does not exist|function .* does not exist/i.test(error.message);
}

export function createManepsJobQueue(client: any) {
  function database() {
    if (!client) throw new Error('Supabase is not configured.');
    return client;
  }

  return {

    async acquireScanLease(leaseSeconds = 1800): Promise<string | null> {
      if (!Number.isInteger(leaseSeconds) || leaseSeconds < 60 || leaseSeconds > 3600) {
        throw new Error('Scan lease duration must be between 60 and 3600 seconds.');
      }
      const data = assertRpcResult<string | null>(
        await database().rpc('acquire_procurement_source_scan_lease', {
          p_source_key: 'maneps',
          p_lease_seconds: leaseSeconds,
        }),
        'Could not acquire MANePS scan lease',
      );
      return typeof data === 'string' ? data : null;
    },

    async releaseScanLease(leaseToken: string): Promise<boolean> {
      const data = assertRpcResult<boolean>(
        await database().rpc('release_procurement_source_scan_lease', {
          p_source_key: 'maneps',
          p_lease_token: leaseToken,
        }),
        'Could not release MANePS scan lease',
      );
      return data === true;
    },

    async enqueueIndexRecords(records: ManepsIndexRecord[]): Promise<number> {
      const unique = new Map<string, ManepsIndexRecord>();
      for (const record of records) {
        const externalId = indexIdentity(record);
        if (externalId) unique.set(externalId, record);
      }
      const items = Array.from(unique, ([external_id, index_payload]) => ({
        external_id,
        index_payload,
        index_hash: createHash('sha256').update(canonicalJson(index_payload)).digest('hex'),
      }));
      let changed = 0;
      // An empty batch is still a capability check: without it, an empty
      // MANePS index could be mistaken for a complete snapshot before the
      // queue migration has been installed.
      if (items.length === 0) {
        const data = assertRpcResult<number>(
          await database().rpc('enqueue_procurement_source_jobs', {
            p_source_key: 'maneps',
            p_items: [],
          }),
          'Could not verify MANePS detail queue availability',
        );
        return Number(data || 0);
      }
      for (let offset = 0; offset < items.length; offset += 500) {
        const batch = items.slice(offset, offset + 500);
        const data = assertRpcResult<number>(
          await database().rpc('enqueue_procurement_source_jobs', {
            p_source_key: 'maneps',
            p_items: batch,
          }),
          'Could not enqueue MANePS detail jobs',
        );
        changed += Number(data || 0);
      }
      return changed;
    },

    async claim(limit = 25, leaseSeconds = 180): Promise<ClaimedManepsJob[]> {
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Claim limit must be between 1 and 100.');
      if (!Number.isInteger(leaseSeconds) || leaseSeconds < 30 || leaseSeconds > 900) throw new Error('Lease duration must be between 30 and 900 seconds.');
      const data = assertRpcResult<ManepsJob[]>(
        await database().rpc('claim_procurement_source_jobs', {
          p_source_key: 'maneps',
          p_limit: limit,
          p_lease_seconds: leaseSeconds,
        }),
        'Could not claim MANePS detail jobs',
      );
      return (data || []).filter(job => job.status === 'processing' && Boolean(job.lease_token && job.locked_until)) as ClaimedManepsJob[];
    },


    async listJobs(externalIds: string[]): Promise<Array<Pick<ManepsJob, 'external_id' | 'status' | 'detail_payload'>>> {
      if (!externalIds.length) return [];
      const client = database();
      const sourceResult = await client.from('procurement_sources')
        .select('id').eq('source_key', 'maneps').maybeSingle();
      if (sourceResult.error) throw new Error('Could not resolve MANePS source registry: ' + sourceResult.error.message);
      if (!sourceResult.data?.id) throw new Error('MANePS source registry is not initialized.');
      const rows: Array<Pick<ManepsJob, 'external_id' | 'status' | 'detail_payload'>> = [];
      for (let offset = 0; offset < externalIds.length; offset += 500) {
        const batch = externalIds.slice(offset, offset + 500);
        const result = await client.from('procurement_source_jobs')
          .select('external_id,status,detail_payload')
          .eq('source_id', sourceResult.data.id)
          .in('external_id', batch);
        if (result.error) throw new Error('Could not read MANePS job results: ' + result.error.message);
        rows.push(...(result.data || []));
      }
      return rows;
    },

    async complete(job: ClaimedManepsJob, detailPayload: Record<string, unknown>): Promise<boolean> {
      if (!job.lease_token) throw new Error('A current job lease is required.');
      const data = assertRpcResult<boolean>(
        await database().rpc('complete_procurement_source_job', {
          p_job_id: job.id,
          p_lease_token: job.lease_token,
          p_detail_payload: detailPayload,
        }),
        'Could not complete MANePS detail job',
      );
      return data === true;
    },

    async fail(job: ClaimedManepsJob, safeError: string): Promise<boolean> {
      if (!job.lease_token) throw new Error('A current job lease is required.');
      const data = assertRpcResult<boolean>(
        await database().rpc('fail_procurement_source_job', {
          p_job_id: job.id,
          p_lease_token: job.lease_token,
          p_safe_error: safeError.slice(0, 1000),
        }),
        'Could not record MANePS detail job failure',
      );
      return data === true;
    },
  };
}

export const manepsJobQueue = createManepsJobQueue(supabaseAdmin);
