import type { DatabaseScope } from './scoped-records';

export type TenantLifecycleState =
  | 'new'
  | 'watching'
  | 'qualifying'
  | 'pursuing'
  | 'dismissed'
  | 'converted';

export type TenantOpportunityClassification = {
  fit_level?: 'direct' | 'partner' | 'peripheral' | null;
  relevance_score?: number | null;
  classification_version?: string | null;
  matched_categories?: string[];
  matched_terms?: string[];
  classification_reason?: string | null;
};

export type TenantOpportunityLifecycleEvent = {
  id: string;
  organisation_id: string;
  organisation_opportunity_id: string;
  event_type: 'created' | 'classification_updated' | 'state_changed' | 'dismissed' | 'restored' | 'converted';
  actor_user_id: string | null;
  from_state: TenantLifecycleState | null;
  to_state: TenantLifecycleState | null;
  reason: string | null;
  details: Record<string, unknown>;
  created_at: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STATES = new Set<TenantLifecycleState>([
  'new', 'watching', 'qualifying', 'pursuing', 'dismissed', 'converted',
]);

function requiredUuid(value: string, label: string): string {
  if (!UUID.test(value)) throw new Error(`A valid ${label} UUID is required.`);
  return value;
}

function activeOrganisation(getScope: () => DatabaseScope | null): string {
  const scope = getScope();
  if (!scope || scope.kind !== 'organisation' || !UUID.test(scope.organisationId)) {
    throw new Error('A verified active organisation scope is required for lifecycle writes.');
  }
  return scope.organisationId;
}

function safeReason(reason?: string): string | null {
  if (reason === undefined || reason === null) return null;
  if (typeof reason !== 'string') throw new Error('Lifecycle reason must be text.');
  const value = reason.trim();
  if (!value) return null;
  if (value.length > 500) throw new Error('Lifecycle reason must be 500 characters or fewer.');
  return value;
}

function safeClassification(value: TenantOpportunityClassification = {}): TenantOpportunityClassification {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Opportunity classification must be an object.');
  }
  const result: TenantOpportunityClassification = {};
  if (value.fit_level !== undefined) {
    if (value.fit_level !== null && !['direct', 'partner', 'peripheral'].includes(value.fit_level)) {
      throw new Error('Invalid opportunity fit level.');
    }
    result.fit_level = value.fit_level;
  }
  if (value.relevance_score !== undefined) {
    if (value.relevance_score !== null && (!Number.isFinite(value.relevance_score) || value.relevance_score < 0 || value.relevance_score > 100)) {
      throw new Error('Relevance score must be between 0 and 100.');
    }
    result.relevance_score = value.relevance_score;
  }
  if (value.classification_version !== undefined) {
    if (value.classification_version !== null && typeof value.classification_version !== 'string') {
      throw new Error('Classification version must be text.');
    }
    result.classification_version = value.classification_version === null ? null : value.classification_version.slice(0, 120);
  }
  for (const key of ['matched_categories', 'matched_terms'] as const) {
    if (value[key] !== undefined) {
      if (!Array.isArray(value[key]) || value[key]!.length > 100
        || value[key]!.some(item => typeof item !== 'string' || item.length > 120)) {
        throw new Error(`${key} must contain at most 100 strings of 120 characters each.`);
      }
      result[key] = [...new Set(value[key]!.map(item => item.trim()).filter(Boolean))];
    }
  }
  if (value.classification_reason !== undefined) {
    if (value.classification_reason !== null && typeof value.classification_reason !== 'string') {
      throw new Error('Classification reason must be text.');
    }
    result.classification_reason = value.classification_reason === null
      ? null : value.classification_reason.slice(0, 1000);
  }
  return result;
}

/**
 * Tenant lifecycle writes are routed through one Postgres RPC so the row
 * mutation and append-only audit event commit or roll back together.
 * Organisation scope and actor identity are supplied by verified middleware,
 * never by request payloads.
 */
export function createTenantOpportunityLifecycleService(
  client: any,
  getScope: () => DatabaseScope | null,
  getActorUserId: () => string | null,
  assertAuthorised: () => boolean,
) {
  function context() {
    if (!client) throw new Error('Supabase is not configured.');
    if (!assertAuthorised()) throw new Error('Opportunity lifecycle permission is required.');
    const organisationId = activeOrganisation(getScope);
    const actorUserId = getActorUserId();
    if (!actorUserId || !UUID.test(actorUserId)) {
      throw new Error('A verified authenticated actor is required for lifecycle writes.');
    }
    return { organisationId, actorUserId };
  }

  async function mutate(args: Record<string, unknown>) {
    const { organisationId, actorUserId } = context();
    const { data, error } = await client.rpc('manage_organisation_opportunity', {
      p_action: args.action,
      p_organisation_id: organisationId,
      p_actor_user_id: actorUserId,
      p_canonical_opportunity_id: args.canonicalOpportunityId ?? null,
      p_organisation_opportunity_id: args.organisationOpportunityId ?? null,
      p_to_state: args.toState ?? null,
      p_tender_id: args.tenderId ?? null,
      p_classification: args.classification ?? {},
      p_reason: args.reason ?? null,
    });
    if (error) throw new Error(error.message || 'Tenant opportunity lifecycle operation failed.');
    return data;
  }

  return {
    async create(canonicalOpportunityId: string, classification: TenantOpportunityClassification = {}, reason?: string) {
      return mutate({
        action: 'create',
        canonicalOpportunityId: requiredUuid(canonicalOpportunityId, 'canonical opportunity'),
        classification: safeClassification(classification),
        reason: safeReason(reason),
      });
    },

    async updateClassification(organisationOpportunityId: string, classification: TenantOpportunityClassification, reason?: string) {
      return mutate({
        action: 'update_classification',
        organisationOpportunityId: requiredUuid(organisationOpportunityId, 'organisation opportunity'),
        classification: safeClassification(classification),
        reason: safeReason(reason),
      });
    },

    async transition(
      organisationOpportunityId: string,
      toState: TenantLifecycleState,
      options: { tenderId?: string; reason?: string } = {},
    ) {
      if (!options || typeof options !== 'object' || Array.isArray(options)) {
        throw new Error('Lifecycle transition options must be an object.');
      }
      if (!STATES.has(toState)) throw new Error('Invalid target lifecycle state.');
      if (toState === 'converted' && !options.tenderId) {
        throw new Error('A same-organisation tender is required for conversion.');
      }
      if (toState !== 'converted' && options.tenderId) {
        throw new Error('A tender can only be supplied when converting an opportunity.');
      }
      return mutate({
        action: 'transition',
        organisationOpportunityId: requiredUuid(organisationOpportunityId, 'organisation opportunity'),
        toState,
        tenderId: options.tenderId ? requiredUuid(options.tenderId, 'tender') : null,
        reason: safeReason(options.reason),
      });
    },

    async listEvents(organisationOpportunityId: string, limit = 100): Promise<TenantOpportunityLifecycleEvent[]> {
      const { organisationId } = context();
      const opportunityId = requiredUuid(organisationOpportunityId, 'organisation opportunity');
      const boundedLimit = Number.isFinite(limit) ? Math.max(1, Math.min(100, Math.trunc(limit))) : 100;
      const { data, error } = await client
        .from('organisation_opportunity_events')
        .select('id,organisation_id,organisation_opportunity_id,event_type,actor_user_id,from_state,to_state,reason,details,created_at')
        .eq('organisation_id', organisationId)
        .eq('organisation_opportunity_id', opportunityId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(boundedLimit);
      if (error) throw new Error(error.message || 'Could not read opportunity audit events.');
      return (data || []) as TenantOpportunityLifecycleEvent[];
    },
  };
}
