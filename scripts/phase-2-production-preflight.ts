import { spawnSync } from 'node:child_process';

const ALLOWED_PROJECT_REF = 'morqfszgazeotndgbvfl';
const REQUIRED_MIGRATIONS = [
  '20261118065732',
  '20261119070000',
  '20261119071000',
  '20261129033000',
  '20261129100000',
  '20261129103000',
  '20261130131407',
] as const;
const REQUIRED_TABLES = [
  'procurement_sources',
  'procurement_source_runs',
  'procurement_source_observations',
  'procurement_observation_versions',
  'canonical_opportunities',
  'canonical_opportunity_sources',
  'canonical_opportunity_events',
  'organisation_opportunities',
  'legacy_opportunity_backfill_runs',
  'legacy_opportunity_backfill_records',
  'organisation_opportunity_events',
  'organisation_subscriptions',
  'procurement_source_jobs',
  'procurement_source_scan_leases',
] as const;
const REQUIRED_FUNCTIONS = [
  'public.manage_organisation_opportunity(text,uuid,uuid,uuid,uuid,text,uuid,jsonb,text)',
  'public.create_bidwatch_organisation(uuid,text,text,text,text,text)',
  'public.accept_bidwatch_invitation(uuid,uuid)',
  'public.acquire_procurement_source_scan_lease(text,integer)',
  'public.release_procurement_source_scan_lease(text,uuid)',
  'public.enqueue_procurement_source_jobs(text,jsonb)',
  'public.claim_procurement_source_jobs(text,integer,integer)',
  'public.complete_procurement_source_job(uuid,uuid,jsonb)',
  'public.fail_procurement_source_job(uuid,uuid,text)',
  'public.reject_organisation_opportunity_event_mutation()',
] as const;
const REQUIRED_TRIGGERS = [
  'organisation_opportunity_events_append_only',
] as const;
const REQUIRED_SERVICE_ROLE_FUNCTIONS = REQUIRED_FUNCTIONS.filter(
  signature => signature !== 'public.reject_organisation_opportunity_event_mutation()',
);
const REQUIRED_INDEXES = [
  'canonical_opportunity_sources_active_observation_uidx',
  'canonical_opportunity_events_canonical_created_idx',
  'canonical_opportunity_events_observation_created_idx',
  'procurement_source_runs_source_started_idx',
  'procurement_observations_source_seen_idx',
  'procurement_observations_deadline_idx',
  'procurement_observation_versions_observed_idx',
  'canonical_opportunities_deadline_idx',
  'canonical_opportunities_buyer_reference_idx',
  'canonical_opportunity_sources_canonical_idx',
  'organisation_opportunities_org_state_updated_idx',
  'organisation_opportunities_org_deadline_lookup_idx',
  'legacy_opportunity_backfill_one_active_run_per_org_uidx',
  'legacy_opportunity_backfill_records_run_status_idx',
  'organisation_opportunity_events_tenant_parent_created_idx',
  'procurement_source_jobs_pending_idx',
  'procurement_source_jobs_expired_lease_idx',
] as const;
const REQUIRED_CONSTRAINTS = [
  'procurement_sources_key_nonempty',
  'procurement_sources_name_nonempty',
  'procurement_sources_adapter_nonempty',
  'procurement_sources_status_check',
  'procurement_source_runs_scan_type_check',
  'procurement_source_runs_status_check',
  'procurement_source_runs_counts_nonnegative',
  'procurement_source_runs_metadata_object',
  'procurement_source_runs_completion_check',
  'procurement_observations_source_key_unique',
  'procurement_observations_source_key_nonempty',
  'procurement_observations_url_nonempty',
  'procurement_observations_title_nonempty',
  'procurement_observations_hash_nonempty',
  'procurement_observations_document_links_array',
  'procurement_observations_raw_payload_object',
  'procurement_observations_status_check',
  'procurement_observations_seen_order_check',
  'procurement_observation_versions_number_check',
  'procurement_observation_versions_snapshot_object',
  'procurement_observation_versions_hash_nonempty',
  'procurement_observation_versions_number_unique',
  'procurement_observation_versions_hash_unique',
  'canonical_opportunities_key_nonempty',
  'canonical_opportunities_title_nonempty',
  'canonical_opportunities_status_check',
  'canonical_opportunity_sources_method_check',
  'canonical_opportunity_sources_confidence_check',
  'canonical_opportunity_sources_review_check',
  'canonical_opportunity_sources_reviewed_at_check',
  'canonical_opportunity_events_type_check',
  'canonical_opportunity_events_related_check',
  'canonical_opportunity_events_observation_check',
  'canonical_opportunity_events_details_object',
  'canonical_opportunity_events_reason_nonempty',
  'organisation_opportunities_org_canonical_unique',
  'organisation_opportunities_owner_membership_fk',
  'organisation_opportunities_state_check',
  'organisation_opportunities_fit_check',
  'organisation_opportunities_score_check',
  'organisation_opportunities_categories_array',
  'organisation_opportunities_terms_array',
  'organisation_opportunities_dismissed_check',
  'legacy_opportunity_backfill_runs_status_check',
  'legacy_opportunity_backfill_runs_summary_object',
  'legacy_opportunity_backfill_runs_completion_check',
  'legacy_opportunity_backfill_records_pk',
  'legacy_opportunity_backfill_records_collection_check',
  'legacy_opportunity_backfill_records_status_check',
  'legacy_opportunity_backfill_records_targets_object',
  'legacy_opportunity_backfill_records_findings_array',
  'organisation_opportunities_org_id_unique',
  'organisation_opportunity_events_type_check',
  'organisation_opportunity_events_from_state_check',
  'organisation_opportunity_events_to_state_check',
  'organisation_opportunity_events_details_object',
  'organisation_opportunity_events_reason_length',
  'organisation_opportunity_events_parent_fk',
  'organisation_subscriptions_pkey',
  'organisation_subscriptions_organisation_id_key',
  'organisation_subscriptions_plan_nonempty',
  'organisation_subscriptions_status_check',
  'procurement_source_jobs_external_id_nonempty',
  'procurement_source_jobs_hash_nonempty',
  'procurement_source_jobs_index_object',
  'procurement_source_jobs_detail_object',
  'procurement_source_jobs_status_check',
  'procurement_source_jobs_attempts_check',
  'procurement_source_jobs_lease_check',
  'procurement_source_jobs_source_external_unique',
  'procurement_source_jobs_pkey',
  'procurement_source_scan_leases_pkey',
] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA = /^[0-9a-f]{40}$/i;

export type PreflightTarget = {
  projectRef: string;
  databaseUrl: string;
  organisationId: string;
  expectedReleaseSha: string;
  actualReleaseSha: string;
};

export function validatePreflightTarget(target: PreflightTarget) {
  if (target.projectRef !== ALLOWED_PROJECT_REF) {
    throw new Error('Refusing unknown Supabase project. The configured project ref is not on the production allowlist.');
  }
  if (!UUID.test(target.organisationId)) {
    throw new Error('Refusing invalid organisation UUID.');
  }
  if (!SHA.test(target.expectedReleaseSha) || !SHA.test(target.actualReleaseSha) ||
      target.expectedReleaseSha.toLowerCase() !== target.actualReleaseSha.toLowerCase()) {
    throw new Error('Refusing release SHA mismatch. The checked-out commit must equal the operator-supplied release SHA.');
  }

  let url: URL;
  try {
    url = new URL(target.databaseUrl);
  } catch {
    throw new Error('Refusing invalid PostgreSQL connection URL.');
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.password ||
      url.pathname !== '/postgres' || url.hash || url.searchParams.get('sslmode') !== 'require') {
    throw new Error('Refusing connection URL. Require PostgreSQL, database postgres, a password, and sslmode=require.');
  }

  const directHost = 'db.' + ALLOWED_PROJECT_REF + '.supabase.co';
  const direct = url.hostname === directHost && (url.port === '' || url.port === '5432') &&
    decodeURIComponent(url.username) === 'postgres';
  const pooler = /^aws-[a-z0-9-]+\.pooler\.supabase\.com$/i.test(url.hostname) &&
    url.port === '5432' &&
    decodeURIComponent(url.username) === 'postgres.' + ALLOWED_PROJECT_REF;
  if (!direct && !pooler) {
    throw new Error('Refusing database host or user. Use this project’s direct endpoint or its session-mode pooler only.');
  }
  for (const key of url.searchParams.keys()) {
    if (key !== 'sslmode') throw new Error('Refusing unexpected PostgreSQL connection URL options.');
  }
  return {
    host: url.hostname,
    port: url.port || '5432',
    username: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: 'postgres',
  };
}

export function buildProductionPreflightSql(organisationId: string): string {
  if (!UUID.test(organisationId)) throw new Error('Invalid organisation UUID for preflight SQL.');
  const org = "'" + organisationId.toLowerCase() + "'::uuid";
  return String.raw`BEGIN TRANSACTION READ ONLY;
SELECT jsonb_build_object(
  'migrationVersions', (
    SELECT coalesce(jsonb_agg(version::text ORDER BY version), '[]'::jsonb)
    FROM supabase_migrations.schema_migrations
    WHERE version::text = ANY (ARRAY[${REQUIRED_MIGRATIONS.map(v => "'" + v + "'").join(',')}])
  ),
  'schema', jsonb_build_object(
    'tables', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'name', expected.table_name,
        'exists', c.oid IS NOT NULL,
        'rlsEnabled', coalesce(c.relrowsecurity, false),
        'anonColumnAccess', CASE WHEN c.oid IS NULL THEN false ELSE (has_any_column_privilege('anon', c.oid, 'SELECT') OR has_any_column_privilege('anon', c.oid, 'INSERT') OR has_any_column_privilege('anon', c.oid, 'UPDATE')) END,
        'authenticatedColumnAccess', CASE WHEN c.oid IS NULL THEN false ELSE (has_any_column_privilege('authenticated', c.oid, 'SELECT') OR has_any_column_privilege('authenticated', c.oid, 'INSERT') OR has_any_column_privilege('authenticated', c.oid, 'UPDATE')) END,
        'anonAccess', CASE WHEN c.oid IS NULL THEN false ELSE (
          has_table_privilege('anon', c.oid, 'SELECT') OR has_table_privilege('anon', c.oid, 'INSERT') OR
          has_table_privilege('anon', c.oid, 'UPDATE') OR has_table_privilege('anon', c.oid, 'DELETE') OR
          has_table_privilege('anon', c.oid, 'TRUNCATE') OR has_table_privilege('anon', c.oid, 'REFERENCES') OR
          has_table_privilege('anon', c.oid, 'TRIGGER') OR has_any_column_privilege('anon', c.oid, 'SELECT') OR
          has_any_column_privilege('anon', c.oid, 'INSERT') OR has_any_column_privilege('anon', c.oid, 'UPDATE') OR
          has_any_column_privilege('anon', c.oid, 'REFERENCES')
        ) END,
        'authenticatedAccess', CASE WHEN c.oid IS NULL THEN false ELSE (
          has_table_privilege('authenticated', c.oid, 'SELECT') OR has_table_privilege('authenticated', c.oid, 'INSERT') OR
          has_table_privilege('authenticated', c.oid, 'UPDATE') OR has_table_privilege('authenticated', c.oid, 'DELETE') OR
          has_table_privilege('authenticated', c.oid, 'TRUNCATE') OR has_table_privilege('authenticated', c.oid, 'REFERENCES') OR
          has_table_privilege('authenticated', c.oid, 'TRIGGER') OR has_any_column_privilege('authenticated', c.oid, 'SELECT') OR
          has_any_column_privilege('authenticated', c.oid, 'INSERT') OR has_any_column_privilege('authenticated', c.oid, 'UPDATE') OR
          has_any_column_privilege('authenticated', c.oid, 'REFERENCES')
        ) END,
        'serviceRoleSelect', CASE WHEN c.oid IS NULL THEN false ELSE has_table_privilege('service_role', c.oid, 'SELECT') END
      ) ORDER BY expected.table_name), '[]'::jsonb)
      FROM unnest(ARRAY[${REQUIRED_TABLES.map(v => "'" + v + "'").join(',')}]) AS expected(table_name)
      LEFT JOIN pg_class c ON c.oid = to_regclass('public.' || expected.table_name)
    ),
    'missingIndexes', (
      SELECT coalesce(jsonb_agg(expected.index_name ORDER BY expected.index_name), '[]'::jsonb)
      FROM unnest(ARRAY[${REQUIRED_INDEXES.map(v => "'" + v + "'").join(',')}]) AS expected(index_name)
      WHERE NOT EXISTS (
        SELECT 1
        FROM pg_index pi
        JOIN pg_class idx ON idx.oid = pi.indexrelid
        JOIN pg_namespace n ON n.oid = idx.relnamespace
        WHERE n.nspname = 'public'
          AND idx.relname = expected.index_name
          AND pi.indisvalid
          AND pi.indisready
      )
    ),
    'missingConstraints', (
      SELECT coalesce(jsonb_agg(expected.constraint_name ORDER BY expected.constraint_name), '[]'::jsonb)
      FROM unnest(ARRAY[${REQUIRED_CONSTRAINTS.map(v => "'" + v + "'").join(',')}]) AS expected(constraint_name)
      WHERE NOT EXISTS (
        SELECT 1 FROM pg_constraint pc
        JOIN pg_namespace pn ON pn.oid = pc.connamespace
        WHERE pn.nspname = 'public'
          AND pc.conname = expected.constraint_name
          AND pc.convalidated
      )
    ),
    'missingFunctions', (
      SELECT coalesce(jsonb_agg(expected.function_signature ORDER BY expected.function_signature), '[]'::jsonb)
      FROM unnest(ARRAY[${REQUIRED_FUNCTIONS.map(v => "'" + v + "'").join(',')}]) AS expected(function_signature)
      WHERE to_regprocedure(expected.function_signature) IS NULL
    ),
    'invalidFunctionGrants', (
      SELECT coalesce(jsonb_agg(expected.function_signature ORDER BY expected.function_signature), '[]'::jsonb)
      FROM unnest(ARRAY[${REQUIRED_FUNCTIONS.map(v => "'" + v + "'").join(',')}]) AS expected(function_signature)
      WHERE to_regprocedure(expected.function_signature) IS NOT NULL
        AND (
          has_function_privilege('anon', to_regprocedure(expected.function_signature), 'EXECUTE')
          OR has_function_privilege('authenticated', to_regprocedure(expected.function_signature), 'EXECUTE')
          OR (
            expected.function_signature = ANY (ARRAY[${REQUIRED_SERVICE_ROLE_FUNCTIONS.map(v => "'" + v + "'").join(',')}])
            AND NOT has_function_privilege('service_role', to_regprocedure(expected.function_signature), 'EXECUTE')
          )
        )
    ),
    'missingTriggers', (
      SELECT coalesce(jsonb_agg(expected.trigger_name ORDER BY expected.trigger_name), '[]'::jsonb)
      FROM unnest(ARRAY[${REQUIRED_TRIGGERS.map(v => "'" + v + "'").join(',')}]) AS expected(trigger_name)
      WHERE NOT EXISTS (
        SELECT 1
        FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = 'organisation_opportunity_events'
          AND t.tgname = expected.trigger_name
          AND NOT t.tgisinternal
      )
    )
  ),
  'organisation', (
    SELECT jsonb_build_object(
      'legacyWorkspaceMatch', count(*) = 1,
      'active', coalesce(bool_and(status = 'active'), false)
    )
    FROM public.organisations
    WHERE id = ${org} AND slug = 'legacy-bidwatch-workspace'
  ),
  'legacy', (
    WITH org_updates AS (
      SELECT id, record, scope_type
      FROM public.app_records
      WHERE table_name = 'opportunity_updates' AND organisation_id = ${org}
    ),
    org_changes AS (
      SELECT id
      FROM public.app_records
      WHERE table_name = 'opportunity_changes' AND organisation_id = ${org}
    ),
    global_runs AS (
      SELECT record, scope_type, organisation_id
      FROM public.app_records
      WHERE table_name = 'opportunity_source_runs'
    ),
    imported AS (
      SELECT
        CASE
          WHEN record ->> 'importedTenderId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
          THEN (record ->> 'importedTenderId')::uuid
          ELSE NULL
        END AS tender_id,
        record
      FROM org_updates
      WHERE record ->> 'state' = 'imported'
    )
    SELECT jsonb_build_object(
      'opportunityUpdates', (SELECT count(*) FROM org_updates),
      'opportunityChanges', (SELECT count(*) FROM org_changes),
      'globalSourceRuns', (SELECT count(*) FROM global_runs),
      'updatesNotOrganisationScoped', (SELECT count(*) FROM org_updates WHERE scope_type IS DISTINCT FROM 'organisation'),
      'sourceRunsNotGlobalScope', (SELECT count(*) FROM global_runs WHERE scope_type IS DISTINCT FROM 'global' OR organisation_id IS NOT NULL),
      'organisationTenders', (
        SELECT count(*) FROM public.app_records
        WHERE table_name = 'tenders' AND scope_type = 'organisation' AND organisation_id = ${org}
      ),
      'updatesMissingSourceId', (SELECT count(*) FROM org_updates WHERE nullif(btrim(record ->> 'sourceId'), '') IS NULL),
      'updatesMissingTitle', (SELECT count(*) FROM org_updates WHERE nullif(btrim(record ->> 'title'), '') IS NULL),
      'updatesMissingUrl', (SELECT count(*) FROM org_updates WHERE nullif(btrim(record ->> 'url'), '') IS NULL),
      'updatesMissingState', (SELECT count(*) FROM org_updates WHERE nullif(btrim(record ->> 'state'), '') IS NULL),
      'importedUpdates', (SELECT count(*) FROM imported),
      'importedTenderInvalidId', (SELECT count(*) FROM imported WHERE tender_id IS NULL),
      'importedTenderMissing', (
        SELECT count(*) FROM imported i
        WHERE i.tender_id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM public.app_records t WHERE t.id = i.tender_id AND t.table_name = 'tenders'
        )
      ),
      'importedTenderScopeMismatch', (
        SELECT count(*) FROM imported i
        JOIN public.app_records t ON t.id = i.tender_id AND t.table_name = 'tenders'
        WHERE t.scope_type IS DISTINCT FROM 'organisation' OR t.organisation_id IS DISTINCT FROM ${org}
      ),
      'importedTenderInvalidShape', (
        SELECT count(*) FROM imported i
        JOIN public.app_records t ON t.id = i.tender_id AND t.table_name = 'tenders'
        WHERE jsonb_typeof(t.record) IS DISTINCT FROM 'object' OR nullif(btrim(t.record ->> 'title'), '') IS NULL
      ),
      'sourceRunOnlySourceCount', (
        SELECT count(*) FROM (
          SELECT DISTINCT nullif(btrim(r.record ->> 'sourceId'), '') AS source_id
          FROM global_runs r
          WHERE nullif(btrim(r.record ->> 'sourceId'), '') IS NOT NULL
          EXCEPT
          SELECT DISTINCT nullif(btrim(u.record ->> 'sourceId'), '')
          FROM org_updates u
          WHERE nullif(btrim(u.record ->> 'sourceId'), '') IS NOT NULL
        ) source_only
      )
    )
  )
);
COMMIT;`;
}

function runPsql(sql: string, connection: ReturnType<typeof validatePreflightTarget>) {
  const result = spawnSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    encoding: 'utf8',
    timeout: 60_000,
    maxBuffer: 1024 * 1024,
    env: {
      ...process.env,
      PGHOST: connection.host,
      PGPORT: connection.port,
      PGUSER: connection.username,
      PGPASSWORD: connection.password,
      PGDATABASE: connection.database,
      PGSSLMODE: 'require',
      PGCONNECT_TIMEOUT: '10',
      PGOPTIONS: '-c default_transaction_read_only=on',
    },
  });
  if (result.error || result.status !== 0) {
    throw new Error('Read-only PostgreSQL preflight query failed. Check psql availability, network access, and database credentials; connection details were not logged.');
  }
  const output = result.stdout.trim();
  try {
    return JSON.parse(output);
  } catch {
    throw new Error('Preflight query returned an unexpected result; no database changes were made.');
  }
}

export function assertCleanWorkingTree(statusPorcelain: string): void {
  if (statusPorcelain.length > 0) {
    throw new Error('Refusing dirty Git working tree. Commit or discard tracked and untracked changes before running production preflight.');
  }
}

function assertRepositoryWorkingTreeClean(): void {
  const result = spawnSync('git', ['status', '--porcelain=v1', '--untracked-files=all'], {
    encoding: 'utf8',
    timeout: 5_000,
  });
  if (result.error || result.status !== 0) {
    throw new Error('Could not verify Git working-tree state; refusing production preflight.');
  }
  assertCleanWorkingTree(result.stdout);
}

function getCurrentGitSha(): string {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', timeout: 5_000 });
  if (result.status !== 0 || !SHA.test(result.stdout.trim())) {
    throw new Error('Could not determine the checked-out Git release SHA.');
  }
  return result.stdout.trim().toLowerCase();
}

export function assessPreflight(report: any) {
  const expectedVersions = [...REQUIRED_MIGRATIONS];
  const appliedVersions = Array.isArray(report.migrationVersions) ? report.migrationVersions : [];
  const missingMigrations: string[] = expectedVersions.filter(version => !appliedVersions.includes(version));
  const tables = Array.isArray(report.schema?.tables) ? report.schema.tables : [];
  const tableByName = new Map(tables.map((table: any) => [table.name, table]));
  const missingTables: string[] = REQUIRED_TABLES.filter(name => !(tableByName.get(name) as any)?.exists);
  const rlsDisabledTables: string[] = tables.filter((table: any) => table.exists && !table.rlsEnabled).map((table: any) => table.name);
  const publicGrants: string[] = tables.filter((table: any) => table.exists && (
    table.anonAccess || table.authenticatedAccess ||
    table.anonColumnAccess || table.authenticatedColumnAccess
  )).map((table: any) => table.name);
  const missingServiceRoleSelect: string[] = tables.filter((table: any) => table.exists && !table.serviceRoleSelect).map((table: any) => table.name);
  const missingIndexes: string[] = Array.isArray(report.schema?.missingIndexes) ? report.schema.missingIndexes : [...REQUIRED_INDEXES];
  const missingConstraints: string[] = Array.isArray(report.schema?.missingConstraints) ? report.schema.missingConstraints : [...REQUIRED_CONSTRAINTS];
  const missingFunctions: string[] = Array.isArray(report.schema?.missingFunctions) ? report.schema.missingFunctions : [...REQUIRED_FUNCTIONS];
  const missingTriggers: string[] = Array.isArray(report.schema?.missingTriggers) ? report.schema.missingTriggers : [...REQUIRED_TRIGGERS];
  const invalidFunctionGrants: string[] = Array.isArray(report.schema?.invalidFunctionGrants) ? report.schema.invalidFunctionGrants : [...REQUIRED_FUNCTIONS];
  const legacy = report.legacy || {};
  const organisationReady = report.organisation?.legacyWorkspaceMatch === true && report.organisation?.active === true;
  const dataBlockers: string[] = [
    ...(!organisationReady ? ['legacy_organisation_missing_or_inactive'] : []),
    ...(Number(legacy.updatesNotOrganisationScoped || 0) ? ['updates_not_organisation_scoped'] : []),
    ...(Number(legacy.updatesMissingSourceId || 0) ? ['updates_missing_source_id'] : []),
    ...(Number(legacy.updatesMissingTitle || 0) ? ['updates_missing_title'] : []),
    ...(Number(legacy.updatesMissingUrl || 0) ? ['updates_missing_url'] : []),
    ...(Number(legacy.updatesMissingState || 0) ? ['updates_missing_state'] : []),
    ...(Number(legacy.sourceRunsNotGlobalScope || 0) ? ['source_runs_not_global_scope'] : []),
    ...(Number(legacy.importedTenderInvalidId || 0) ? ['imported_tender_invalid_id'] : []),
    ...(Number(legacy.importedTenderMissing || 0) ? ['imported_tender_missing'] : []),
    ...(Number(legacy.importedTenderScopeMismatch || 0) ? ['imported_tender_scope_mismatch'] : []),
    ...(Number(legacy.importedTenderInvalidShape || 0) ? ['imported_tender_invalid_shape'] : []),
    ...(Number(legacy.sourceRunOnlySourceCount || 0) ? ['source_run_only_sources_require_validation'] : []),
  ];
  const schemaReady = missingMigrations.length === 0 && missingTables.length === 0 &&
    rlsDisabledTables.length === 0 && publicGrants.length === 0 &&
    missingServiceRoleSelect.length === 0 && missingIndexes.length === 0 && missingConstraints.length === 0 && missingFunctions.length === 0 && missingTriggers.length === 0 && invalidFunctionGrants.length === 0;
  const dataChecksClear = dataBlockers.length === 0;
  return {
    schemaReady,
    dataChecksClear,
    dataReady: false,
    restoreRehearsalVerified: false,
    productionReady: false,
    blockers: [
      ...missingMigrations.map(value => 'migration_not_applied:' + value),
      ...missingTables.map(value => 'table_missing:' + value),
      ...rlsDisabledTables.map(value => 'rls_disabled:' + value),
      ...publicGrants.map(value => 'unexpected_anon_or_authenticated_grant:' + value),
      ...missingServiceRoleSelect.map(value => 'service_role_select_missing:' + value),
      ...missingIndexes.map(value => 'index_missing:' + value),
      ...missingConstraints.map(value => 'constraint_missing:' + value),
      ...missingFunctions.map(value => 'function_missing:' + value),
      ...missingTriggers.map(value => 'trigger_missing:' + value),
      ...invalidFunctionGrants.map(value => 'function_grants_invalid:' + value),
      ...dataBlockers,
      'full_legacy_dry_run_required_before_backfill',
      'restore_rehearsal_not_verified',
      'separate_schema_migration_approval_required',
      'separate_backfill_approval_required',
    ],
  };
}

async function main() {
  if (process.env.PHASE2_PREFLIGHT_CONFIRM !== 'READ_ONLY_PRODUCTION_PREFLIGHT') {
    throw new Error('Refusing to run. Set PHASE2_PREFLIGHT_CONFIRM=READ_ONLY_PRODUCTION_PREFLIGHT to acknowledge this is a read-only production inspection.');
  }
  const projectRef = process.env.PHASE2_PREFLIGHT_PROJECT_REF || '';
  const organisationId = process.env.PHASE2_PREFLIGHT_ORGANISATION_ID || '';
  const expectedReleaseSha = process.env.PHASE2_PREFLIGHT_RELEASE_SHA || '';
  assertRepositoryWorkingTreeClean();
  const actualReleaseSha = getCurrentGitSha();
  const databaseUrl = process.env.PHASE2_PREFLIGHT_DATABASE_URL || '';
  const connection = validatePreflightTarget({ projectRef, databaseUrl, organisationId, expectedReleaseSha, actualReleaseSha });
  const raw = runPsql(buildProductionPreflightSql(organisationId), connection);

  let activeRunCount = 0;
  let ledgerCounts: Record<string, unknown> = {};
  const backfillRunsExist = raw.schema?.tables?.some((table: any) =>
    table.name === 'legacy_opportunity_backfill_runs' && table.exists);
  const backfillRecordsExist = raw.schema?.tables?.some((table: any) =>
    table.name === 'legacy_opportunity_backfill_records' && table.exists);
  if (backfillRunsExist) {
    const active = runPsql(
      'BEGIN TRANSACTION READ ONLY; SELECT jsonb_build_object(' +
      "'activeRuns', (SELECT count(*) FROM public.legacy_opportunity_backfill_runs WHERE organisation_id = '" + organisationId + "'::uuid AND status = 'running')" +
      '); COMMIT;',
      connection,
    );
    activeRunCount = Number(active.activeRuns || 0);
  }
  if (backfillRecordsExist) {
    const ledger = runPsql(
      'BEGIN TRANSACTION READ ONLY; SELECT coalesce(jsonb_object_agg(legacy_collection || \':\' || status, row_count), \'{}\'::jsonb) FROM (' +
      'SELECT legacy_collection, status, count(*) AS row_count FROM public.legacy_opportunity_backfill_records ' +
      "WHERE organisation_id = '" + organisationId + "'::uuid GROUP BY legacy_collection, status" +
      ') counts; COMMIT;',
      connection,
    );
    ledgerCounts = ledger || {};
  }

  const assessment = assessPreflight(raw);
  if (activeRunCount > 0) assessment.blockers.push('active_backfill_run_exists');
  const report = {
    reportVersion: 1,
    mode: 'read-only-production-preflight',
    generatedAt: new Date().toISOString(),
    target: {
      projectRef,
      organisationId: organisationId.toLowerCase(),
      releaseSha: actualReleaseSha,
      databaseHost: connection.host,
    },
    safety: {
      productionTouched: false,
      databaseWrites: false,
      storageAccess: false,
      rawLegacyPayloadsReadIntoClient: false,
      rawLegacyPayloadsIncluded: false,
      transactionReadOnly: true,
    },
    migrationVersionsApplied: raw.migrationVersions,
    schema: {
      tableChecks: raw.schema.tables,
      missingIndexes: raw.schema.missingIndexes,
      missingConstraints: raw.schema.missingConstraints,
      missingFunctions: raw.schema.missingFunctions,
      missingTriggers: raw.schema.missingTriggers,
      invalidFunctionGrants: raw.schema.invalidFunctionGrants,
    },
    legacy: raw.legacy,
    backfill: {
      activeRunCount,
      ledgerCounts,
    },
    assessment,
  };
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  main().catch(error => {
    process.stderr.write((error instanceof Error ? error.message : 'Preflight failed.') + '\n');
    process.exitCode = 1;
  });
}
