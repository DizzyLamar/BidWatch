# Phase 2B production runner: implementation design

**Status:** Design only. No production-capable writer is implemented here.  
**Current runner:** `scripts/phase-2b-backfill.ts` remains localhost-only and must stay that way until a separately reviewed implementation is proven against an isolated restored database.

## 1. Code audit findings

The current backfill is a useful local migration prototype, but it is not a production release tool:

1. `runPhase2BBackfill()` calls `parseLocalSupabaseUrl()` itself. This is a deliberate hard safety boundary, not merely a CLI setting. Do not weaken or remove it to make a remote URL work.
2. The CLI only accepts `LOCAL_SUPABASE_URL` and `LOCAL_SUPABASE_SERVICE_ROLE_KEY`, with explicit local confirmation flags. There is no production target allowlist, signed-off release identity, or production approval gate.
3. The function writes a run row and source-registry entries before processing legacy records. Its internally built validation report is not a no-write dry-run. A genuine dry-run must be a separate read-only execution path.
4. Target writes and ledger writes are multiple independent Supabase requests, not one transaction. The catch-and-quarantine behavior can leave deterministic partial target rows. Recovery therefore depends on careful deterministic-ID inspection and a tested resume procedure.
5. Existing checkpoint reads for migrated IDs are filtered by collection and status, but not organisation ID. UUIDs make collisions unlikely, but a production runner should scope every checkpoint query by organisation and assert that a legacy record ID is not already checkpointed under a different organisation.
6. The runner loads global `opportunity_source_runs` and the selected organisation's updates/history. The source-run global scope is intentional in the legacy schema and must remain explicit in the run report; do not silently treat those rows as tenant-owned.
7. A completed run is not resumable under the same run ID. A new verification/resume run must preserve the durable per-record ledger semantics and not overwrite migrated target state.
8. The local test suite validates many important behaviors, including quarantine, deterministic mapping, and legacy immutability, but a successful run against an empty disposable database does not validate the production dataset or restored schema.

## 2. Required architecture

Keep the current local-only module as the test harness. Implement a separate production entry point that imports shared pure mapping/validation functions but cannot call the local CLI's connection setup or bypass its localhost guard.

Recommended separation:

- `phase-2b-backfill-core.ts`: pure validation, canonical mapping, deterministic identifiers, payload builders, and reconciliation logic. No environment reads and no connection creation.
- `phase-2b-backfill-local.ts`: existing localhost-only adapter and CLI. Retain `parseLocalSupabaseUrl` enforcement at both the client factory and exported write boundary.
- `phase-2b-production-preflight.ts`: read-only remote checks only. It must never insert, update, upsert, delete, invoke RPCs, or write files containing source records.
- `phase-2b-production-backfill.ts`: separately reviewed writer. It is not to be implemented or enabled until the restored-environment rehearsal in the runbook succeeds.

Do not add a production mode flag to the existing local runner. Do not make the localhost guard conditional on an environment variable.

## 3. Production preflight contract (read-only)

The first deliverable should be a production preflight executable with no write capability in its client wrapper. Its responsibilities:

- Require a configured Supabase URL, service-role credential, and expected project reference supplied independently. Parse the URL and verify the hostname/project reference matches exactly. Fail closed on localhost, preview projects, unknown hosts, redirects, or mismatches.
- Require the release commit SHA and compare it with the expected approved release SHA supplied at invocation. Print the SHA, never credentials.
- Verify all four Phase 2 migrations are present in migration history, in exact order, and that required tables, constraints, indexes, RLS state, and grants match the reviewed migration definitions.
- Resolve exactly one expected legacy organisation by stable ID supplied by the operator; do not rely only on a mutable slug.
- Re-count updates, changes, source runs, imported updates, and referenced tender dependencies. Return counts and sanitized finding codes only.
- Check whether an active backfill run exists. Refuse to proceed if another run owns the organisation.
- Validate every imported tender dependency by ID, tenant scope, ownership, and required structure without printing record content. Report only valid/invalid counts and stable legacy IDs where operationally necessary.
- Validate source-run-only source keys and report source-key counts, not raw source payloads.
- Emit a machine-readable sanitized report with `productionTouched: false`. Do not include legacy JSON, tender contents, personal data, auth data, or secret values.
- Have no `--apply`, `--write`, or ambiguous mode. Read-only must be enforced by code structure, not just a command-line convention.

The read-only preflight must be tested with a fake client that rejects every mutating method and asserts that no mutation method was called.

## 4. Production writer contract (future, separately approved)

Only after a successful restore rehearsal and a reviewed production preflight should a production writer be considered. It must require all of:

- Exact project reference and URL allowlist.
- Exact release commit SHA.
- Explicit organisation UUID.
- Explicit approved run UUID.
- Explicit collection scope.
- An approval reference and operator confirmation string tied to the change record.
- A separately generated and reviewed preflight report hash.
- A fresh preflight immediately before the first write.
- A single-run lock enforced by the database unique index and a second application-level check.
- Strict concurrency control; no parallel writers for one organisation.
- Per-record checkpointing, deterministic target IDs, tenant ownership assertions, and idempotent resume.
- Sanitized structured logs; never log `record`, tender contents, credentials, or request headers.
- Hard stop on target mismatch, tenant mismatch, unexpected row-count drift, schema drift, missing constraints, or a checkpoint owned by another organisation.
- No deletion of legacy `app_records`, no updates to source rows, and no application read/write cutover.

A production writer should not simply replace the local URL parser with a remote URL parser. It needs a different connection policy, approvals, reporting, and test strategy.

## 5. Transaction and partial-write strategy

The current writer makes several independent requests per legacy record. Before production use, decide and test one of these approaches:

**Preferred:** move each logical legacy-record conversion into a database-side transaction/RPC with a narrowly scoped, service-role-only function. The transaction should create/verify the deterministic source observation, canonical mapping, tenant pursuit, and checkpoint atomically. Preserve append-only version/event rules. The RPC must validate the target organisation and source record mapping itself.

**Alternative:** retain client-side writes only if each step is idempotent, every intermediate state is discoverable by deterministic IDs, and the recovery/resume behavior is proven by fault-injection tests at every write boundary. This alternative is harder to reason about and must not be assumed safe because the current catch block writes a quarantine entry.

Do not introduce a broad SECURITY DEFINER function or grant browser roles access to migration helpers. Any database function requires a separate SQL security review, fixed search_path, explicit revoke/grant statements, and tests for cross-tenant calls.

## 6. Required tests before any production use

### Unit and contract tests

- URL/project-reference allowlist rejects wrong project, localhost, preview branch, malformed URL, and lookalike hostname.
- Approval metadata rejects missing/mismatched release SHA, organisation ID, run ID, preflight report hash, or approval reference.
- Production preflight client throws on insert/update/upsert/delete/RPC; tests assert zero mutation calls.
- No report or log includes legacy `record` JSON, tender payloads, credentials, or request headers.
- Checkpoint queries always constrain organisation ID and reject cross-organisation collisions.
- Source-run global scope is explicit and reconciled independently.
- All imported tender references are classified as valid or quarantined; no inferred remapping.
- Every failure point between target creation and checkpoint persistence is fault-injected; rerun must either safely complete or stop without overwriting tenant changes.
- Two concurrent runner attempts cannot both acquire the organisation lock.
- Repeated execution is idempotent and does not create duplicate observations, pursuits, source runs, versions, or lifecycle events.
- Legacy rows remain byte-for-byte unchanged.

### Isolated restored-environment rehearsal

After the restoration process is verified, restore into a separate isolated project or database. Do not use production as the test target.

1. Confirm the restored project identity and schema/migration history.
2. Run the read-only production preflight and compare its sanitized counts to the known aggregate baseline, accounting for legitimate intervening changes.
3. Run the production writer only against that isolated restore, using the exact proposed release SHA and test approval metadata.
4. Inject failures at each write boundary and prove safe resume.
5. Confirm all legacy rows are unchanged, all target rows belong to the intended organisation, all checkpoints reconcile, and no raw payloads entered logs/reports.
6. Run the tenant-isolation integration suite against the restored environment.
7. Record restore duration, recovery point, test run ID, reconciliation counts, and test outcome.
8. Destroy the isolated test environment only through its normal controlled lifecycle after evidence has been retained.

A passing isolated rehearsal does not itself authorize a production run. The owner must still approve the exact migration and backfill change separately.

## 7. Current decision

**Do next:** implement and test the read-only production preflight adapter. Keep the local writer unchanged.  
**Do not do yet:** implement or invoke a production writer, apply production migrations, backfill production rows, export production records, or switch application traffic to Phase 2.

The restored-environment rehearsal is not currently available/verified. Until that gate is satisfied, production write capability should remain disabled.
