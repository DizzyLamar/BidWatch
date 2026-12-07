import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessPreflight,
  assertCleanWorkingTree,
  buildProductionPreflightSql,
  validatePreflightTarget,
} from '../scripts/phase-2-production-preflight';

const PROJECT = 'morqfszgazeotndgbvfl';
const ORG = 'ab7201fc-e956-4d6c-8063-161f7d8cf87a';
const SHA = 'a'.repeat(40);
const directUrl = `postgresql://postgres:secret@db.${PROJECT}.supabase.co:5432/postgres?sslmode=require`;

function target(overrides: Record<string, unknown> = {}) {
  return {
    projectRef: PROJECT,
    databaseUrl: directUrl,
    organisationId: ORG,
    expectedReleaseSha: SHA,
    actualReleaseSha: SHA,
    ...overrides,
  } as Parameters<typeof validatePreflightTarget>[0];
}

const tableNames = [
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
];

const indexNames = [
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
];

const constraintNames = [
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
];

function readyReport() {
  return {
    migrationVersions: [
      '20261118065732', '20261119070000', '20261119071000', '20261129033000',
      '20261129100000', '20261129103000', '20261130131407',
    ],
    organisation: { legacyWorkspaceMatch: true, active: true },
    schema: {
      tables: tableNames.map(name => ({
        name, exists: true, rlsEnabled: true,
        anonAccess: false, authenticatedAccess: false,
        anonColumnAccess: false, authenticatedColumnAccess: false,
        serviceRoleSelect: true,
      })),
      missingIndexes: [] as string[],
      missingConstraints: [] as string[],
      missingFunctions: [] as string[],
      missingTriggers: [] as string[],
      invalidFunctionGrants: [] as string[],
    },
    legacy: {
      updatesNotOrganisationScoped: 0,
      sourceRunsNotGlobalScope: 0,
      updatesMissingSourceId: 0,
      updatesMissingTitle: 0,
      updatesMissingUrl: 0,
      updatesMissingState: 0,
      importedTenderInvalidId: 0,
      importedTenderMissing: 0,
      importedTenderScopeMismatch: 0,
      importedTenderInvalidShape: 0,
      sourceRunOnlySourceCount: 0,
    },
  };
}

test('accepts only the exact production project direct database endpoint', () => {
  const connection = validatePreflightTarget(target());
  assert.equal(connection.host, `db.${PROJECT}.supabase.co`);
  assert.equal(connection.username, 'postgres');
  assert.equal(connection.database, 'postgres');
});

test('accepts the exact project identity on the Supabase session pooler', () => {
  const connection = validatePreflightTarget(target({
    databaseUrl: `postgres://postgres.${PROJECT}:secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`,
  }));
  assert.equal(connection.port, '5432');
  assert.equal(connection.username, `postgres.${PROJECT}`);
});

test('rejects unknown project refs, lookalike hosts, transaction poolers and non-SSL URLs', () => {
  assert.throws(() => validatePreflightTarget(target({ projectRef: 'another-project-ref' })), /unknown Supabase project/);
  assert.throws(() => validatePreflightTarget(target({
    databaseUrl: `postgres://postgres:secret@db.${PROJECT}.supabase.co.attacker.invalid:5432/postgres?sslmode=require`,
  })), /host or user/);
  assert.throws(() => validatePreflightTarget(target({
    databaseUrl: `postgres://postgres.${PROJECT}:secret@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require`,
  })), /host or user/);
  assert.throws(() => validatePreflightTarget(target({
    databaseUrl: `postgres://postgres:secret@db.${PROJECT}.supabase.co:5432/postgres`,
  })), /sslmode=require/);
});

test('rejects invalid organisation IDs and release SHA mismatches', () => {
  assert.throws(() => validatePreflightTarget(target({ organisationId: 'not-a-uuid' })), /organisation UUID/);
  assert.throws(() => validatePreflightTarget(target({ actualReleaseSha: 'b'.repeat(40) })), /release SHA mismatch/);
  assert.throws(() => validatePreflightTarget(target({ expectedReleaseSha: 'not-a-sha' })), /release SHA mismatch/);
});

test('preflight SQL is read-only and returns aggregates rather than legacy payload rows', () => {
  const sql = buildProductionPreflightSql(ORG);
  assert.match(sql, /^BEGIN TRANSACTION READ ONLY;/);
  assert.match(sql, /supabase_migrations\.schema_migrations/);
  assert.match(sql, /legacy-bidwatch-workspace/);
  assert.match(sql, /sourceRunOnlySourceCount/);
  assert.match(sql, /missingFunctions/);
  assert.match(sql, /missingTriggers/);
  assert.match(sql, /invalidFunctionGrants/);
  assert.match(sql, /has_function_privilege\('service_role'/);
  assert.match(sql, /has_function_privilege\('anon'/);
  assert.match(sql, /has_function_privilege\('authenticated'/);
  assert.match(sql, /'TRUNCATE'/);
  assert.match(sql, /'REFERENCES'/);
  assert.match(sql, /'TRIGGER'/);
  assert.match(sql, /pi\.indisvalid/);
  assert.match(sql, /pi\.indisready/);
  assert.match(sql, /pc\.convalidated/);
  assert.match(sql, /organisation_opportunity_events_append_only/);
  assert.match(sql, /public\.create_bidwatch_organisation\(uuid,text,text,text,text,text\)/);
  assert.match(sql, /public\.accept_bidwatch_invitation\(uuid,uuid\)/);
  assert.match(sql, /public\.claim_procurement_source_jobs\(text,integer,integer\)/);
  assert.match(sql, /procurement_source_jobs_pending_idx/);
  assert.match(sql, /procurement_source_jobs_lease_check/);
  assert.match(sql, /organisation_subscriptions_status_check/);
  assert.match(sql, /organisation_subscriptions_organisation_id_key/);
  for (const tableName of tableNames) assert.ok(sql.includes(tableName), `missing table check: ${tableName}`);
  for (const indexName of indexNames) assert.ok(sql.includes(indexName), `missing index check: ${indexName}`);
  for (const constraintName of constraintNames) assert.ok(sql.includes(constraintName), `missing constraint check: ${constraintName}`);
  for (const triggerName of ['organisation_opportunity_events_append_only']) assert.ok(sql.includes(triggerName), `missing trigger check: ${triggerName}`);
  for (const signature of [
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
  ]) assert.ok(sql.includes(signature), `missing function signature check: ${signature}`);
  for (const constraintName of constraintNames) assert.ok(sql.includes(constraintName), `missing constraint check: ${constraintName}`);
  assert.match(sql, /importedTenderScopeMismatch/);
  assert.match(sql, /has_any_column_privilege\('anon', c\.oid, 'SELECT'\)/);
  assert.match(sql, /has_any_column_privilege\('authenticated', c\.oid, 'UPDATE'\)/);
  assert.match(sql, /has_table_privilege\('anon', c\.oid, 'DELETE'\)/);
  assert.match(sql, /has_table_privilege\('authenticated', c\.oid, 'DELETE'\)/);
  assert.doesNotMatch(sql, /SELECT\s+\*/i);
  assert.doesNotMatch(sql, /^\s*(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE|GRANT|REVOKE|COPY)\b/im);
  assert.match(sql, /COMMIT;$/);
  assert.throws(() => buildProductionPreflightSql('invalid'), /organisation UUID/);
});

test('assessment fails closed until restoration and separate approvals exist', () => {
  const result = assessPreflight(readyReport());
  assert.equal(result.schemaReady, true);
  assert.equal(result.dataChecksClear, true);
  assert.equal(result.dataReady, false);
  assert.ok(result.blockers.includes('full_legacy_dry_run_required_before_backfill'));
  assert.equal(result.restoreRehearsalVerified, false);
  assert.equal(result.productionReady, false);
  assert.ok(result.blockers.includes('restore_rehearsal_not_verified'));
  assert.ok(result.blockers.includes('separate_schema_migration_approval_required'));
  assert.ok(result.blockers.includes('separate_backfill_approval_required'));
});

test('assessment blocks every pending migration and required RPC when absent', () => {
  const report = readyReport();
  report.migrationVersions = report.migrationVersions.filter(version => version !== '20261129103000');
  report.schema.missingFunctions = ['public.accept_bidwatch_invitation(uuid,uuid)'];
  const result = assessPreflight(report);
  assert.equal(result.schemaReady, false);
  assert.ok(result.blockers.includes('migration_not_applied:20261129103000'));
  assert.ok(result.blockers.includes('function_missing:public.accept_bidwatch_invitation(uuid,uuid)'));
});

test('assessment blocks missing schema objects, public grants and unsafe legacy references', () => {
  const report = readyReport();
  report.schema.tables[0].exists = false;
  report.schema.tables[1].anonAccess = true;
  report.schema.tables[2].authenticatedColumnAccess = true;
  report.schema.missingIndexes = ['required_index'];
  report.schema.missingConstraints = ['required_constraint'];
  report.schema.missingFunctions = ['public.create_bidwatch_organisation(uuid,text,text,text,text,text)'];
  report.schema.missingTriggers = ['organisation_opportunity_events_append_only'];
  report.schema.invalidFunctionGrants = ['public.accept_bidwatch_invitation(uuid,uuid)'];
  report.legacy.importedTenderScopeMismatch = 1;
  report.legacy.sourceRunOnlySourceCount = 1;
  const result = assessPreflight(report);
  assert.equal(result.schemaReady, false);
  assert.equal(result.dataChecksClear, false);
  assert.equal(result.dataReady, false);
  assert.ok(result.blockers.includes('table_missing:procurement_sources'));
  assert.ok(result.blockers.includes('unexpected_anon_or_authenticated_grant:procurement_source_runs'));
  assert.ok(result.blockers.includes('unexpected_anon_or_authenticated_grant:procurement_source_observations'));
  assert.ok(result.blockers.includes('index_missing:required_index'));
  assert.ok(result.blockers.includes('constraint_missing:required_constraint'));
  assert.ok(result.blockers.includes('function_missing:public.create_bidwatch_organisation(uuid,text,text,text,text,text)'));
  assert.ok(result.blockers.includes('trigger_missing:organisation_opportunity_events_append_only'));
  assert.ok(result.blockers.includes('function_grants_invalid:public.accept_bidwatch_invitation(uuid,uuid)'));
  assert.ok(result.blockers.includes('imported_tender_scope_mismatch'));
  assert.ok(result.blockers.includes('source_run_only_sources_require_validation'));
});

test('accepts a clean checkout and rejects tracked or untracked working-tree changes', () => {
  assert.doesNotThrow(() => assertCleanWorkingTree(''));
  assert.throws(
    () => assertCleanWorkingTree(' M scripts/phase-2-production-preflight.ts\n'),
    /dirty Git working tree/,
  );
  assert.throws(
    () => assertCleanWorkingTree('?? scratch-local-file.txt\n'),
    /dirty Git working tree/,
  );
});

test('assessment fails closed when the supplied tenant is not the active legacy workspace', () => {
  const report = readyReport();
  report.organisation.active = false;
  const result = assessPreflight(report);
  assert.equal(result.dataChecksClear, false);
  assert.equal(result.dataReady, false);
  assert.ok(result.blockers.includes('legacy_organisation_missing_or_inactive'));
});
