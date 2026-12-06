# MANePS queue operations

## What runs the pipeline

BidWatch separates procurement discovery from notice-detail retrieval:

1. The opportunity scan discovers and paginates source index records.
2. MANePS records are placed in `procurement_source_jobs` using their stable OCIDs and index hashes.
3. The detail worker claims jobs with PostgreSQL row locks and a time-limited lease.
4. Successful jobs retain the fetched detail payload. Failed jobs are retried with backoff and eventually move to the dead-letter state.
5. A changed index hash requeues the notice so changed source records can be fetched again.

The database queue is durable. GitHub Actions is only the scheduler and HTTP trigger; it is not the queue.

## GitHub Actions configuration

The repository workflows are:

- `.github/workflows/maneps-detail-worker.yml`: triggers the detail worker every five minutes.
- `.github/workflows/opportunity-scan.yml`: triggers procurement discovery every 30 minutes.

Configure these repository Actions secrets before enabling the schedules:

- `BIDWATCH_URL`: the base URL of the deployed BidWatch API, without a trailing slash.
- `CRON_SECRET`: the same secret configured as `CRON_SECRET` in the BidWatch server environment.

Do not put either value in workflow files, commits, issue comments, or logs. The workflows only check that the secrets are present; they do not print their values.

**Activation constraint:** GitHub scheduled workflows run from the repository's default branch. These schedules will not become active while the workflow definitions exist only on a feature branch. Merge the reviewed workflow changes into the default branch before expecting scheduled execution. A manual workflow dispatch is also subject to GitHub's default-branch workflow availability rules.

## Operational dashboard

A platform administrator can open Administration → Queue health. The panel reports:

- Pending, processing, completed and dead-lettered job counts.
- Processing jobs with expired leases.
- Oldest pending job and most recent queue activity.
- Current MANePS discovery scan lease state.
- The latest ten job records and their last recorded error.

The endpoint is `GET /api/admin/maneps-queue` and requires an authenticated platform administrator. It is not available to ordinary organisation members.

## Operational checks

After the workflows are active:

1. Confirm both scheduled workflow runs appear in GitHub Actions.
2. Confirm the opportunity scan is completing and discovery is enqueuing MANePS records.
3. Confirm the pending count falls as the detail worker processes records.
4. Investigate a rising oldest-pending age, persistent expired leases, or dead-letter growth.
5. Review the most recent job error before retrying or changing source logic.
6. Verify that the MANePS source-health view remains current and that incomplete source snapshots are not treated as complete.

A zero pending count is not proof that the source is healthy: also inspect the last scan, worker activity, dead-letter count, and source-health status.

## Recovery guidance

- A worker interruption should be recoverable through lease expiry and a later claim. Do not manually change a job's lease token.
- A stale worker cannot complete or fail a job after another worker has reclaimed it; the current lease token is the fencing check.
- Transient fetch failures should retry automatically. Investigate repeated failures and dead-lettered jobs before changing retry limits.
- If the queue migration is absent, install it through the reviewed Supabase migration process. Do not manually create or edit queue tables in production.
- Do not delete queue rows to clear a backlog. Preserve the error and job history while diagnosing the underlying source or worker problem.

## Deployment and database safety

The queue migration is additive, but it still requires a reviewed migration and a controlled production rollout. The application workflow changes do not apply the migration or deploy the service automatically. Keep production migration and deployment approval separate from merging code.
