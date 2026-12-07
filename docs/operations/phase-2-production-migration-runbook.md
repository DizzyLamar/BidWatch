# Phase 2 production migration runbook

**Status:** Prepared from a read-only production preflight. Not an execution authorization.  
**Scope:** Additive Phase 2 schema deployment, followed by a separately approved and controlled legacy backfill.  
**Production changes made while preparing this document:** None.

## 1. Release gate

Do not apply these migrations or run the backfill in production until every gate below is satisfied:

- [ ] A restoration rehearsal has been completed against an isolated recovery target using the recovery mechanism already available to the project. Record the recovery point, restore duration, and verification result. A configured backup or provider status alone is not a successful rehearsal.
- [ ] The restored environment passes application startup, schema checks, and the relevant tenant-isolation tests.
- [ ] The exact production migration files and checksums have been reviewed against the release commit.
- [ ] The data anomalies in §4 have documented dispositions. The invalid imported-tender reference must remain quarantined unless its correct tenant-owned tender is independently established.
- [ ] A maintenance window, operator, observer, and stop authority are named.
- [ ] The owner explicitly approves the schema migration and, separately, the backfill. Approval for one is not approval for the other.

**Current disposition:** BLOCKED. The restoration rehearsal has not been verified. No production migration, backfill, export, or deployment is authorized by this runbook.

### CI deployment guard

The Render deployment workflow now runs the production preflight immediately before invoking the Render deploy hook. It is a read-only inspection; it does not apply migrations or run a backfill. The check is bound to the exact commit being deployed and fails closed unless the report SHA matches `github.sha` and `assessment.schemaReady` is true.

The workflow expects these GitHub Actions secrets to be configured by an authorized repository administrator:

- `PHASE2_PREFLIGHT_DATABASE_URL` — the production PostgreSQL connection URL, restricted to the approved Supabase project and requiring SSL.
- `PHASE2_PREFLIGHT_ORGANISATION_ID` — the UUID of the verified legacy workspace organisation.

The project reference is fixed in the workflow allowlist. Secret values must never be placed in workflow files, logs, issue comments or this runbook. Missing secrets, an invalid connection, a release-SHA mismatch, or a schema readiness failure must stop the deployment before the Render hook is called.

#### Configure the two preflight secrets

An authorized repository administrator should configure these in GitHub:

1. Open the `DizzyLamar/BidWatch` repository.
2. Go to **Settings → Secrets and variables → Actions**.
3. Under **Repository secrets**, choose **New repository secret**.
4. Add the exact names above. GitHub will not display the saved values afterward.

For `PHASE2_PREFLIGHT_DATABASE_URL`, use the production Supabase PostgreSQL connection URI for project `morqfszgazeotndgbvfl`. The script accepts either:
- The project's direct database endpoint on port `5432`, username `postgres`; or
- Its **session-mode** pooler endpoint on port `5432`, username `postgres.morqfszgazeotndgbvfl`.

The URI must target database `postgres` and include `?sslmode=require`. Shape examples (placeholders only):

```text
postgresql://postgres:<URL-encoded-password>@db.morqfszgazeotndgbvfl.supabase.co:5432/postgres?sslmode=require
postgresql://postgres.morqfszgazeotndgbvfl:<URL-encoded-password>@aws-<region>.pooler.supabase.com:5432/postgres?sslmode=require
```

Use the connection details shown by the Supabase project's **Connect** panel. URL-encode special characters in the password. Do not use the transaction-mode pooler endpoint or paste the URI into chat.

For `PHASE2_PREFLIGHT_ORGANISATION_ID`, enter the UUID of the existing organisation whose slug is `legacy-bidwatch-workspace`. An administrator can identify the row in the Supabase Table Editor under `public.organisations`; copy only its `id` value into the GitHub secret. Do not substitute an organisation name, slug, or a newly created test organisation.

The workflow also expects the existing `RENDER_DEPLOY_HOOK_URL` secret for the eventual deploy step. Do not change or test that hook as part of secret setup.

**How to run a preflight without deploying:** after the authorized administrator has configured the secrets and the owner has explicitly authorized a read-only production inspection, open the repository's **Actions → BidWatch CI → Run workflow**, select branch `main`, and run it. This manual run executes the repository checks and isolated local Supabase tests, then runs the production schema preflight. The Render deploy job is restricted to an approved `push` event and is skipped for `workflow_dispatch`; the manual preflight cannot invoke the Render hook.

**Expected behaviour:**
- Adding these secrets alone does not run anything.
- Pull-request CI runs tests and skips the production preflight and Render deployment.
- The manual `workflow_dispatch` path on `main` runs the read-only production preflight and never deploys.
- A successful schema-preflight job means only that the schema checks passed for the exact checked-out SHA. Review the JSON report's `assessment.blockers` separately: data readiness and restore rehearsal remain false, and separate migration/backfill/deployment approvals remain required.
- On a future, separately approved `APPROVED DEPLOY:` push to `main`, the same preflight runs before Render. Render is called only if it succeeds and reports `assessment.schemaReady: true`.
- A missing/invalid secret, connection error, SHA mismatch or schema blocker fails before the Render hook.

Neither adding secrets nor running the manual read-only preflight authorizes a migration, backfill or deployment.

This gate only establishes schema readiness. It does not prove data readiness, restore readiness, backfill completion, or authorization to deploy. The separate approvals and operational gates above remain mandatory.

## 2. Read-only production baseline

The preflight found the following aggregate state. These figures are a baseline to compare against immediately before execution; re-count before acting because production may have changed since the assessment.

| Area | Observed baseline |
|---|---:|
| `app_records` | 124 |
| `organisations` | 1 |
| `organisation_members` | 1 |
| `organisation_roles` | 1 |
| `platform_admins` | 0 |
| `auth.users` | 1 |
| `storage.buckets` | 1 |
| `storage.objects` | 0 |
| Legacy `opportunity_updates` | 53 |
| Legacy `opportunity_source_runs` | 34 |
| Legacy `opportunity_changes` | 0 |
| Legacy `tenders` | 1 |

All 53 updates were associated with the sole existing organisation. No update lacked an organisation ID, source ID, title, URL, or state. There were four distinct update source IDs and five distinct source-run source IDs. Each update source had at least one source run. One source-run source had no matching update source; this is a review item, not grounds for deletion.

Two updates were marked imported. Both had an imported-tender reference; one reference resolved to a valid tenant-owned tender and one did not. Do not include raw record values or payloads in release evidence.

At preflight, the four Phase 2 migrations were not recorded as applied and the Phase 2 tables were absent. The current baseline therefore does not represent a partially deployed Phase 2 schema.

## 3. Exact migration order

Apply only the following repository migrations, in timestamp order, after the release gate is cleared:

1. `20261118065732_phase2_shared_procurement_intelligence.sql` — creates the shared procurement source/run/observation model, canonical opportunities and tenant-owned opportunity pursuits; enables RLS and restricts browser roles.
2. `20261119070000_phase2b_source_observation_seed_method.sql` — permits the explicit `source_observation_seed` match method used by the legacy seed path.
3. `20261119071000_phase2b_backfill_checkpoints.sql` — creates the durable run and per-record checkpoint ledger.
4. `20261129033000_phase2c_tenant_opportunity_lifecycle.sql` — adds the tenant-scoped lifecycle event table, composite parent relationship, and append-only enforcement.
5. `20261129100000_self_service_organisation_provisioning.sql` — adds organisation profile fields, the organisation subscription foundation, and the service-role-only `create_bidwatch_organisation` RPC.
6. `20261129103000_secure_invitation_acceptance.sql` — adds the service-role-only `accept_bidwatch_invitation` RPC for verified, single-use invitation acceptance.
7. `20261130131407_maneps_resumable_detail_queue.sql` — adds the MANEPS detail-job and scan-lease tables plus enqueue, claim, complete, fail, acquire-lease and release-lease RPCs.

Do not reorder, squash, edit, or selectively omit these seven migrations during production execution. The preflight must report all seven versions as applied and all required tables, indexes, constraints and RPCs present before schema readiness can pass. Confirm the migration history after each file before proceeding to the next. Each migration is transaction-wrapped; a failed migration must be investigated before retrying. Do not manually mark a migration as applied.

### Schema verification after each migration

- After step 1, confirm the eight Phase 2A tables exist: `procurement_sources`, `procurement_source_runs`, `procurement_source_observations`, `procurement_observation_versions`, `canonical_opportunities`, `canonical_opportunity_sources`, `canonical_opportunity_events`, and `organisation_opportunities`.
- After step 2, confirm the source-link method constraint includes `source_observation_seed`.
- After step 3, confirm `legacy_opportunity_backfill_runs` and `legacy_opportunity_backfill_records` exist, with RLS enabled and no browser-role grants.
- After step 4, confirm `organisation_opportunity_events` exists, its parent FK includes both organisation and opportunity IDs, and its update/delete rejection trigger is present.
- After step 5, confirm `organisation_subscriptions` exists with RLS enabled and browser roles revoked, and `create_bidwatch_organisation(uuid, text, text, text, text, text)` exists with execute granted only to `service_role`.
- After step 6, confirm `accept_bidwatch_invitation(uuid, uuid)` exists with execute granted only to `service_role`.
- After step 7, confirm `procurement_source_jobs` and `procurement_source_scan_leases` exist with RLS enabled and browser roles revoked; verify all six queue/lease RPCs exist and are executable only by `service_role`.

For all Phase 2 tables, verify RLS is enabled. Verify `anon` and `authenticated` have no table privileges. Verify service-role access is limited to the grants defined in the migrations; in particular, observation versions and lifecycle events are append-only for the application service.

## 4. Backfill anomaly handling

### 4.1 Imported update with an invalid tender reference

One of the two imported legacy updates has a tender reference that did not resolve to a valid tenant-owned tender during preflight.

- Do not fabricate a replacement tender ID, attach it to another organisation's tender, or mark the update converted.
- The current backfill validator is designed to quarantine imported updates when the referenced tender is missing, malformed, structurally invalid, or outside the expected organisation.
- Preserve the legacy row unchanged. Record only the checkpoint status and sanitized finding code in the ledger.
- If the owner later supplies evidence of the correct tender, revalidate the tender ID, scope, organisation ownership, and required title before any controlled retry.
- Treat this as an expected quarantine unless resolved before the approved backfill. It prevents a fully clean reconciliation; it is not a reason to weaken validation.

### 4.2 Source-run-only source

One source key appears in source-run history but not in the update source set.

- Confirm whether it represents a legitimate historical source, a retired source, or malformed legacy metadata using a read-only review.
- Do not delete its source-run history or silently map it to another source.
- If the run metadata passes the backfill validator, preserve it under its own source registry entry, even if it has no matching update.
- If it fails validation, let the per-record ledger quarantine it with a sanitized finding.

### 4.3 Other history

The preflight found zero legacy change rows. Re-count immediately before the backfill. If changes have appeared, require parent-update resolution and complete history-chain validation; do not migrate isolated history fragments.

## 5. Backfill execution controls

The current `scripts/phase-2b-backfill.ts` explicitly parses and validates a local Supabase URL and is designed for local integration testing. Its CI success on an empty disposable database is not production evidence. **Do not point this script at the production project or bypass its local-host guard.** A production-capable runner and its controls would need a separate reviewed implementation/change before production backfill.

When a production runner is approved, it must:

- Operate only on the single verified legacy organisation and the three in-scope collections: updates, source runs, and changes.
- Read imported tender rows only when referenced by selected imported updates; never scan or export the entire tender collection.
- Keep legacy `app_records` unchanged. No source rows are updated or deleted.
- Use deterministic target identifiers and durable per-record checkpoints for safe resume.
- Record only IDs, statuses, target IDs, and sanitized finding codes/messages in the ledger. Never persist or print raw legacy payloads, secrets, cookies, or access tokens.
- Quarantine invalid rows rather than forcing a conversion or dropping them.
- Be idempotent on rerun and refuse to overwrite tenant workflow changes made after a previous attempt.
- Write a restricted, sanitized aggregate report. Do not create a production data dump or export.

Run a dry-run against a production-like restored environment first. Review the aggregate report and the quarantine reasons before authorizing any production write. Backfill approval must specify the exact organisation, collections, release SHA, and accepted quarantine policy.

## 6. Reconciliation acceptance criteria

The preflight baseline suggests the following initial accounting targets, subject to a fresh pre-run count:

| Collection | Baseline rows | Required accounting |
|---|---:|---|
| `opportunity_updates` | 53 | Every row has exactly one terminal ledger outcome: migrated or quarantined |
| `opportunity_source_runs` | 34 | Every row has exactly one terminal ledger outcome: migrated or quarantined |
| `opportunity_changes` | 0 | Exactly zero accounted rows if the fresh count remains zero |

For each collection, ledger-accounted rows must equal the fresh legacy count. Also require:

- Zero unaccounted legacy rows.
- Zero migrated ledger entries with missing target references.
- No duplicate observations or pursuits for a legacy source record.
- All target organisation IDs equal the intended organisation.
- All converted pursuits reference a valid tender owned by that same organisation.
- All quarantines have a stable, sanitized finding code and an explicit disposition.
- The legacy `app_records` row counts and timestamps remain unchanged; the backfill must not update or delete them.
- Rerunning the same batch creates no duplicate targets and does not revert operator changes.

A quarantine means the records are accounted for, not that the migration is clean. The report must distinguish complete accounting from clean reconciliation. The known invalid imported-tender reference means a zero-quarantine result is not the expected outcome unless the reference is legitimately resolved before execution.

## 7. Tenant-isolation and application verification

Run the full existing local Supabase integration suite against a non-production stack before the release. It must cover:

- A tenant cannot read or mutate another tenant's organisation opportunity.
- Lifecycle event parentage is enforced by the composite `(organisation_id, organisation_opportunity_id)` foreign key.
- Lifecycle events reject update and delete.
- Browser roles cannot access backend-only Phase 2 tables.
- Service-role operations are tenant-scoped in application code.
- Legacy rows remain unchanged after backfill.
- Invalid imported tender references are quarantined.
- Backfill reruns are idempotent and preserve newer tenant workflow state.

After a separately approved production backfill, repeat only read-only production checks: schema/migration history, RLS and grants, aggregate row counts, ledger accounting, target-reference integrity, and organisation ownership. Do not create synthetic production tenants or test records. Do not switch application reads/writes to Phase 2 as part of this migration; that is a separate release with its own approval.

## 8. Stop, rollback, and recovery

Stop immediately if migration history differs from the expected baseline, a migration fails, any Phase 2 table already exists unexpectedly, RLS/grants differ from the migration definitions, the organisation scope is ambiguous, the backfill reports unresolved selection IDs, or a migrated ledger target is missing.

- **Before a migration commits:** allow the transaction to roll back; inspect the error and database state before retrying.
- **After a migration commits:** do not improvise destructive down-migrations or drop Phase 2 tables. Stop application changes and use the verified restoration procedure if recovery is required. Otherwise prepare a reviewed forward-fix.
- **During backfill:** stop on unexpected quarantine growth, missing targets, cross-tenant references, or legacy-row changes. Preserve the checkpoint ledger for diagnosis; do not delete partial target rows ad hoc.
- **Recovery:** use the restoration method proven in §1. Restore into an isolated target first, validate schema and tenant isolation, then obtain explicit approval before any production restore.

No rollback or recovery claim is valid until the restoration rehearsal has actually succeeded and its evidence is recorded.

## 9. Execution record (complete only during an approved change)

- Release commit SHA:
- Migration operator / observer:
- Approval reference and timestamp:
- Restoration rehearsal evidence reference:
- Maintenance window:
- Pre-run aggregate counts:
- Migration start/end and per-file result:
- Backfill run ID:
- Per-collection migrated/quarantined/accounted counts:
- Sanitized quarantine dispositions:
- Post-run schema/RLS/grant checks:
- Tenant-isolation verification result:
- Legacy immutability check:
- Final decision: STOP / ACCEPT / ROLLBACK
