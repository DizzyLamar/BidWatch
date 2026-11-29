# Phase 2C: tenant-specific matching and lifecycle design

**Status:** Implemented in the Phase 2C stack; production rollout remains gated
**Baseline:** Phase 2A canonical schema and Phase 2B local-only migration tooling
**Depends on:** PR #16 shadow comparison and isolated reconciliation
**Scope:** Define how a canonical procurement opportunity becomes an organisation-specific match and how that organisation manages its pursuit.

## 1. Objective and boundaries

Phase 2C separates three decisions that must not be conflated:

1. **Canonical identity:** whether source observations describe the same external procurement notice. This is platform-level and governed by source provenance and reviewed match links.
2. **Tenant relevance:** whether a canonical notice fits one organisation's capabilities and preferences. This is computed independently for each organisation.
3. **Pursuit lifecycle:** what that organisation chooses to do with the notice. This is a tenant-owned decision and must never be inferred from another tenant's state.

This proposal does not enable production reads or writes, change the current legacy UI, run a migration/backfill, change Supabase Data API exposure, or introduce browser access to the service-role-only tables.

## 2. Existing implementation to reuse

- The Phase 2A schema already has `organisation_opportunities`, unique by `(organisation_id, canonical_opportunity_id)`, with state, fit, score, classifier version, matched categories/terms, reason, owner, dismissal timestamp and converted tender reference.
- Allowed lifecycle values are `new`, `watching`, `qualifying`, `pursuing`, `dismissed`, and `converted`.
- `backend/opportunity-discovery.ts` currently exposes a deterministic `classifyTender` classifier (rules-v2) with the categories Software & Development, Cybersecurity, IT Infrastructure, ICT Hardware, IT Support, Telecommunications, Data & Analytics, Digital Services and Consulting.
- `backend/procurement-repository.ts` currently provides tenant-scoped read-only queries. It deliberately exposes no mutation methods.
- Phase 2B seeds one canonical opportunity per legacy source observation. That is a safe migration baseline, not cross-source canonical matching.

The existing classifier is a reusable baseline for extracted evidence, not yet a tenant profile engine. Do not silently change its current behaviour or claim its hard-coded categories are tenant-specific.

## 3. Tenant matching profile

### 3.1 Proposed profile ownership

Introduce a tenant-owned profile with one active version per organisation and immutable version history. The active profile must be selected from the verified request scope; callers must never choose an arbitrary organisation ID.

Proposed profile fields:

| Field | Purpose |
|---|---|
| `profile_version` | Monotonic version used to explain and reproduce match results |
| `capability_categories` | Existing controlled category taxonomy |
| `capability_terms` | Organisation-specific skills, products, services and delivery terms |
| `excluded_categories` | Categories the organisation does not pursue |
| `excluded_terms` | Explicit negative terms and disqualifiers |
| `preferred_buyers` | Optional preferred procuring entities/authority names |
| `excluded_buyers` | Optional buyer exclusions |
| `geographies` | Supported delivery locations/regions; unknown geography is not an automatic rejection |
| `delivery_modes` | Direct delivery, consortium/partner, subcontracting, reseller, or advisory |
| `minimum_relevance_score` | Explicit threshold, bounded 0–100 |
| `partner_interest` | Whether partner-only opportunities should be surfaced |

Empty preferences mean “no preference”, not “match nothing”. Exclusions are explicit and take precedence over positive category/term signals. Profile edits create a new version; previous versions remain inspectable so a prior classification can be reproduced.

### 3.2 Classification result

Persist only explainable, bounded outputs on `organisation_opportunities`:

- `fit_level`: direct, partner, peripheral, or null when insufficient evidence exists.
- `relevance_score`: 0–100, never represented as a probability.
- `classification_version`: classifier code version plus profile version.
- `matched_categories` and `matched_terms`: evidence actually found in canonical fields/source observations.
- `classification_reason`: concise, deterministic explanation including material exclusions or missing evidence.

Do not use fuzzy title similarity as a final relevance decision. Do not infer capability from an organisation name. Avoid sending raw source payloads or private profile details to other tenants.

### 3.3 Conservative decision rules

1. Evaluate only canonical fields and approved extracted observation fields; do not expose or use raw payload JSON in tenant APIs.
2. Reuse the existing rules-v2 taxonomy as a baseline, then apply the tenant's positive preferences and explicit exclusions.
3. A hard exclusion prevents automatic inclusion even when positive terms also match; return a reason code for the exclusion.
4. Buyer and geography preferences are modifiers, not identity signals. Missing values remain unknown rather than being fabricated.
5. Partner-only matches require `partner_interest = true` and must be labelled partner, never direct.
6. A notice below the configured threshold is not automatically inserted into the active pursuit list. Keep the decision explainable for diagnostics.
7. Every result is scoped to one organisation. The same canonical opportunity can be direct for A, partner for B, and excluded for C.

## 4. Lifecycle ownership and transition rules

The `organisation_opportunities.state` field is an organisation's manual workflow decision. Reclassification must never silently reset it.

| Current state | Permitted user action | Notes |
|---|---|---|
| new | watching, qualifying, pursuing, dismissed | Default state for a newly matched opportunity |
| watching | qualifying, pursuing, dismissed, new | New is an explicit return-to-inbox action |
| qualifying | watching, pursuing, dismissed | Qualification can be paused or rejected |
| pursuing | qualifying, watching, dismissed, converted | Conversion requires a valid same-organisation tender |
| dismissed | new | Explicit restore only; background matching must not resurrect it |
| converted | none by default | Terminal unless a separately audited correction workflow is approved |

Rules:
- Validate transitions server-side using the current persisted state; never trust a client-supplied current state.
- Set `dismissed_at` only while state is dismissed; clear it when explicitly restored.
- Set `converted_tender_id` only after verifying the target tender belongs to the active organisation. Do not treat a legacy import ID as a valid FK without explicit mapping.
- Repeated scan or reclassification may update classification evidence, but must preserve state, owner, dismissal, conversion and private pursuit data.
- If a new canonical record is merged into an existing canonical record, do not silently transfer tenant decisions. Require an auditable mapping and collision policy.
- A split must not duplicate or discard a tenant's decision. Require explicit operator review of which resulting canonical record receives the existing pursuit.

## 5. Auditability

Add an append-only tenant event record for meaningful changes, separate from platform-global `canonical_opportunity_events`.

Proposed event fields:
- `id`, `organisation_id`, `organisation_opportunity_id`
- `event_type` (created, classified, profile_reclassified, state_changed, owner_changed, dismissed, restored, converted, canonical_reassigned)
- `actor_user_id` (nullable only for a recorded system actor)
- `from_state`, `to_state`
- `profile_version`, `classifier_version`
- `reason_code`, safe `details` JSON object
- `created_at`

Do not copy internal notes, qualification answers, documents or other sensitive pursuit content into generic event JSON. Audit payloads should be allowlisted and bounded.

## 6. API and repository boundaries

Implement tenant-scoped methods in a dedicated write repository; do not add mutations to the existing read-only repository until the transaction and authorization design is reviewed.

Proposed service operations:
- Read active profile and profile history for the verified organisation.
- Create/update profile through validation, version increment and audit event.
- Reclassify a bounded page of canonical opportunities for the active organisation.
- Create missing tenant opportunity rows without overwriting existing lifecycle state.
- Update classification fields without changing manual pursuit fields.
- Apply a validated lifecycle transition with owner-membership and tender-ownership checks.
- Read tenant events only after proving the parent pursuit belongs to the active organisation.

All writes should be transactional (RPC or equivalent database transaction boundary) where multiple rows must remain consistent. Every tenant query must explicitly filter by the verified `organisation_id`, even with RLS enabled and service-role access. Do not expose direct browser Data API grants.

## 7. Reclassification and idempotency

- A profile version change schedules or enables bounded reclassification; it does not reset pursuit state.
- Re-running the same classifier/profile version against unchanged evidence must produce the same output.
- A classification write should be skipped when the persisted evidence/version is unchanged.
- Use keyset pagination with a stable immutable ordering for batch work.
- Reclassification must be resumable and report processed, unchanged, created, updated, excluded and failed counts.
- Avoid a global scan for every tenant request. Use a bounded job or explicit user-triggered refresh with rate limits.

## 8. Required tests

### Profile and classifier
- Empty profile does not exclude all opportunities.
- Explicit excluded category/term overrides positive signals.
- Unknown buyer/geography is not treated as a negative match.
- Partner-only opportunity is hidden/labelled correctly when partner interest is disabled/enabled.
- Same canonical opportunity yields independent classifications for two organisations.
- Profile version changes are reproducible and do not rewrite earlier audit evidence.

### Lifecycle
- Every allowed transition succeeds; every disallowed transition fails.
- Dismissed remains dismissed after rescans and profile reclassification.
- Explicit restore clears dismissal timestamp.
- Conversion rejects a tender owned by another organisation and accepts a valid same-organisation tender.
- Reclassification does not change state, owner, dismissal, conversion or private notes.
- Canonical merge/split cannot silently duplicate or lose a tenant pursuit.

### Isolation and operations
- Cross-tenant list, known-ID read, update and event access fail.
- A user with memberships in two organisations is scoped to the active verified organisation only.
- Service-role queries retain explicit tenant predicates.
- Reclassification pagination is stable under concurrent inserts.
- Integration tests run only against a local/isolated Supabase database.
- Existing legacy routes/UI remain unchanged until the shadow comparison and rollout gates pass.

## 9. Delivery sequence and gates

**2C.1 — Design and profile contract (this document)**
- Review category/profile fields, lifecycle transitions, audit event model and operator responsibilities.
- No schema or runtime changes.

**2C.2 — Pure classifier and profile tests**
- Extract/test a deterministic tenant matcher without database writes.
- Prove exclusion precedence, explainability and cross-tenant independence using fixtures.
- No production data or API cutover.

**2C.3 — Local-only repository and lifecycle service**
- Add local integration tests, tenant-scoped writes, audit events and transactional transitions.
- Keep feature disabled by default.

**2C.4 — Shadow matching**
- Compare tenant-specific results with the existing legacy view using aggregate-only reports.
- Resolve differences before any UI read switch.

**2C.5 — Controlled UI integration**
- Enable only in isolated staging after CI, security review and reconciliation.
- Production remains blocked pending verified recovery, approved data handling and explicit release approval.

## 10. Explicit non-goals

- No cross-source fuzzy auto-merge in this work.
- No AI-generated relevance decisions.
- No production migration, backfill, export, deployment, Storage operation, Data API exposure change, or read/write cutover.
- No automatic conversion into bids/tenders.
- No transfer of one tenant's notes, owner, qualification or lifecycle to another tenant.
- No new organisation onboarding until the tenant profile and support boundaries are tested.


## 11. Implemented lifecycle service

The Phase 2C implementation is tracked in PR #19 and adds:

- `backend/tenant-opportunity-matcher.ts`: pure, bounded tenant matching over the existing baseline classification.
- `backend/tenant-opportunity-lifecycle.ts`: tenant-scoped service; organisation scope and actor identity are injected from verified request context.
- `supabase/migrations/20261129033000_phase2c_tenant_opportunity_lifecycle.sql`: backend-only audit table, composite tenant/parent key, append-only trigger, and atomic `manage_organisation_opportunity` RPC.
- `tests/tenant-opportunity-lifecycle.test.ts`: service input validation and tenant-scope unit tests.
- `supabase/tests/phase2c_tenant_opportunity_lifecycle.sql`: rollback-only two-tenant database integration scenario.

The RPC is security-invoker and executable only by `service_role`. It verifies active organisation membership and organisation status, scopes every opportunity lookup by organisation, preserves lifecycle fields during classification updates, validates same-organisation tender ownership before conversion, and writes the audit event in the same transaction as the state mutation.

### Local verification

After starting the local Supabase stack and applying migrations locally:

```bash
eval "$(npx supabase status -o env)"
npm run typecheck
npm test
npm run test:integration
```

The lifecycle SQL test reads the local CLI `DB_URL` (or `SUPABASE_DB_URL`), rejects non-loopback database hosts, and wraps all fixture writes in a transaction that is rolled back. It must not be pointed at a hosted project.

This implementation does not enable production reads/writes, perform a backfill, alter Data API exposure, or switch the active UI.


## 12. API and UI integration

The backend now exposes authenticated organisation-scoped routes:

- `GET /api/opportunities/pursuits` — bounded tenant-only pursuit listing.
- `GET /api/opportunities/:legacyId/lifecycle` — resolves a tenant-owned legacy discovery record to its safe legacy canonical key and returns only that organisation's pursuit.
- `POST /api/opportunities/legacy/:legacyId/pursuit` — creates the tenant pursuit using classification stored on the tenant-owned discovery record; clients cannot supply a tenant or actor.
- `PATCH /api/opportunities/:id/classification` — updates only classification fields.
- `PATCH /api/opportunities/:id/state` — applies a validated transition and optional same-tenant tender conversion.
- `GET /api/opportunities/:id/events` — returns a bounded, tenant-filtered event history.

All routes use the existing authenticated user, selected active organisation and permission middleware. The lifecycle service additionally verifies the request scope and permission before using the server-side Supabase client. Cross-tenant known-ID updates return not found; cross-tenant tender conversion is forbidden.

The discovery detail now contains an organisation workflow panel for canonicalised records, with track, watch, qualify, pursue, dismiss, restore, convert-to-existing-tender and decision-history actions. A separate organisation pipeline shows the active tenant's tracked pursuits. Records without a safe canonical identity remain untrackable in this panel; the UI does not invent or fuzzy-merge canonical identities.

### Verification scenarios added

- Real authenticated HTTP requests create independent pursuit rows for two organisations against one canonical opportunity.
- A tenant cannot list or mutate another tenant's pursuit.
- Classification updates preserve lifecycle state.
- A tenant cannot convert to another organisation's tender; a same-organisation tender succeeds.
- Dismissal and restoration clear the dismissal timestamp.
- Audit history is visible only within its owning organisation and cannot be updated.
- Legacy discovery-to-canonical mapping is deterministic and tenant-scoped.
- The integration test tears down its append-only fixtures only inside a disposable loopback Supabase database; it temporarily disables the append-only trigger only for fixture cleanup after immutability assertions have run.

These changes remain unmerged and un-deployed. Production migration, backfill, read/write cutover and Storage operations remain blocked pending a verified restorable backup, recovery rehearsal and explicit release approval.
## 10. Phase 2C implementation boundaries

The Phase 2C lifecycle implementation intentionally supports only authenticated, user-attributed tenant pursuit operations. Its audit table requires a non-null actor_user_id, and the lifecycle service derives that identity from verified authentication context. It does not emit automated/system-actor events; any future background lifecycle writer must first define a stable actor type and identifier and add an explicit schema/API contract for it.

Phase 2C does not implement canonical opportunity merge or split operations. No pursuit reassignment is performed. If canonical merge/split support is introduced later, it must be a separately reviewed operation with an explicit per-tenant collision-resolution workflow that preserves state, owner, conversion references and complete audit history. It must not silently rewrite tenant decisions.

Phase 2C does not implement tenant matching-profile create/update operations. Profile versioning and profile-change audit events therefore remain outside this delivery; a future profile-management feature must add an immutable actor-and-time record for profile edits independently of later reclassification events.

The event table enforces tenant ownership relationally: (organisation_id, organisation_opportunity_id) references the matching (organisation_id, id) pair on organisation_opportunities. This prevents an event for one organisation from referencing another organisation's pursuit, including service-role writes.
