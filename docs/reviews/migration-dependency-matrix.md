# Migration Dependency Matrix

| Field | Value |
|---|---|
| Assessment date | 2026-12-06 |
| Repository HEAD | `f4381df` |
| Scope | Seven local-only migrations, their objects, prerequisites, and application consumers |
| Production changes | None |

> Read-only analysis. No migration was applied, repaired, or reverted. Production migrations remain BLOCKED.

---

## 1. Apply order

Migrations must be applied in timestamp order. The list below is the only valid order for the seven pending files.

| # | Version | File | Depends on |
|---|---|---|---|
| 1 | `20261118065732` | `phase2_shared_procurement_intelligence.sql` | Phase 1 organisation foundation (`organisations`, `app_records`) already applied |
| 2 | `20261119070000` | `phase2b_source_observation_seed_method.sql` | #1 (`canonical_opportunity_sources`) |
| 3 | `20261119071000` | `phase2b_backfill_checkpoints.sql` | #1 (`organisation_opportunities`) |
| 4 | `20261129033000` | `phase2c_tenant_opportunity_lifecycle.sql` | #1 (`organisation_opportunities`), `organisations` |
| 5 | `20261129100000` | `self_service_organisation_provisioning.sql` | Phase 1 `organisations`, `organisation_roles`, `organisation_members`, `app_records`, `auth.users` |
| 6 | `20261129103000` | `secure_invitation_acceptance.sql` | #5 (organisation columns), Phase 1 memberships, `auth.users`, `app_records` |
| 7 | `20261130131407` | `maneps_resumable_detail_queue.sql` | #1 (`procurement_sources`), `gen_random_uuid()` |

```text
20261118065732
   ├── 20261119070000
   ├── 20261119071000
   ├── 20261129033000
   └── 20261130131407
20261129100000
   └── 20261129103000
```

The two branches are independent of each other but all seven are pending and should be applied as one reviewed set.

---

## 2. Object-level matrix

### 2.1 Migration `20261118065732` — Phase 2A shared procurement intelligence

| Object | Type | Notes |
|---|---|---|
| `procurement_sources` | table | Source registry; `source_key` unique |
| `procurement_source_runs` | table | Per-scan run history |
| `procurement_source_observations` | table | Raw normalized notices |
| `procurement_observation_versions` | table | Immutable observation history; service_role select+insert only |
| `canonical_opportunities` | table | Deduplicated canonical opportunity |
| `canonical_opportunity_sources` | table | Canonical↔observation link; unique active-observation index |
| `canonical_opportunity_events` | table | Canonical change history |
| `organisation_opportunities` | table | Tenant-owned pursuit state |
| `canonical_opportunity_sources_active_observation_uidx` | unique index | One active observation per source/reference |
| `canonical_opportunity_events_canonical_created_idx` | index | Event lookup |
| `canonical_opportunity_events_observation_created_idx` | index | Event lookup |
| `procurement_source_runs_source_started_idx` | index | Run history |
| `procurement_observations_source_seen_idx` | index | Observation lookup |
| `procurement_observations_deadline_idx` | index | Deadline filtering |
| `procurement_observation_versions_observed_idx` | index | Version history |
| `canonical_opportunities_deadline_idx` | index | Deadline filtering |
| `canonical_opportunities_buyer_reference_idx` | index | Reference lookup |
| `canonical_opportunity_sources_canonical_idx` | index | Link lookup |
| `organisation_opportunities_org_state_updated_idx` | index | Tenant list |
| `organisation_opportunities_org_deadline_lookup_idx` | index | Tenant deadline list |
| RLS | 8 tables | Enabled on all eight; browser roles revoked |
| Grants | 8 tables | `service_role` select/insert/update/delete; `procurement_observation_versions` select+insert only |

Application consumers:

- `backend/procurement-repository.ts`
- `backend/opportunity-discovery.ts`
- `backend/tenant-opportunity-lifecycle.ts`
- `scripts/phase-2b-backfill.ts` (guarded, local only)

### 2.2 Migration `20261119070000` — seed method

| Object | Type | Notes |
|---|---|---|
| `canonical_opportunity_sources_method_check` | check constraint (replaced) | Adds `source_observation_seed` to allowed `match_method` values |

Application consumer: `scripts/phase-2b-backfill.ts` writes seed observations with this method.

### 2.3 Migration `20261119071000` — backfill checkpoints

| Object | Type | Notes |
|---|---|---|
| `legacy_opportunity_backfill_runs` | table | One active run per organisation |
| `legacy_opportunity_backfill_records` | table | Per-record ledger |
| `legacy_opportunity_backfill_one_active_run_per_org_uidx` | unique index | Active-run guard |
| `legacy_opportunity_backfill_records_run_status_idx` | index | Ledger lookup |
| RLS + grants | both tables | Enabled; `service_role` only |

Application consumers: `scripts/phase-2b-backfill.ts`, `scripts/phase-2b-dry-run.ts`, `scripts/phase-2-production-preflight.ts`.

### 2.4 Migration `20261129033000` — tenant opportunity lifecycle

| Object | Type | Notes |
|---|---|---|
| `organisation_opportunities_org_id_unique` | unique constraint | `(organisation_id, id)` parent key |
| `organisation_opportunity_events` | table | Append-only lifecycle audit |
| `organisation_opportunity_events_tenant_parent_created_idx` | index | Tenant/parent timeline |
| `reject_organisation_opportunity_event_mutation()` | function | Raises on any update/delete |
| `organisation_opportunity_events_append_only` | trigger | `before update or delete` |
| `manage_organisation_opportunity(...)` | function | `security definer`; service_role only |
| Additional check constraints | constraints | event type, from/to state, details object, reason length, parent FK |

Application consumers: `backend/tenant-opportunity-lifecycle.ts`, opportunity lifecycle routes in `backend/index.ts`, `tests/tenant-opportunity-lifecycle.test.ts`.

### 2.5 Migration `20261129100000` — self-service organisation provisioning

| Object | Type | Notes |
|---|---|---|
| `organisations` columns | `country`, `industry`, `company_size`, `website` | Additive `if not exists` |
| `organisation_subscriptions` | table | Per-organisation plan foundation |
| `organisation_subscriptions_plan_nonempty` | check constraint | Non-empty plan code |
| `organisation_subscriptions_status_check` | check constraint | active/trialing/past_due/cancelled/suspended |
| `create_bidwatch_organisation(...)` | function | `security definer`; creates org, owner role, membership, subscription, security activity |
| RLS + grants | `organisation_subscriptions` | Enabled; `service_role` only |

Application consumer: `backend/index.ts` L622 (`POST /api/organisations`).

**Unused schema note:** `organisation_subscriptions` is created and seeded for existing organisations (migration L27–30), but no file under `backend/`, `src/`, `scripts/`, `tests/`, or `docs/` reads or writes it. Billing/plan enforcement is therefore absent, not merely unimplemented UI.

### 2.6 Migration `20261129103000` — secure invitation acceptance

| Object | Type | Notes |
|---|---|---|
| `accept_bidwatch_invitation(uuid, uuid)` | function | `security definer`; verified email must match profile; 7-day expiry; single-use; service_role only |

Application consumer: `backend/index.ts` L593 (`POST /api/invitations/:id/accept`).

### 2.7 Migration `20261130131407` — MANePS resumable detail queue

| Object | Type | Notes |
|---|---|---|
| `maneps` row in `procurement_sources` | data seed | `on conflict (source_key) do nothing`; never overwrites |
| `procurement_source_jobs` | table | Durable detail-fetch queue |
| `procurement_source_scan_leases` | table | Per-source scan lease |
| `procurement_source_jobs_pending_idx` | index | Pending claim path |
| `procurement_source_jobs_expired_lease_idx` | index | Expired-lease recovery |
| `acquire_procurement_source_scan_lease(text, integer)` | function | `security definer` |
| `release_procurement_source_scan_lease(text, uuid)` | function | `security definer` |
| `enqueue_procurement_source_jobs(text, jsonb)` | function | `security definer`; upsert by `(source_id, external_id)` |
| `claim_procurement_source_jobs(text, integer, integer)` | function | `security definer`; lease tokens, attempts, `skip locked` |
| `complete_procurement_source_job(uuid, uuid, jsonb)` | function | `security definer`; requires `processing` + matching token |
| `fail_procurement_source_job(uuid, uuid, text)` | function | `security definer`; backoff, dead-letter |
| RLS + grants | both tables | Enabled; `service_role` only; all six functions execute to service_role only |

Application consumers: `backend/maneps-job-queue.ts`; `tests/maneps-job-queue.test.ts`, `tests/maneps-job-queue.integration.test.ts`.

---

## 3. Dependency hazards

| Hazard | Evidence | Consequence |
|---|---|---|
| `20261130131407` requires `procurement_sources` from `20261118065732` | FK `source_id` at migration L14 | Applying queue first fails |
| `20261129103000` relies on columns added by `20261129100000`? | No direct column dependency; uses `organisation_members`/`organisations`/`app_records` | Can technically apply independently, but ship as a set |
| `20261129033000` composite FK requires `organisation_opportunities` from `20261118065732` | FK to `(organisation_id, id)` at L28–31 | Applying lifecycle first fails |
| Queue migration seeds a `procurement_sources` row | L8–10 | Depends on registry table and its unique `source_key` |
| `manage_organisation_opportunity` and queue RPCs are `security definer` | migrations | Must keep `search_path` pinned and grants service_role-only (verified) |

---

## 4. Preflight coverage matrix

`scripts/phase-2-production-preflight.ts` is the intended release gate. Current coverage:

| Migration | In `REQUIRED_MIGRATIONS`? | Objects in `REQUIRED_TABLES`? |
|---|---|---|
| `20261118065732` | Yes | 8 tables covered |
| `20261119070000` | Yes | Constraint `canonical_opportunity_sources_method_check` covered (L41) |
| `20261119071000` | Yes | Both ledger tables + indexes/constraints covered |
| `20261129033000` | Yes | Event table, indexes, constraints covered |
| `20261129100000` | **No** | `organisation_subscriptions` **missing** |
| `20261129103000` | **No** | No table (function only); function existence not checked |
| `20261130131407` | **No** | `procurement_source_jobs` and `procurement_source_scan_leases` **missing** |

Consequences:

- `schemaReady` can be `true` while the three later migrations are absent (`assessPreflight` L312–315).
- No preflight check asserts that RPCs exist (`create_bidwatch_organisation`, `accept_bidwatch_invitation`, the six queue functions, `manage_organisation_opportunity`).
- No preflight check asserts the `maneps` registry row exists.

---

## 5. Application object → migration map

| Application symbol / call | File:line | Required migration |
|---|---|---|
| `accept_bidwatch_invitation` RPC | `backend/index.ts:593` | `20261129103000` |
| `create_bidwatch_organisation` RPC | `backend/index.ts:622` | `20261129100000` |
| `manage_organisation_opportunity` | `backend/tenant-opportunity-lifecycle.ts` | `20261129033000` |
| `enqueue_procurement_source_jobs` | `backend/maneps-job-queue.ts:104,115` | `20261130131407` |
| `claim_procurement_source_jobs` | `backend/maneps-job-queue.ts:130` | `20261130131407` |
| `complete_procurement_source_job` | `backend/maneps-job-queue.ts:164` | `20261130131407` |
| `fail_procurement_source_job` | `backend/maneps-job-queue.ts:177` | `20261130131407` |
| Procurement repository reads/writes | `backend/procurement-repository.ts` | `20261118065732` |
| `persistOpportunityUpdates` legacy tables | `backend/opportunity-discovery.ts:889` | Existing `app_records` schema (no pending migration) |
| Backfill scripts | `scripts/phase-2b-*.ts` | `20261118065732`, `20261119070000`, `20261119071000` |

---

## 6. Verification status

| Check | Status |
|---|---|
| All seven files parse as SQL and are order-consistent | Verified by inspection |
| Local Supabase integration tests exercise queue + lifecycle migrations | Verified locally (tests present) |
| Local tests exercise organisation provisioning / invitation RPCs | **Not verified — no test exists** |
| Production ledger matches historical applied list | Unverified |
| Production objects match definitions | Unverified |
| Rollback/down migrations | **Absent** — the seven files are forward-only (`begin`/`commit`) |

> Note: none of the seven migrations defines a down path. Reversal requires restore-from-backup or a separately authored compensating migration. This reinforces the requirement for a restore rehearsal before production application.
