# BidWatch — Production Readiness Assessment

| Field | Value |
|---|---|
| Assessment date | 2026-12-06 |
| Repository | `DizzyLamar/BidWatch` |
| Review baseline | `main` / `f4381df` |
| Remediation branch | `fix/phase2-preflight-schema-coverage` (see PR #36 for current head) |
| Method | Read-only static review, local build/test execution |
| Overall verdict | **BLOCKED — not production-ready** |
| Production changes performed | **None** |

> This document is an assessment, not an authorization. It does not approve any migration, backfill, export, deployment, workflow trigger, secret change, or schedule change. Production remains blocked on the restoration rehearsal and on separate explicit approvals.

---

## 1. Scope

In scope:

- The seven Supabase migrations present locally but not recorded as applied in production.
- Application code paths that depend on the schema those migrations create.
- Tenant-isolation model (RLS + application scoping).
- MANePS resumable detail queue correctness and fallback behaviour.
- CI/CD and scheduled-automation behaviour.
- Operational runbook and release-preflight accuracy.
- Local build, typecheck, and test health.

Out of scope / not performed:

- Any connection to production Supabase or Render.
- Any `supabase db push`, `migration up|repair|down`, schema change, backfill, export, repair, or manual workflow trigger.
- Any secret, environment, auth, schedule, or GitHub environment-rule change.
- Any commit, push, or merge.

---

## 2. Evidence standard

This report separates four evidence classes:

| Class | Meaning |
|---|---|
| **Verified** | Directly observed in the repository at HEAD `f4381df`, or reproduced by a local command. |
| **Historical** | Reported from earlier production inspection. Not re-verified in this assessment. |
| **Assumption** | Inferred, not proven. |
| **Unknown** | Cannot be established without production access or an approval not granted here. |

No production credentials, database passwords, service-role keys, tokens, or cron secrets were requested, read, or printed. No production records or raw user data were accessed.

---

## 3. Executive verdict

BidWatch is **not ready for a production release of the pending schema**. The application code at `main` already calls database objects that do not exist in production until the seven pending migrations are applied. The release tooling does not prove that those objects exist:

1. The production preflight checks only 4 of the 7 pending migrations and omits three tables created by the others, so it can report `schemaReady: true` while the organisation-provisioning, invitation-acceptance, and MANePS queue objects are absent.
2. The deployment workflow gates on tests and a commit-message prefix, not on schema readiness. Nothing in `.github/workflows/` applies or verifies migrations.
3. The runbook omits three of the seven migrations and remains marked BLOCKED.
4. Two user-facing RPC-backed flows (organisation creation and invitation acceptance) have no automated test coverage.

Separately, the design-level safeguards that do exist are sound: tenant scoping is enforced in the repository layer, the new tables have RLS with browser roles revoked, the queue RPCs are `security definer` with service-role-only grants, and the queue has a safe legacy fallback.

---

## 4. Readiness by domain

| Domain | Status | Basis |
|---|---|---|
| Schema parity with application code | **FAIL** | 7 pending migrations; preflight checks 4 |
| Preflight accuracy | **IMPLEMENTED — CI PENDING** | Remediation branch checks all seven migrations, all new tables and nine required RPC names |
| Tenant isolation (design) | **PASS (local)** | RLS + scoped repository; local integration tests pass |
| Tenant isolation (production) | **UNVERIFIED** | No production access in this assessment |
| MANePS queue correctness | **PASS (code/local)** | Lease/claim/complete/fail RPCs; local queue tests pass |
| MANePS queue production behaviour | **UNVERIFIED** | Depends on pending migration 20261130131407 |
| CI test gate | **PASS** | `ci.yml` runs typecheck, build, tests, local Supabase integration |
| Deployment gate | **PARTIAL** | Tests + commit prefix; no migration verification |
| Migration automation | **ABSENT (by design)** | No workflow applies migrations |
| Backfill safety guards | **PASS (code/local)** | Explicit env opt-in + local-host enforcement |
| Operational runbook accuracy | **UPDATED IN BRANCH — REVIEW PENDING** | Runbook now lists all seven migrations and verification steps |
| Test coverage (org/invite flows) | **PARTIAL** | Invitation success path is covered through HTTP; organisation creation and negative invitation cases remain untested |
| Restore rehearsal | **UNVERIFIED / BLOCKED** | Not verified; outside this task |
| Production data readiness | **BLOCKED** | `dataReady:false` is hard-coded in preflight |

---

## 5. Verified facts

### 5.1 Pending migrations

Seven migrations exist locally and are not part of the production-applied set recorded historically:

| Version | File | Primary purpose |
|---|---|---|
| `20261118065732` | `supabase/migrations/20261118065732_phase2_shared_procurement_intelligence.sql` | 8 Phase 2A tables, indexes, RLS, grants |
| `20261119070000` | `..._phase2b_source_observation_seed_method.sql` | Widens `canonical_opportunity_sources_method_check` |
| `20261119071000` | `..._phase2b_backfill_checkpoints.sql` | Backfill run/record ledger |
| `20261129033000` | `..._phase2c_tenant_opportunity_lifecycle.sql` | Lifecycle events, append-only trigger, `manage_organisation_opportunity` |
| `20261129100000` | `..._self_service_organisation_provisioning.sql` | `organisation_subscriptions`, `create_bidwatch_organisation` |
| `20261129103000` | `..._secure_invitation_acceptance.sql` | `accept_bidwatch_invitation` |
| `20261130131407` | `..._maneps_resumable_detail_queue.sql` | Queue tables, lease/claim/complete/fail RPCs |

Historical production-applied versions (not re-verified here): `20260918124946`, `20260923071821`, `20261118061050`, `20261118061104`, `20261118061107`, `20261118061109`, `20261118061112`, `20261118061115`.

### 5.2 The preflight blind spot and remediation

The original `main` implementation required only four migrations and omitted `procurement_source_jobs`, `procurement_source_scan_leases`, and `organisation_subscriptions`. It also did not assert required RPC existence.

The remediation branch `fix/phase2-preflight-schema-coverage` now:

- Requires all seven pending migration versions.
- Requires all three previously omitted tables.
- Checks nine exact public RPC signatures with `to_regprocedure` and fails `schemaReady` if any are absent.
- Checks all 17 indexes and all 68 explicitly named constraints plus four generated primary/unique key constraints across the seven migrations.
- Includes `schema.missingFunctions` in the report.
- Adds regression assertions for all required tables, indexes, constraints and nine exact RPC signatures, plus missing-migration and missing-RPC failure cases.

**Status:** implementation present in PR #36; latest CI pending. Static migration-to-preflight comparison found no uncovered explicit tables, indexes or constraints. No production preflight has been run.

Impact: a release gate could pass while `POST /api/organisations`, `POST /api/invitations/:id/accept`, and the resumable MANePS queue are non-functional. The queue at least degrades gracefully (see 5.5); the organisation and invitation endpoints would return HTTP 500.

### 5.3 Application code already depends on pending objects

`backend/index.ts`:

- `POST /api/invitations/:id/accept` calls `supabaseAdmin.rpc('accept_bidwatch_invitation', …)` at L593.
- `POST /api/organisations` calls `supabaseAdmin.rpc('create_bidwatch_organisation', …)` at L622.

`backend/maneps-job-queue.ts` calls `enqueue_procurement_source_jobs` (L104/L115), `claim_procurement_source_jobs` (L130), `complete_procurement_source_job` (L164), and `fail_procurement_source_job` (L177).

`backend/tenant-opportunity-lifecycle.ts` and the opportunity lifecycle routes depend on `manage_organisation_opportunity` and `organisation_opportunity_events` from migration `20261129033000`.

### 5.4 Tenant isolation

- `backend/scoped-records.ts` defines `GLOBAL_COLLECTIONS` (L7) and `ORGANISATION_COLLECTIONS` (L8–12). Every record operation requires a resolved scope (`applyDatabaseScope`, L33–43) and applies `scope_type`/`organisation_id` filters.
- Phase 2A tables are accessed through the Supabase admin client and dedicated repositories (`backend/procurement-repository.ts`, `backend/tenant-opportunity-lifecycle.ts`), not through the generic scoped-record repository. This is a deliberate service-role boundary.
- Each new table in the pending migrations has `enable row level security` and explicit `revoke … from public, anon, authenticated`, with grants limited to `service_role`.
- `organisation_opportunity_events` is append-only via a `before update or delete` trigger (`reject_organisation_opportunity_event_mutation`, migration L44–58).
- Local integration tests cover tenant isolation and lifecycle behaviour (`npm run test:integration`; results reported historically as passing).

Residual unknown: production RLS and grant state cannot be asserted without read-only production inspection.

### 5.5 MANePS queue and fallback

- `backend/opportunity-discovery.ts` `scanManeps` (L712–791) attempts the queue path; on failure it falls back to `scanManepsLegacyIncomplete` (L669–710), which sets `snapshotComplete: false` (L708, L787).
- `canMarkSourceRecordsMissing` (L856–860) returns true only when `status === 'ok' && snapshotComplete !== false`. A failed or incomplete queue run therefore cannot mark existing records `not-seen`.
- `claim_procurement_source_jobs` (migration L203–259) validates limit/lease, marks over-attempt expired jobs `dead`, then claims pending or expired-processing jobs with `for update … skip locked`, incrementing `attempts` and issuing a fresh `lease_token`.
- `complete_procurement_source_job` and `fail_procurement_source_job` require the job to be `processing` with a matching `lease_token`. Failure backoff is capped and jobs become `dead` at `max_attempts`.
- Queue tests pass locally (`tests/maneps-job-queue.test.ts`, `tests/maneps-job-queue.integration.test.ts`).

### 5.6 CI/CD and automation

- `.github/workflows/ci.yml` runs typecheck, production build, `npm test`, and a local-Supabase tenant-integration job (L46–106).
- Deployment remains restricted to a push to `main` whose commit message starts with `APPROVED DEPLOY: `; the remediation branch adds an exact-commit read-only production schema preflight before the Render hook. It fails closed if required secrets are missing, the report SHA differs from `github.sha`, or `schemaReady` is false. This workflow change is pending CI and review; no Render hook was called.
- `render.yaml` sets `autoDeployTrigger: off`.
- Scheduled workflows: `maneps-detail-worker.yml` (`*/5`), `opportunity-scan.yml` (`*/30`), `reminders.yml` (`0 5 * * *` UTC = 07:00 Africa/Blantyre). These match `cron.json`.
- No workflow applies Supabase migrations. `supabase/migrations` is only exercised by local `supabase start` in CI.
- `scripts/phase-2-production-preflight.ts` is manual and requires `PHASE2_PREFLIGHT_CONFIRM=READ_ONLY_PRODUCTION_PREFLIGHT` plus explicit project/DATABASE_URL inputs (L339–350).

### 5.7 Build and test health (local)

Verified in this assessment:

- `npm run typecheck` — passes.
- `npm test` — 122/122 pass, followed by `scripts/verify-repo.mjs` pass.
- `npm run build` — succeeds (only chunk-size / dynamic-import warnings).

These prove the repository is internally consistent; they do **not** prove production schema parity.

### 5.8 Backfill guards

- `scripts/phase-2b-backfill.ts` requires `PHASE2B_BACKFILL=1` and `PHASE2B_BACKFILL_CONFIRM=REVIEWED_LOCAL_DRY_RUN`, and rejects non-local database hosts.
- `scripts/phase-2b-dry-run.ts` enforces localhost-only operation.

These guard against accidental production execution.

---

## 5.9 Remediation branch verification update (2026-12-06)

The remediation branch has since been updated beyond the original baseline assessment:

- Static comparison of all seven migration files against the preflight constants: 14/14 tables, 17/17 indexes, 68/68 explicitly named constraints, and nine required public RPC signatures are represented. Four generated primary/unique constraints are also checked. The lifecycle append-only trigger and its trigger function are now explicitly required by schema readiness.
- The preflight regression tests now assert the complete object inventories and fail-closed cases.
- The Render deploy job now runs a read-only preflight against the exact commit before invoking the deploy hook. Missing credentials, connection failures, SHA mismatch or `schemaReady:false` stop the job.
- The GitHub Actions workflows for the latest branch commit were observed as pending at the time of this update. No successful run is claimed.
- No production database connection, migration, backfill, Render deployment, or manual production workflow dispatch was performed as part of this remediation.
- Six unnecessary Phase 1 migration filename/version changes from the original review branch were reverted. The original migration paths and version IDs are preserved.
- Current-head GitHub Actions run `47641433589` passed all jobs, including the corrected local Supabase tenant integration suite; Render deployment was skipped as expected for a pull request.
- Phase 2C verification run `47641433439` passed both its local Supabase integration and typecheck/build/unit-test jobs.
- F4 integration coverage now includes verified/unverified organisation creation and invitation success, replay, expiry, email mismatch and suspended-organisation rejection.
- F5 now scans the full tenant opportunity inventory through cursor pagination; the integration regression test places matching and stale records beyond the first page.

## 6. Blocking and material findings

Full detail and remediation are in `findings-and-remediation.md`. Summary:

| ID | Severity | Finding |
|---|---|---|
| F1 | High | Remediated in PR #36 branch; CI pending |
| F2 | High | Exact-SHA read-only schema gate added before Render hook in PR #36; CI pending |
| F3 | Medium | Runbook updated in PR #36 branch; review pending |
| F4 | Medium | Provisioning and invitation security test matrix added in PR #36; CI pending |
| F5 | Medium | Cursor pagination and 2,001-record regression test added in PR #36; CI pending |
| F6 | Low | `organisation_subscriptions` is created but never used; no plan/billing enforcement exists |
| F7 | Low | Preflight refuses a dirty tree, so it cannot run on the staged-rename release tree |

---

## 7. Unverified items and unknowns

| Item | Status | Why |
|---|---|---|
| Production migration ledger matches the historical list | Unverified | No production read performed |
| Production RLS/grant state matches migrations | Unverified | No production read performed |
| Production data blocker counts | Historical only | Earlier inspection; not re-run |
| Restore rehearsal | Unverified / blocked | Outside this task; runbook requires it first |
| MANePS queue behaviour under real lease contention | Unverified | Local tests only |
| Billing/plan enforcement | Absent | No application code reads `organisation_subscriptions` |
| Render service health / suspended state | Unknown | Not contacted |
| GitHub environment protection rules | Unverified | Not inspected; no changes made |

---

## 8. Assumptions

1. The historical applied-migration list is accurate as of the last production inspection.
2. No out-of-band schema changes were applied to production after that inspection.
3. The six Phase 1 migration filenames in the remediation branch retain their original version IDs. Proposed Nov-17→Nov-18 renames were reverted because they could make previously applied migrations appear pending.
4. Local Supabase integration tests exercise the same migration files that would be applied to production.

If any assumption is false, the verdict remains BLOCKED; it may become more severe.

---

## 9. Recommendation

1. Keep production blocked.
2. Correct the preflight coverage (F1) and runbook (F3) before any release rehearsal.
3. Add tests for the two organisation RPC flows (F4).
4. Decide whether F5 is in scope for this release or tracked separately.
5. Complete the restoration rehearsal and obtain separate explicit approvals for: (a) schema migration, (b) backfill, (c) deployment.
6. Re-run the corrected preflight against a read-only production target only under explicit approval, then follow `release-gate-checklist.md`.

---

## Appendix A — Local commands executed

```text
git rev-parse --short HEAD            # f4381df
git branch --show-current             # main
git status --short                    # historical baseline snapshot: 6 staged rename proposals; reverted in remediation branch
npm run typecheck                     # pass
npm test                              # 122 pass + verify-repo pass
npm run build                         # pass
```

No command contacted production. No environment variable containing a secret was read.

## Appendix B — Related deliverables

- `docs/reviews/migration-dependency-matrix.md`
- `docs/reviews/findings-and-remediation.md`
- `docs/reviews/release-gate-checklist.md`
