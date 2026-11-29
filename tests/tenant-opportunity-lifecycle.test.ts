import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createTenantOpportunityLifecycleService } from '../backend/tenant-opportunity-lifecycle';

const organisationA = randomUUID();
const actorA = randomUUID();
const canonicalId = randomUUID();
const pursuitId = randomUUID();
const tenderId = randomUUID();

function fakeClient() {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const rows: unknown[] = [];
  const client = {
    calls,
    rows,
    async rpc(name: string, args: Record<string, unknown>) {
      calls.push({ name, args });
      return { data: { id: pursuitId, state: args.p_to_state || 'new' }, error: null };
    },
    from(table: string) {
      const query: any = {
        select(columns: string) { query.columns = columns; return query; },
        eq(key: string, value: unknown) { query.filters ||= {}; query.filters[key] = value; return query; },
        order(key: string, options: unknown) { query.orders ||= []; query.orders.push([key, options]); return query; },
        limit(value: number) { query.limitValue = value; return query; },
        then(resolve: (value: unknown) => unknown) {
          return Promise.resolve({ data: rows, error: null }).then(resolve);
        },
      };
      query.table = table;
      (client as any).lastQuery = query;
      return query;
    },
  };
  return client;
}

test('create derives tenant and actor from trusted context, not caller arguments', async () => {
  const client = fakeClient();
  const service = createTenantOpportunityLifecycleService(
    client, () => ({ kind: 'organisation', organisationId: organisationA }),
    () => actorA, () => true,
  );
  await service.create(canonicalId, { fit_level: 'direct', relevance_score: 82, matched_categories: ['Cybersecurity'] });
  assert.equal(client.calls.length, 1);
  assert.equal(client.calls[0].name, 'manage_organisation_opportunity');
  assert.equal(client.calls[0].args.p_action, 'create');
  assert.equal(client.calls[0].args.p_organisation_id, organisationA);
  assert.equal(client.calls[0].args.p_actor_user_id, actorA);
  assert.equal(client.calls[0].args.p_canonical_opportunity_id, canonicalId);
});

test('classification updates and lifecycle transitions are delegated to atomic RPC', async () => {
  const client = fakeClient();
  const service = createTenantOpportunityLifecycleService(
    client, () => ({ kind: 'organisation', organisationId: organisationA }),
    () => actorA, () => true,
  );
  await service.updateClassification(pursuitId, { relevance_score: 65 });
  await service.transition(pursuitId, 'dismissed', { reason: 'Outside delivery capability' });
  await service.transition(pursuitId, 'new', { reason: 'Reconsidered' });
  assert.deepEqual(client.calls.map(call => call.args.p_action), [
    'update_classification', 'transition', 'transition',
  ]);
  assert.equal(client.calls[1].args.p_to_state, 'dismissed');
  assert.equal(client.calls[2].args.p_to_state, 'new');
});

test('scope or actor absence blocks writes before database access', async () => {
  const client = fakeClient();
  const missingScope = createTenantOpportunityLifecycleService(client, () => null, () => actorA, () => true);
  await assert.rejects(missingScope.create(canonicalId), /verified active organisation scope/);
  const missingActor = createTenantOpportunityLifecycleService(
    client, () => ({ kind: 'organisation', organisationId: organisationA }), () => null, () => true,
  );
  await assert.rejects(missingActor.transition(pursuitId, 'watching'), /verified authenticated actor/);
  assert.equal(client.calls.length, 0);
});

test('explicit authorisation is required before accessing lifecycle data', async () => {
  const client = fakeClient();
  const service = createTenantOpportunityLifecycleService(
    client, () => ({ kind: 'organisation', organisationId: organisationA }),
    () => actorA, () => false,
  );
  await assert.rejects(service.create(canonicalId), /lifecycle permission is required/);
  assert.equal(client.calls.length, 0);
});

test('invalid IDs, lifecycle targets, and mismatched conversion arguments are rejected', async () => {
  const client = fakeClient();
  const service = createTenantOpportunityLifecycleService(
    client, () => ({ kind: 'organisation', organisationId: organisationA }), () => actorA, () => true,
  );
  await assert.rejects(service.create('not-a-uuid'), /canonical opportunity UUID/);
  await assert.rejects(service.transition(pursuitId, 'converted'), /same-organisation tender/);
  await assert.rejects(service.transition(pursuitId, 'pursuing', { tenderId }), /only be supplied when converting/);
  await assert.rejects(service.transition(pursuitId, 'invalid' as any), /Invalid target lifecycle state/);
  await assert.rejects(service.transition(pursuitId, 'dismissed', { reason: 'x'.repeat(501) }), /500 characters/);
  assert.equal(client.calls.length, 0);
});

test('classification inputs are bounded and validated', async () => {
  const client = fakeClient();
  const service = createTenantOpportunityLifecycleService(
    client, () => ({ kind: 'organisation', organisationId: organisationA }), () => actorA, () => true,
  );
  await assert.rejects(service.updateClassification(pursuitId, { relevance_score: 101 }), /between 0 and 100/);
  await assert.rejects(service.updateClassification(pursuitId, { matched_terms: Array(101).fill('term') }), /at most 100 strings/);
  await assert.rejects(service.updateClassification(pursuitId, { classification_version: 42 as any }), /version must be text/);
  await assert.rejects(service.updateClassification(pursuitId, { classification_reason: 42 as any }), /reason must be text/);
  await assert.rejects(service.transition(pursuitId, 'dismissed', { reason: 42 as any }), /reason must be text/);
  assert.equal(client.calls.length, 0);
});

test('audit reads always include the active organisation predicate and bounded limit', async () => {
  const client = fakeClient();
  const service = createTenantOpportunityLifecycleService(
    client, () => ({ kind: 'organisation', organisationId: organisationA }), () => actorA, () => true,
  );
  await service.listEvents(pursuitId, 10000);
  const query = (client as any).lastQuery;
  assert.equal(query.table, 'organisation_opportunity_events');
  assert.deepEqual(query.filters, {
    organisation_id: organisationA,
    organisation_opportunity_id: pursuitId,
  });
  assert.equal(query.limitValue, 100);
  assert.deepEqual(query.orders.map((item: unknown[]) => item[0]), ['created_at', 'id']);
});
