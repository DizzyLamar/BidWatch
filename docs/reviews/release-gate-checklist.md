# Release Gate Checklist

| Field | Value |
|---|---|
| Assessment date | 2026-12-06 |
| Review baseline | `f4381df` |
| Remediation branch | `fix/phase2-preflight-schema-coverage` |
| Target | Production Supabase `morqfszgazeotndgbvfl` and Render `bidwatch` |
| Current disposition | **BLOCKED** |
| Production changes performed | **None** |

> This is a gate definition and a record of current status. It is not an approval. Do not tick a gate unless its evidence is attached and reviewed. Do not apply migrations, run backfills, or deploy on the basis of this document alone.

---

## How to use

- **PASS** — evidence attached and independently reviewed.
- **FAIL** — gate is not satisfied; release must not proceed.
- **UNVERIFIED** — no evidence collected in this assessment.
- **BLOCKED** — cannot proceed until a named prerequisite is satisfied.

A release is authorized only when every mandatory gate is PASS and the approval table is signed.

---

## Gate 0 — Authorization and scope

| # | Gate | Status | Evidence / note |
|---|---|---|---|
| 0.1 | Written authorization to apply production migrations | **BLOCKED** | Not granted for this task |
| 0.2 | Separate written authorization for backfill | **BLOCKED** | Not granted |
| 0.3 | Separate written authorization for deployment | **BLOCKED** | Not granted |
| 0.4 | Change window agreed | **UNVERIFIED** | No schedule recorded |
| 0.5 | Rollback owner and decision authority named | **UNVERIFIED** | No names recorded |

---

## Gate 1 — Repository and build integrity

| # | Gate | Status | Evidence |
|---|---|---|---|
| 1.1 | CI checks a clean committed release tree | **PASS** | GitHub Actions checked out the PR commit; local preflight separately refuses dirty trees |
| 1.2 | `npm run typecheck` passes | **PASS** | Current-head GitHub Actions run `47641433589` |
| 1.3 | `npm test` passes | **PASS** | Current-head GitHub Actions run `47641433589` repository verification job |
| 1.4 | `npm run build` succeeds | **PASS** | Current-head GitHub Actions run `47641433589` |
| 1.5 | Release commit is tagged/identified by SHA | **PASS for PR validation** | Exact PR head SHA `41f257986a610c2ba03073c5942fd1e01c936239`; production release tag/approval remains separate |
| 1.6 | Existing Phase 1 migration version IDs preserved | **PASS** | Six unnecessary filename/version renames from the initial review branch were reverted; Phase 1 IDs remain unchanged and precede Phase 2 timestamps |

---

## Gate 2 — Schema readiness

| # | Gate | Status | Evidence |
|---|---|---|---|
| 2.1 | Preflight covers all seven pending migrations | **PASS — CODE/CI** | All seven versions included; preflight regression suite passed in current-head CI; F1 |
| 2.2 | Preflight covers all new tables | **PASS — CODE/CI** | All 14 tables included; current-head hardening CI pending; F1 |
| 2.3 | Preflight asserts required functions exist | **PASS — CODE/CI** | Ten exact function signatures, nine service-role-only RPC grants, browser-role table/function privilege revocation, append-only trigger, 17 valid/ready indexes, 68 validated named constraints and four generated key constraints; latest hardening CI pending; F1 |
| 2.4 | Preflight reports `schemaReady: true` for release commit | **UNVERIFIED** | Must run corrected preflight against an approved read-only target for exact release SHA |
| 2.5 | Production migration ledger matches expected set | **UNVERIFIED** | No production read |
| 2.6 | Production RLS/grant state matches migrations | **UNVERIFIED** | No production read |
| 2.7 | Migration set is forward-only with restore-based rollback documented | **PASS** | No down migrations; must rely on restore |
| 2.8 | Migration apply order validated against dependencies | **PASS** | See `migration-dependency-matrix.md` |

**Mandatory before release:** CI must pass; verify required Actions secrets are configured without exposing values; run the exact-SHA read-only preflight through the deployment gate and confirm `schemaReady:true`. This does not authorize migrations, backfill or deployment.

---

## Gate 3 — Data readiness

| # | Gate | Status | Evidence |
|---|---|---|---|
| 3.1 | Full legacy dry run completed and reviewed | **UNVERIFIED** | Required by preflight blockers |
| 3.2 | Backfill guards verified (`PHASE2B_BACKFILL`, confirm token, local host) | **PASS** | Code verified |
| 3.3 | Backfill run ledger and checkpoint tables available | **UNVERIFIED** | Depends on migration `20261119071000` |
| 3.4 | Known quarantines reviewed and accepted | **UNVERIFIED** | Historical evidence only |
| 3.5 | Restore rehearsal verified | **BLOCKED** | `restoreRehearsalVerified:false` hard-coded |

**Mandatory before backfill:** 3.1, 3.3, 3.4, 3.5.

---

## Gate 4 — Application compatibility

| # | Gate | Status | Evidence |
|---|---|---|---|
| 4.1 | Organisation creation path tested against pending RPC | **PASS — INTEGRATION CI** | Verified-user provisioning and unverified-user rejection passed in current-head local Supabase integration job; F4 |
| 4.2 | Invitation acceptance path tested against pending RPC | **PASS — INTEGRATION CI** | HTTP success, replay, expiry, verified-email mismatch and suspended-organisation rejection passed; F4 |
| 4.3 | Lifecycle RPC covered by tests | **PASS** | `tests/tenant-opportunity-lifecycle.test.ts` |
| 4.4 | MANePS queue RPCs covered by tests | **PASS** | `tests/maneps-job-queue.*` |
| 4.5 | Queue fallback preserves records on failure | **PASS** | `canMarkSourceRecordsMissing` verified |
| 4.6 | Opportunity persistence safe above 2,000 records | **PASS — INTEGRATION CI** | Cursor-paginated inventory; 2,001-row regression test passed in current-head local Supabase job; F5 |
| 4.7 | Billing/plan enforcement consistent with schema | **DECISION REQUIRED** | `organisation_subscriptions` is a free/active foundation only; confirm billing enforcement is out of scope for this schema release; F6 |

---

## Gate 5 — Tenant isolation and security

| # | Gate | Status | Evidence |
|---|---|---|---|
| 5.1 | All record operations require a resolved scope | **PASS** | `scoped-records.ts` |
| 5.2 | New tables enable RLS | **PASS** | All pending migrations |
| 5.3 | Browser roles revoked on new tables | **PASS** | `revoke … from public, anon, authenticated` |
| 5.4 | Service-role-only grants on RPCs | **PASS** | Verified in migrations |
| 5.5 | Lifecycle events append-only | **PASS** | Trigger + function verified |
| 5.6 | Local tenant-isolation integration tests pass | **PASS** | Reported passing historically |
| 5.7 | Production isolation re-verified | **UNVERIFIED** | No production access |

---

## Gate 6 — CI/CD and automation

| # | Gate | Status | Evidence |
|---|---|---|---|
| 6.1 | CI runs typecheck/build/tests/local integration | **PASS** | `ci.yml` |
| 6.2 | Deployment gated on tests | **PASS** | `deploy` needs `[verify, tenant-integration]` |
| 6.3 | Deployment gated on schema readiness | **PASS — WORKFLOW VALIDATED; PROD PREFLIGHT PENDING** | Workflow source reviewed; PR CI passed; Render deploy skipped on PR. Secret configuration and exact-SHA read-only production preflight remain unverified; F2 |
| 6.4 | No workflow applies production migrations | **PASS** | Verified; intentional |
| 6.5 | Render auto-deploy disabled | **PASS** | `render.yaml` |
| 6.6 | Scheduled jobs match `cron.json` | **PASS** | Three workflows verified |
| 6.7 | Internal routes require cron secret | **PASS** | `index.ts` L551–554 |
| 6.8 | Workflow/environment-rule changes excluded from scope | **PASS** | No changes made |

---

## Gate 7 — Operational documentation

| # | Gate | Status | Evidence |
|---|---|---|---|
| 7.1 | Runbook lists all seven pending migrations | **IMPLEMENTED — REVIEW PENDING** | Runbook now lists all seven and adds object verification steps; F3 |
| 7.2 | Runbook disposition remains BLOCKED until rehearsal | **PASS** | L18 |
| 7.3 | Preflight instructions match corrected checks | **PASS — DOCUMENTED; REVIEW PENDING** | Runbook documents preflight secrets, exact-SHA binding and fail-closed deployment behaviour |
| 7.4 | Rollback procedure documented and rehearsed | **UNVERIFIED** | Restore-based only |
| 7.5 | On-call and escalation contacts current | **UNVERIFIED** | Not inspected |

---

## Gate 8 — Release execution (only after Gates 0–7 pass)

| # | Step | Status |
|---|---|---|
| 8.1 | Re-run corrected preflight for release SHA; attach output | **NOT STARTED** |
| 8.2 | Apply migrations 1–7 in order via approved mechanism | **NOT STARTED** |
| 8.3 | Re-run preflight; confirm `schemaReady:true` | **NOT STARTED** |
| 8.4 | Run approved backfill with confirm token in approved environment | **NOT STARTED** |
| 8.5 | Verify counts/ledger and quarantine disposition | **NOT STARTED** |
| 8.6 | Deploy application via `APPROVED DEPLOY:` commit | **NOT STARTED** |
| 8.7 | Verify `/healthz`, organisation creation, invitation acceptance, queue drain | **NOT STARTED** |
| 8.8 | Monitor errors and queue health for the agreed window | **NOT STARTED** |

> Steps 8.2–8.8 require approvals distinct from this assessment. None have been performed.

---

## Exit criteria

A production release may proceed only when:

1. F1–F5 code remediation in `fix/phase2-preflight-schema-coverage` passes current-head CI and receives independent review; F2 still requires secret-configuration confirmation and an approved read-only production preflight.
2. F6 billing/plan enforcement is explicitly accepted as out of scope for this schema release, or implemented separately with tests.
3. The restore rehearsal is verified.
4. The corrected preflight reports `schemaReady: true` for the release SHA against an approved read-only target.
5. All mandatory gates above are PASS.
6. The sign-off table below is completed by the authorized roles.

---

## Approval and sign-off

| Role | Name | Decision | Date | Reference |
|---|---|---|---|---|
| Engineering owner | | | | |
| Security reviewer | | | | |
| Operations / on-call | | | | |
| Data owner (backfill) | | | | |
| Change approver | | | | |

**Current decision: BLOCKED.** No approvals recorded.

---

## Blocking summary

| Blocker | Related finding |
|---|---|
| Production schema state not yet checked by exact-SHA preflight | F1/F2 |
| Runbook update awaits review | F3 |
| Subscription billing enforcement not implemented (documented scope limitation) | F6 |
| Subscriptions unused | F6 |
| Preflight dirty-tree process gap | F7 |
| Restore rehearsal unverified | Gate 3.5 |
| Production state unverified | Gates 2.5, 2.6, 5.7 |

---

## Evidence attachments (to be added at execution time)

- [ ] Corrected preflight output (JSON or redacted log)
- [ ] Migration apply log with versions
- [ ] Backfill dry-run report
- [ ] Backfill execution ledger excerpt (no raw user data)
- [ ] Post-migration verification query output
- [ ] Deploy commit SHA and `/healthz` response
- [ ] Post-deploy functional smoke-test record
- [ ] Restore-rehearsal sign-off
