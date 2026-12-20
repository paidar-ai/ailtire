# Build-out plan

Execute in order; use separate reviewable commits. Each stage must pass its tests before enabling the next trust boundary. A milestone can be split; no time guarantees. The prototype is committed at bd7d44f; M0 and M1 are partial and require the explicit gates in CURRENT-STATE.md and next-sprint.md. Do not apply the source archive again.

| Milestone | Deliverable | Dependency / exit gate |
|---|---|---|
| M0 | Baseline reconciliation, test runner and threat model | clean diff and documented active dispatch paths |
| M1 | Native package, models, registry and adapters | mock tests, package loads; no secret attributes |
| M2 | Runner profiles and security prerequisites | adversarial runner tests; no socket/port/env override; isolate eval |
| M3 | Action and activity bundle integration | protected operations fail closed across every entrypoint |
| M4 | GenAI provider migration and adapter lifecycle | serialization canary tests, no cross-agent reuse |
| M5 | Agent tool security, approval policy | intersection, schema validation, actual budget, no leaks |
| M6 | OAuth non-rotating lifecycle and recovery | verified provider semantics, single-flight, expiry/revocation tests |
| M7 | Swarm Connect staging and end-to-end workflow | staging-only canary credentials, rollback and outage drill |
| M8 | Production pilot and operational handoff | owner review, explicit deployment approval, all release gates |

## M0: Reconcile
Inspect Git state, package initialization, both AService paths, legacy workflow engine, direct model dispatch, Loader, MCP routing and runner Docker image. Inspect the committed prototype source and reconcile any later changes. Capture current test baseline; preserve unrelated failures. The previous standalone tests are Node test runner tests; reconcile with `npm test` (Jest) so discovery does not double-run or fail. Record runtime version and dependency lock. Review current source changes after pinned baseline. Establish threat model and canary testing conventions.

## M1: Foundation
Preserve the committed package index and metadata classes; validate loader discovery and framework model conventions. Use explicit registry maps for provider and authentication classes. Implement mock/environment/Docker Secrets/1Password Connect read-only adapters with transport timeouts and errors sanitized. Maintain compatibility with prototype's reference shape; no secret enumeration endpoints. Unit test provider registration, duplicate names, missing fields, disabled aliases, config validity, operation constraints and response projection. Keep write/rotation capabilities false until implemented.

## M2: Runtime boundary
Before any credential-bearing deployment, choose the trust topology (see architecture/trust-boundaries.md). Implement trusted profile resolution in launcher and carry only validated settings to runner. Use Swarm secret mounts, encrypted networks, immutable runner images and approved bundle hash/lockfile. Default no Docker socket and no published ports for credential-bearing profiles. Prevent raw caller `environment` override, unsafe bind mounts and image override. Preserve authenticated internal progress/respond paths; do not accidentally break human workflows. Remove insecure JWT defaults and wildcard fallback or demonstrate protected runtime does not rely on them. Disable or isolate eval, generated code and untrusted npm dependencies. Ensure snapshot, log bridge, Docker CLI and error serialization are secret-free. Test negative cases before loading real provider.

## M3: Action integration
Introduce optional action.credentials declarations. Resolve canonical action and authenticated trusted context once; enforce profile + actor + action + operation authorization independently of authEnabled. Attach only bound clients in ephemeral env. Preserve metadata through both workflow loaders and generated bundle wrappers; remote service resolves locally at receiving side. Implement strict schemas and result projection. Ensure no hidden raw-secret endpoints or auto-generated MCP tools. Propagate failures to workflow status; avoid blind mutation retries. Demonstrate a mock workflow action and service-backed tool share the same protection.

## M4: AI provider migration
Replace persisted apiKey with credentialRef. Review create/load/save/init/default config, generic serializers, global AI initialization, voice/image adapters and old environment fallback. Legacy migration is explicit, never writes plaintext again; rotate potentially exposed keys. Private credential resolution for approved model provider only. Cache adaptors per provider/config/credential generation; dispose on rotation/invalidation. Keep provider key out of global mutable model config, prompts and logs. Test multiple agents and provider configuration isolation.

## M5: Agent execution
Intersect all tool allowlists; distinguish explicitly empty from absent. Protected actions default deny. Use service-backed tools for credentials; direct function path must be trusted and authorized. Validate schema and canonical tool names, count individual calls (including multi-call messages), apply runtime limits, sanitize model messages and results. Approval-required tools initially fail closed; then use existing AHumanRequest with approved action/arguments hash, principal, expiry, one-time consumption and reauthorization on resume. Verify direct activation and workflow execution behave consistently.

## M6: Token lifecycle
Implement non-rotating refresh only; verify real provider behavior before enabling. Coordinate per-process single-flight and expiry. Prevent cross-profile reuse, cap cache, invalidate after revocation/config change; no automatic retry of ambiguous external writes. For multi-runner deployments use one refresh owner if required; block unsupported rotating profiles, implement durable reauthorization status and runbook. Future rotating support needs separate design and tests. Add safe lifecycle events.

## M7: Staging deployment
Deploy pinned Connect pair with shared local volume, scoped read-only token and test vault. Verify connectivity/permissions without returning values. Load approved profile into Ailtire staging runner. Test read-only business operation; then deterministic mock/staging enrollment or CRM action. Verify history, logs, event store, MCP responses, Docker inspect and workspace snapshots using unique test canaries. Test outage, token revocation, runner restart and failover/recovery. No real user records required.

## M8: Production pilot
Choose one low-risk read-only workflow (e.g. GitHub metadata or CRM lookup), then approved deterministic writes after idempotency controls. Separate vault/token by organization and environment. Document operational owner, rotation procedure, emergency stop, audit retention, rollback. Enable narrowly, review results, expand to AI tools only after acceptance. No financial writes or broad infrastructure credentials in pilot.

## Deferred evolution
Additional vault adapters, dynamic credentials, rotating refresh tokens, external credential service, mTLS/workload identity enhancements, signed integrity evidence, admin UI, MCP remote integration, storage providers and high availability. Prioritize from actual operational demand.
