# Findings and Remediation

| Field | Value |
|---|---|
| Assessment date | 2026-12-06 |
| Repository HEAD | `f4381df` |
| Status | F1 and F3 remediation implemented on `fix/phase2-preflight-schema-coverage`; CI verification pending |
| Production changes | None |

> This document records defects and risks found by read-only review. It does not authorize changes to production or to the repository. Any code change below still requires its own review, tests, and approval.

---

## Severity key

| Level | Meaning |
|---|---|
| High | Could cause a production release with a broken user flow, or silently approve an incomplete schema |
| Medium | Weakens release safety, test confidence, or data correctness at scale |
| Low | Maintainability or process gap with limited immediate blast radius |

---

## F1 — Preflight can approve an incomplete schema

**Severity:** High
**Status:** Remediated in branch; current-head CI pending
**Evidence class:** Verified before remediation; code change now present in branch

**Original evidence**

- `scripts/phase-2-production-preflight.ts` required only four migrations and omitted the three tables introduced by the onboarding and MANEPS queue migrations.
- The schema assessment did not check the required RPCs, so it could report readiness while the application-facing functions were absent.

**Remediation implemented**

- `REQUIRED_MIGRATIONS` now contains all seven pending versions in timestamp order.
- `REQUIRED_TABLES` now includes `organisation_subscriptions`, `procurement_source_jobs`, and `procurement_source_scan_leases`.
- `REQUIRED_FUNCTIONS` checks nine exact application-facing lifecycle, organisation, invitation, queue and lease RPC signatures plus the append-only trigger function with `to_regprocedure`.
- `REQUIRED_TRIGGERS` checks the lifecycle append-only trigger on `organisation_opportunity_events`; `schemaReady` fails closed if it or its function is missing.
- The preflight checks all 17 migration indexes are both valid and ready, all 68 explicitly named constraints are validated, and four generated key constraints exist.
- It checks all table/column privileges that could let `anon` or `authenticated` read, write, truncate, reference, or trigger on the Phase 2 tables.
- It verifies the nine application RPCs are executable by `service_role` but not by `anon` or `authenticated`; the trigger function must not be browser-executable.
- `tests/phase-2-production-preflight.test.ts` asserts the complete required object inventory, index/constraint validity, least-privilege RPC grants, and fail-closed cases.

The preflight is still a read-only inspection only. This change has not been run against production.

**Impact**

The preflight can return `schemaReady: true` while migrations `20261129100000`, `20261129103000`, and `20261130131407` are unapplied. In that state:

- `POST /api/organisations` (calls `create_bidwatch_organisation`, `backend/index.ts:622`) fails with HTTP 500.
- `POST /api/invitations/:id/accept` (calls `accept_bidwatch_invitation`, `backend/index.ts:593`) fails with HTTP 500.
- The MANePS queue path is unavailable and silently falls back to legacy scanning (`backend/opportunity-discovery.ts:777`), masking the missing migration.

A release operator could therefore believe the schema is complete when it is not.

**Verification status**

- The prior complete CI run passed the earlier preflight implementation. The current grant/validity hardening is awaiting a fresh typecheck, unit and local integration run.
- The preflight SQL is exercised by unit assertions; no production preflight has been run.
- Do not run the corrected preflight against production without separate explicit read-only approval.

**Rollout guard**

Do not run the corrected preflight against production without explicit read-only approval; it currently requires `PHASE2_PREFLIGHT_CONFIRM=READ_ONLY_PRODUCTION_PREFLIGHT` and explicit target inputs (L339–350).

---

## F2 — Deployment is not gated on schema readiness

**Severity:** High
**Status:** Implemented; current-head CI passed; production configuration/read-only preflight pending
**Evidence class:** Workflow source and GitHub Actions execution verified

**Evidence**

- `.github/workflows/ci.yml` deploy job still requires both repository verification and local tenant integration, and still requires the explicit `APPROVED DEPLOY:` commit prefix.
- Before the Render deploy hook, the job now checks out the exact release commit, installs the PostgreSQL client and Node dependencies, and runs `scripts/phase-2-production-preflight.ts`.
- The preflight is bound to the exact `github.sha`; the workflow independently compares the report SHA with `GITHUB_SHA`.
- The gate requires the production database URL and legacy organisation UUID in GitHub Actions secrets. Missing or invalid secrets fail closed.
- The gate requires `assessment.schemaReady === true`. It does not apply migrations or backfill data.
- `render.yaml` continues to disable Render auto-deploy.

**Impact addressed**

A passing local test suite is no longer sufficient to trigger Render. A deployment is blocked if the production schema is missing any required migration, table, index, constraint, RPC, RLS setting or browser-role grant check, or if the preflight cannot run.

**Remediation implemented**

- Add a read-only production preflight step before the Render deploy hook.
- Bind the preflight to the exact commit being deployed.
- Fail closed on missing secrets, connection failure, SHA mismatch or `schemaReady: false`.
- Keep production migration and backfill execution out of CI.

**Verification still required**

- Confirm the repository has the Actions secrets `PHASE2_PREFLIGHT_DATABASE_URL` and `PHASE2_PREFLIGHT_ORGANISATION_ID` configured without exposing their values.
- Confirm CI parses and runs the workflow.
- A future explicitly approved deployment must demonstrate the gate blocks on a missing/stale schema and proceeds only on a matching `schemaReady: true` result.

**Rollout guard**

The workflow change is confined to the draft PR. No production workflow was manually dispatched and no Render deploy hook was called.

---

## F3 — Runbook is stale

**Severity:** Medium
**Status:** Remediated in branch; review pending
**Evidence class:** Verified before remediation; documentation change now present in branch

**Original evidence**

- The runbook listed only the first four migrations and omitted the organisation-provisioning, invitation-acceptance and MANEPS queue migrations.

**Impact**

An operator following the runbook would apply an incomplete schema, then deploy code that needs the missing RPCs. This compounds F1 and F2.

**Remediation implemented**

- The runbook now lists all seven migrations in timestamp order and describes the purpose of each.
- It adds verification steps for the new subscription table, organisation/invitation RPCs, queue tables and queue/lease RPCs.
- The BLOCKED disposition is preserved; the documentation update does not authorize execution.

**Verification still required**

- Cross-check the runbook against `migration-dependency-matrix.md` during review.
- Confirm the seven migration names and required objects remain synchronized with the preflight constants.

---

## F4 — Incomplete tests for organisation provisioning and invitation acceptance

**Severity:** Medium
**Status:** Remediated; current-head CI passed
**Evidence class:** Verified

**Evidence**

- `package.json` `test` and `test:integration` scripts enumerate test files.
- `tests/supabase-tenant-integration.test.ts` already exercises the invitation-acceptance route's successful path using a real local Auth identity and verifies the membership becomes active.
- The remediation branch now adds a local-Supabase HTTP integration case for `POST /api/organisations`, asserting organisation profile fields, owner role, active membership, global user profile and free subscription.
- The existing invitation happy-path test now also attempts a second acceptance and expects HTTP 403, covering replay rejection.
- The branch now also covers unverified organisation creation, invitation expiry, mismatched verified email and suspended-organisation rejection.

**Impact**

The branch now covers organisation provisioning success and unverified-user rejection, plus invitation acceptance success, replay rejection, expiry, verified-email mismatch and suspended-organisation rejection.

**Verification result**

- Current-head GitHub Actions run `47641433589`: local Supabase tenant-isolation job passed, including real Auth and PostgREST integration tests.
- The unverified-identity fixture is restricted to localhost and now clears only the writable `email_confirmed_at` column.

---

## F5 — Opportunity persistence reads only the newest 2,000 records

**Severity:** Medium (scales with tenant data volume)
**Status:** Remediated in branch; CI pending
**Evidence class:** Verified in code; production volume unknown

**Evidence**

- `backend/opportunity-discovery.ts` L894:
  `const existing = await db.list<…>('opportunity_updates', { limit: 2000 });`
- `db.list` is the scoped repository query, ordered `created_at desc` then `id desc` with the requested limit (`backend/scoped-records.ts` L92–93).
- The same `existing.items` collection is used for:
  - the dedup map `byKey` (L895), and
  - missing-record reconciliation (L950–968).

**Impact**

For an organisation with more than 2,000 `opportunity_updates`:

- A notice that matches an older record outside the newest 2,000 is not found in `byKey`, so a duplicate insert can occur instead of an update.
- Older records are never considered for `not-seen` marking, so stale records can remain `active` indefinitely.

The historical baseline was far below this threshold, so the defect is latent, not currently active.

**Remediation implemented**

- Replace the single 2,000-row fetch with a cursor-paginated scan using `db.listPage`, loading every page before deduplication and missing-record reconciliation.
- Preserve the existing `canMarkSourceRecordsMissing` gating, so incomplete/failed snapshots still cannot mark records as missing.
- Add a local-Supabase integration case with 2,001 tenant records. It places both a matching and a stale record beyond the first page, then asserts the matching row is updated without a duplicate and the omitted row is marked `not-seen`.

**Verification result**

- Current-head GitHub Actions run `47641433589`: local Supabase tenant-isolation job passed, including the 2,001-record reconciliation regression test.

**Tests**

- Added integration test with 2,001 seeded updates proving no duplicate insert and correct `not-seen` marking; CI pending.

**Rollout guard**

This is an application change, not a schema change. It is independent of the migration release but should not be bundled into the production migration without review.

---

## F6 — `organisation_subscriptions` is created but unused

**Severity:** Low
**Status:** Documented — no billing enforcement in scope
**Evidence class:** Verified

**Evidence**

- `supabase/migrations/20261129100000_self_service_organisation_provisioning.sql` L13–37 creates, seeds, protects, and grants the table.
- No file under `backend/`, `src/`, `scripts/`, `tests/`, or `docs/` reads or writes `organisation_subscriptions` other than the migration itself.

**Impact**

The schema implies plan/billing state, but no application path enforces plans or reads subscription status. This is not a runtime bug, but it is misleading and could create a false expectation of billing enforcement.

**Disposition**

The runbook and provisioning migration describe this as a subscription foundation: new organisations receive an initial `free/active` record, but no billing provider, plan limits, entitlement checks or subscription enforcement are implemented. This is an explicit product limitation, not a production-readiness claim. Implement billing and enforcement as a separate product change with its own requirements and tests. Do not remove the seeded table during this migration release.

---

## F7 — Preflight requires a clean committed release tree

**Severity:** Low (process)
**Status:** Accepted control — documented
**Evidence class:** Verified

**Evidence**

- `scripts/phase-2-production-preflight.ts` L262 `assertRepositoryWorkingTreeClean()` and L346 call site.
- The original review snapshot contained six proposed Phase 1 migration renames. Those renames have been reverted in the remediation branch so existing migration version IDs remain unchanged.

**Impact**

The preflight must be run from a committed, clean tree. This is a deliberate release-integrity requirement, not a defect. The Phase 1 migration filenames and version IDs are preserved.

**Disposition**

This is intentional fail-closed behaviour: the preflight verifies the exact release SHA and refuses to inspect a dirty checkout. The runbook requires a clean, committed release checkout. CI checks out a clean commit, and existing unit coverage verifies both clean and dirty tree handling. The proposed Phase 1 filename changes were reverted; no migration version history is rewritten.

---

## Verified controls (no finding)

These were checked and are working as intended. They are recorded to prevent re-litigation and to scope future reviews.

| Control | Evidence | Assessment |
|---|---|---|
| Tenant scoping enforced per operation | `backend/scoped-records.ts` L7–12, L33–43 | Sound design; local tests pass |
| New tables use RLS + revoke browser roles | all pending migrations | Sound |
| Queue RPCs are `security definer`, service-role only | migration `20261130131407` L325–336 | Sound |
| Queue failure cannot mark records missing | `backend/opportunity-discovery.ts` L856–860 | Sound |
| Queue claims use `skip locked` + lease tokens | migration `20261130131407` L203–259 | Sound |
| Backfill cannot run accidentally in production | `scripts/phase-2b-backfill.ts` env + host guards | Sound |
| Local integration tests use local Supabase only | `.github/workflows/ci.yml` L63–106 | Sound |
| Internal cron routes require cron secret | `backend/index.ts` L551–554, `validCronSecret` L79 | Sound |
| Deploy disabled by default in Render | `render.yaml` `autoDeployTrigger: off` | Sound |
| Scheduled workflows match `cron.json` | three workflow cron expressions | Sound |

---

## Non-findings (explicitly not defects)

- **Phase 2A tables are not in `GLOBAL_COLLECTIONS`/`ORGANISATION_COLLECTIONS`.** This is deliberate: they are accessed via the admin client and dedicated repositories. It is not a tenant-scoping bypass by itself, because RLS and grants restrict browser roles and the server enforces scope.
- **The queue falls back to legacy scanning.** This is intentional resilience. It does, however, hide a missing migration from operators (see F1).
- **No down migrations.** This is a design choice consistent with restore-based rollback; it reinforces the restore-rehearsal requirement rather than indicating a bug.

---

## Remediation order

1. F1 (preflight coverage) — must precede any release rehearsal.
2. F3 (runbook) — must match F1.
3. F4 (tests) — before the organisation/invitation release.
4. F2 (deployment gate) — before any production deploy of dependent code.
5. F5 (scaling) — schedule based on tenant growth; can follow the migration release.
6. F6, F7 — documentation/process follow-ups.

Production migration, backfill, and deployment remain BLOCKED until the restoration rehearsal is verified and separate explicit approvals are recorded.
