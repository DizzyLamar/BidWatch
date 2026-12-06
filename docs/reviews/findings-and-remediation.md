# Findings and Remediation

| Field | Value |
|---|---|
| Assessment date | 2026-12-06 |
| Repository HEAD | `f4381df` |
| Status | Open — no remediation applied in this assessment |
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
**Status:** Open
**Evidence class:** Verified

**Evidence**

- `scripts/phase-2-production-preflight.ts` L4–9: `REQUIRED_MIGRATIONS` contains only `20261118065732`, `20261119070000`, `20261119071000`, `20261129033000`.
- L10–22: `REQUIRED_TABLES` omits `procurement_source_jobs`, `procurement_source_scan_leases`, and `organisation_subscriptions`.
- L281–295: `missingMigrations` / `missingTables` are computed from those arrays only.
- L312–315: `schemaReady` is the conjunction of those checks.
- No check asserts function existence or the `maneps` registry row.

**Impact**

The preflight can return `schemaReady: true` while migrations `20261129100000`, `20261129103000`, and `20261130131407` are unapplied. In that state:

- `POST /api/organisations` (calls `create_bidwatch_organisation`, `backend/index.ts:622`) fails with HTTP 500.
- `POST /api/invitations/:id/accept` (calls `accept_bidwatch_invitation`, `backend/index.ts:593`) fails with HTTP 500.
- The MANePS queue path is unavailable and silently falls back to legacy scanning (`backend/opportunity-discovery.ts:777`), masking the missing migration.

A release operator could therefore believe the schema is complete when it is not.

**Smallest correction**

1. Add the three missing versions to `REQUIRED_MIGRATIONS`.
2. Add `procurement_source_jobs`, `procurement_source_scan_leases`, and `organisation_subscriptions` to `REQUIRED_TABLES`.
3. Add a `REQUIRED_FUNCTIONS` array and assert `pg_proc` entries for:
   - `create_bidwatch_organisation`
   - `accept_bidwatch_invitation`
   - `acquire_procurement_source_scan_lease`
   - `release_procurement_source_scan_lease`
   - `enqueue_procurement_source_jobs`
   - `claim_procurement_source_jobs`
   - `complete_procurement_source_job`
   - `fail_procurement_source_job`
   - `manage_organisation_opportunity`
4. Optionally assert the `maneps` row in `procurement_sources`.

**Tests**

- Extend `tests/phase-2-production-preflight.test.ts` with a fixture where the three versions are missing and assert `schemaReady === false`.
- Add a fixture where a required function is missing and assert `schemaReady === false`.
- Keep the existing passing fixture (currently asserts `schemaReady === true` at L151).

**Rollout guard**

Do not run the corrected preflight against production without explicit read-only approval; it currently requires `PHASE2_PREFLIGHT_CONFIRM=READ_ONLY_PRODUCTION_PREFLIGHT` and explicit target inputs (L339–350).

---

## F2 — Deployment is not gated on schema readiness

**Severity:** High
**Status:** Open
**Evidence class:** Verified

**Evidence**

- `.github/workflows/ci.yml` L109–145: `deploy` job `needs: [verify, tenant-integration]` and is conditioned only on `github.ref == 'refs/heads/main'` and a commit message starting with `APPROVED DEPLOY: ` (L111).
- No workflow step applies migrations or calls `scripts/phase-2-production-preflight.ts`.
- `render.yaml` sets `autoDeployTrigger: off`, so deploys occur only through this hook.
- Application code already calls pending RPCs (F1 evidence).

**Impact**

A commit whose tests pass against local Supabase could deploy application code to Render before the production schema is migrated. The organisation and invitation flows would fail at runtime, and the queue would silently degrade.

**Smallest correction**

Choose one of:

- **Preferred:** make deployment depend on a successful, approved preflight artifact (for example, a required check that runs the read-only preflight and fails the deploy when `schemaReady` is false).
- **Minimum:** add an explicit deploy-runbook step that requires a documented `schemaReady: true` preflight result for the same commit before the `APPROVED DEPLOY:` commit is pushed.

Do not add automated production migrations to CI without a separate approved design.

**Tests**

- Pipeline test or documented check that `deploy` cannot run when the preflight result is stale or missing.

**Rollout guard**

Changing workflow conditions or environment rules is explicitly out of scope for this assessment and requires separate approval.

---

## F3 — Runbook is stale

**Severity:** Medium
**Status:** Open
**Evidence class:** Verified

**Evidence**

- `docs/operations/phase-2-production-migration-runbook.md` L18: `Current disposition: BLOCKED…`
- L45–54: the listed migration set contains only four files (through `20261129033000`). It omits:
  - `20261129100000_self_service_organisation_provisioning.sql`
  - `20261129103000_secure_invitation_acceptance.sql`
  - `20261130131407_maneps_resumable_detail_queue.sql`

**Impact**

An operator following the runbook would apply an incomplete schema, then deploy code that needs the missing RPCs. This compounds F1 and F2.

**Smallest correction**

- Update the migration list to all seven versions in order.
- Cross-reference `migration-dependency-matrix.md` for object dependencies.
- Keep the BLOCKED disposition until the restoration rehearsal is verified.
- Add an explicit "verify preflight reports all seven migrations" step.

**Tests**

- Documentation lint is not automated; add a review checklist item that the runbook migration list matches the pending set.

---

## F4 — No tests for organisation provisioning or invitation acceptance

**Severity:** Medium
**Status:** Open
**Evidence class:** Verified

**Evidence**

- `package.json` `test` and `test:integration` scripts enumerate test files.
- A repository-wide search finds `create_bidwatch_organisation` and `accept_bidwatch_invitation` referenced only in `backend/index.ts` (the RPC calls). No file under `tests/` references either function.
- `organisation_subscriptions` is not referenced by any test.

**Impact**

Two security-sensitive, service-role `security definer` RPCs that create organisations and accept invitations have no regression coverage. Regressions in email-match, expiry, single-use, or role provisioning would not be caught before deployment.

**Smallest correction**

Add local-Supabase integration tests covering at minimum:

1. Organisation creation succeeds for a verified user and creates owner role, membership, and subscription.
2. Organisation creation rejects an unverified user.
3. Invitation acceptance succeeds for the matching verified email.
4. Invitation acceptance rejects a mismatched email.
5. Invitation acceptance rejects an expired (>7 days) invitation.
6. Invitation acceptance rejects a second use of the same invitation.
7. Invitation acceptance rejects an inactive organisation.

**Tests**

- New `tests/organisation-provisioning.integration.test.ts` and/or `tests/invitation-acceptance.integration.test.ts`, wired into `test:integration`.
- Use only the local Supabase instance started by CI; never production.

---

## F5 — Opportunity persistence reads only the newest 2,000 records

**Severity:** Medium (scales with tenant data volume)
**Status:** Open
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

**Smallest correction**

Replace the single capped fetch with a paginated scan (or a database-side upsert/reconciliation) so dedup and missing checks cover all records for the organisation. Preserve the existing `canMarkSourceRecordsMissing` gating.

**Tests**

- Unit or integration test with >2,000 seeded updates proving no duplicate insert and correct `not-seen` marking.

**Rollout guard**

This is an application change, not a schema change. It is independent of the migration release but should not be bundled into the production migration without review.

---

## F6 — `organisation_subscriptions` is created but unused

**Severity:** Low
**Status:** Open
**Evidence class:** Verified

**Evidence**

- `supabase/migrations/20261129100000_self_service_organisation_provisioning.sql` L13–37 creates, seeds, protects, and grants the table.
- No file under `backend/`, `src/`, `scripts/`, `tests/`, or `docs/` reads or writes `organisation_subscriptions` other than the migration itself.

**Impact**

The schema implies plan/billing state, but no application path enforces plans or reads subscription status. This is not a runtime bug, but it is misleading and could create a false expectation of billing enforcement.

**Smallest correction**

Either:

- document explicitly that subscriptions are a foundation with no enforcement yet, or
- implement the intended read/enforcement in a separate scoped change with tests.

Do not remove the table as part of the migration release without a separate decision, because it is seeded and may be depended on by future work.

---

## F7 — Preflight cannot run on the current release tree

**Severity:** Low (process)
**Status:** Open
**Evidence class:** Verified

**Evidence**

- `scripts/phase-2-production-preflight.ts` L262 `assertRepositoryWorkingTreeClean()` and L346 call site.
- The current tree has six staged migration renames (`git status --short`), so the guard would reject it.
- `git diff --cached` shows each rename differs only by a trailing `;` after `commit;`.

**Impact**

The preflight must be run from a committed, clean tree. During release preparation, the migration renames can block the preflight until committed. This is a process gap, not a code defect.

**Smallest correction**

- Commit the renames through the normal review process (not performed here), then run preflight.
- Or document that preflight runs only from the tagged release commit.

**Tests**

- Existing preflight test suite already covers clean/dirty logic; no new test required.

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
