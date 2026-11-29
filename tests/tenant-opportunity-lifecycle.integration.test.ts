import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const databaseUrl = process.env.SUPABASE_DB_URL || process.env.DB_URL;

test('local Supabase enforces two-tenant opportunity lifecycle isolation', {
  skip: !databaseUrl ? 'Set SUPABASE_DB_URL to a disposable local Supabase database.' : false,
}, () => {
  const parsed = new URL(databaseUrl!);
  assert.ok(
    ['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname),
    'Lifecycle integration tests refuse non-local database URLs.',
  );
  const sqlPath = fileURLToPath(new URL('../supabase/tests/phase2c_tenant_opportunity_lifecycle.sql', import.meta.url));
  const output = execFileSync('psql', [databaseUrl!, '-v', 'ON_ERROR_STOP=1', '-f', sqlPath], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  assert.match(output, /ROLLBACK|DO/);
});
