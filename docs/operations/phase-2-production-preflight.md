# Phase 2 production preflight

This command is a **read-only inspection**, not a migration or backfill runner. It is intentionally separate from `phase2b:backfill`, whose URL parser remains local-only.

## What it checks

- Exact production project allowlist and database endpoint identity.
- Checked-out Git SHA against an operator-supplied release SHA, after refusing tracked or untracked working-tree changes.
- The expected legacy workspace UUID, slug, and active status.
- Phase 2 migration versions, required tables, RLS state, table-level and column-level browser-role grants, service-role read access, required indexes, and key constraints.
- Aggregate legacy collection counts and shape checks.
- Imported-tender reference validity and scope, source-run-only source count, and legacy scope invariants.
- Active backfill run count and aggregate ledger counts, when the Phase 2 checkpoint tables exist.

It does not select or return raw `app_records.record` payloads, read Storage, call RPCs, write rows, run migrations, or switch application reads/writes. PostgreSQL is placed in a read-only transaction and the connection's `default_transaction_read_only` setting is also enabled.

## Requirements

- Node.js 22 or newer.
- `psql` installed and available on `PATH`.
- The Supabase database password and a direct connection string, or the project's **session-mode** pooler connection string. Transaction-mode pooler URLs are rejected.
- Network access to the database endpoint. Supabase direct database connections may require IPv6; use session-mode pooling if the execution network is IPv4-only.

## Run

From the repository root, check out the exact release commit first:

```bash
git rev-parse HEAD
```

Then verify the checkout is clean before setting the following values in the current shell. The command refuses to connect if tracked files are modified or untracked files are present. Do not use shell tracing (`set -x`) and do not commit a connection string or password.

```bash
export PHASE2_PREFLIGHT_CONFIRM=READ_ONLY_PRODUCTION_PREFLIGHT
export PHASE2_PREFLIGHT_PROJECT_REF=morqfszgazeotndgbvfl
export PHASE2_PREFLIGHT_ORGANISATION_ID=ab7201fc-e956-4d6c-8063-161f7d8cf87a
export PHASE2_PREFLIGHT_RELEASE_SHA="$(git rev-parse HEAD)"
export PHASE2_PREFLIGHT_DATABASE_URL='postgresql://postgres:<database-password>@db.morqfszgazeotndgbvfl.supabase.co:5432/postgres?sslmode=require'

npm run phase2:production-preflight
```

For the shared session pooler, use the session-mode URL from Supabase's Connect panel. Its username must be `postgres.morqfszgazeotndgbvfl`, host must match the Supabase shared pooler hostname format, and port must be `5432`. The adapter validates that identity before opening a connection.

## Interpreting the report

- `productionTouched: false`, `databaseWrites: false`, and `transactionReadOnly: true` are invariant output fields.
- `schemaReady` describes the schema checks; `dataChecksClear` means the limited aggregate checks found no known data blockers. `dataReady` remains `false` because a full legacy dry-run is still required.
- `productionReady` is deliberately hard-coded to `false`. A read-only preflight cannot prove a restoration rehearsal, and it cannot grant approval for schema migration or backfill.
- Any missing schema object, unexpected browser-role grant, unsafe legacy reference, invalid tenant scope, or active backfill run is reported as a blocker.
- The report contains aggregate counts and validation codes only. Do not add raw payloads, titles, URLs, emails, or other production record values to the report.

## Release gates remain separate

A successful preflight does **not** authorize or execute production changes. The restoration rehearsal must be independently verified, and schema migration and data backfill each require separate explicit approval. The local-only writer guard must not be weakened to make this command work.
