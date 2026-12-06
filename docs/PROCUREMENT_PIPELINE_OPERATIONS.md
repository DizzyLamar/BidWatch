# BidWatch procurement pipeline operations runbook

## Scope

This runbook covers scheduled procurement discovery, the MANePS resumable detail queue, source-health monitoring and recovery. It does not authorize production database changes or deployments.

## Pipeline

1. The opportunity-scan workflow calls `POST /api/internal/opportunity-scan` every 30 minutes.
2. Discovery adapters collect source index records. MANePS index records are queued using their stable OCDS identifiers and content hashes.
3. The MANePS detail-worker workflow calls `POST /api/internal/maneps-detail-worker` every five minutes and processes a bounded batch.
4. Queue claims are leased. Expired leases can be reclaimed; a lease token fences stale workers from completing a job after it has been reclaimed.
5. Retries use bounded attempts and backoff. Exhausted jobs enter the `dead` state for investigation.
6. The authenticated Procurement Operations view reads aggregate source and queue health from `GET /api/opportunities/source-health`.

MANePS is one adapter in the wider procurement discovery system. A healthy MANePS queue does not prove every other source is healthy.

## Scheduler configuration

GitHub repository environment: `production`.

Required environment secrets:
- `BIDWATCH_URL`: base URL of the deployed BidWatch service, without a required trailing slash.
- `CRON_SECRET`: same secret configured on the BidWatch server for internal scheduled endpoints.

Workflows:
- `.github/workflows/opportunity-scan.yml`: every 30 minutes.
- `.github/workflows/maneps-detail-worker.yml`: every 5 minutes.

Both jobs declare `environment: production`. Never print secret values in workflow logs or incident reports.

**GitHub scheduling requirement:** scheduled workflows execute only from the repository's default branch. These workflow files must be merged into the default branch before their cron schedules become active. A feature-branch merge alone does not activate the schedules if that branch is not the default branch. GitHub Actions may delay scheduled starts during periods of high load.

## Routine checks

1. Open BidWatch and select **Procurement Operations**.
2. Confirm the source list has recent discovery runs. Investigate sources marked failed, stale or never checked.
3. In MANePS queue metrics, check pending, processing, dead-letter and expired-lease counts.
4. Watch the oldest pending age and 24-hour completion count. A growing backlog with no completions may indicate worker, upstream source or database trouble.
5. Open GitHub Actions and inspect the latest runs for both scheduled workflows. Confirm the workflow ran from the default branch and used the `production` environment.
6. Inspect the response summary from worker runs. The worker processes a bounded batch; a non-zero pending count is not by itself a failure.

## Triage

### Queue metrics say unavailable
- Check whether the MANePS queue migration has been applied to the environment being monitored.
- Check whether the MANePS row exists in `procurement_sources`.
- Check server Supabase connectivity and service-role database access.
- The health API intentionally degrades to an unavailable state when the queue schema/configuration is missing; do not interpret unavailable as an empty queue.

### Pending count or oldest-pending age keeps increasing
- Inspect recent MANePS worker workflow runs and HTTP outcomes.
- Confirm `BIDWATCH_URL` and `CRON_SECRET` are configured in the `production` environment without exposing their values.
- Check application logs for upstream timeouts, parsing failures, database errors and rate limiting.
- Check that the worker endpoint returns successfully and is not repeatedly timing out.
- Do not manually mark jobs complete to clear a backlog.

### Expired leases appear
- A lease may expire if a worker stopped or exceeded its lease duration. The next claim can reclaim eligible work.
- Check worker execution durations and server logs.
- A stale worker must not complete a reclaimed job; the database lease token is the fencing control.
- A small transient count can occur during worker restarts. Investigate persistent or growing counts.

### Dead-letter count is non-zero
- Inspect the corresponding queue row's safe error, attempt count and index payload using an approved service-role database session.
- Determine whether the cause is a permanent source-record problem, source outage, parser regression or configuration issue.
- Fix the underlying issue before replaying. Re-enqueue the affected index record through the supported discovery path or an approved operator procedure.
- Preserve the job's diagnostic history. Do not bulk-reset dead jobs without reviewing their cause.

### Source shows stale or failed
- Inspect the corresponding scheduled scan run and application logs.
- Check source availability, response format changes, pagination and rate limits.
- Treat each source independently. Do not infer source health from MANePS queue counts.

## Database and deployment controls

- Queue migrations are versioned under `supabase/migrations/`. Review migration contents and run the repository's local Supabase integration suite before considering a production migration.
- Never run a production migration, backfill, queue reset or destructive SQL as an incident shortcut.
- The Render deploy job is gated by the repository CI workflow and an explicit commit message prefix `APPROVED DEPLOY: ` on `main`. A normal feature-branch merge does not deploy production.
- Before a production deploy, verify CI, migration compatibility, environment configuration and rollback approach. Obtain explicit production approval.
- The PostgreSQL queue integration test refuses non-local Supabase URLs and should be run against a local Supabase instance with the repository's integration-test command.

## Escalation record

For each incident, record:
- UTC timestamp and affected source/workflow.
- Latest discovery and worker run IDs and outcomes.
- Queue counts and oldest pending age at detection.
- Relevant redacted application error messages.
- Actions taken, reviewer/approver and outcome.

Never include `CRON_SECRET`, Supabase service-role keys, access tokens or raw personal data in the incident record.
