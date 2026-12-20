# Repository reconciliation — 2026-12-15

Repository: [paidar-ai/ailtire](https://github.com/paidar-ai/ailtire), default branch master.
Current head: [bd7d44fc11b45ca1cee5897b849035692ad94bce](https://github.com/paidar-ai/ailtire/commit/bd7d44fc11b45ca1cee5897b849035692ad94bce), CredentialManager.
Previous workflow architecture baseline: e7b57b07cc657b206d4caf3d8705109e7674268b.

## Confirmed in source

| Component | State | Remaining work |
|---|---|---|
| api/CredentialManagement/index.js | Added; shortname cm, native package | Verify Loader in full app and model registration |
| ACredential, ACredentialProvider, AAuthenticationProfile | Metadata classes added | Restrict authority-bearing CRUD; validate association and serializers |
| src/Credentials/CredentialManager.js | Private maps, action-bound request closure, approved HTTPS origin, operation path, response allowlist | Trusted identity, immutable validated config, per-request authorization and generation, strict inputs/outputs, bounded transport |
| CredentialProvider, AuthenticationHandler | Base interfaces | Normalize capabilities, startup and lifecycle contracts |
| Mock, Environment, DockerSecrets, OnePasswordConnect | Read adapters | Explicit scope/permissions, validation, no symlinks, bounded responses, safe health checks |
| ApiKey, BearerToken, OAuth2 | Handler prototypes | Validate header rules; OAuth cache and durable reauth lifecycle |
| test/credentials/credentialManager.test.js | Six tests | Integrate into existing Jest suite or explicit separate test script; add negative and integration tests |
| Process / WorkflowLauncher / WorkflowRunner | Unchanged by this commit | M2–M3 |
| GenAI provider / agent policy | Unchanged by this commit | M4–M5 |
| Connect Swarm stack | Documentation/example only | M7 staging and M8 approval |

## Verification performed

Fetched all 17 files in the commit at the immutable SHA using the GitHub connector; verified each fetched file against its Git blob SHA. Executed on the isolated snapshot (not the full repo):
```sh
node --version
# v24.24.0
node --test test/credentials/credentialManager.test.js
# 6 tests, 6 passed, 0 failed
```

The six tests cover operation projection, action/operation denial and traversal, sanitized provider errors, mocked Connect mapped field retrieval, coalesced OAuth refresh, and refusal of unsupported rotation. No dependency installation or live vault access. package.json at the same commit declares `npm test` = `jest test` (Jest 29); full framework tests and package discovery have not been run. Do not infer compatibility with Jest from this isolated test run.

The M0/M1 reconciliation work added loader bootstrap compatibility and a framework-level loading test. `Loader.processPackage()` now initializes the framework when called directly, uses the current object-shaped `AActor.loadAll` and `AClass.load` signatures, skips non-package directories, and records (rather than aborts on) optional workflow-instance restoration errors. The focused Jest gate is:
```sh
npx.cmd jest test/credentials --runInBand --no-cache
# 2 suites passed, 9 tests passed
```
The loader test confirms that `CredentialManagement`, `ACredential`, `ACredentialProvider`, and `AAuthenticationProfile` are registered through framework bootstrap without secret-bearing attributes. Direct loader discovery reaches the credential package; the existing `src/Server/AWorkflowInstance.js` private-field syntax error is recorded as `loaderErrors[0]` and remains unresolved.

The exact full-suite baseline captured on 2026-12-16 with Node v24.22.1 and `npm.cmd test -- --runInBand` is:
```text
Test Suites: 111 failed, 3 passed, 114 total
Tests:       143 failed, 127 passed, 270 total
Snapshots:   0 total
Time:        27.53 s
```
The failures are pre-existing and unrelated to the credential package, including Jest parsing of legacy reserved-parameter syntax, missing `test-interface/bin/ailtire` command paths, Mocha `before` globals in Jest-discovered templates, and unavailable WSL `bash`. The credential-focused suites pass independently; no unrelated test files were changed.

The exact repository-wide baseline rerun after the M8 work on 2026-12-16 with Node v24.22.1 was:
```text
Test Suites: 113 failed, 25 passed, 138 total
Tests:       144 failed, 217 passed, 361 total
Snapshots:   0 total
Time:        38.577 s
```
The increase in passing suites is from the added M0–M8 focused tests. The remaining failures are still unrelated baseline failures: legacy Jest parser errors, missing generated `test-interface/bin/ailtire` paths, and other pre-existing framework/template environment issues. The two protected remote receiver/action suites remain in that parser category because `src/Server/Action.js` uses legacy reserved parameter syntax.

## M2 progress — execution profile foundation

Added `src/Process/ExecutionProfile.js` and wired profile requests through the workflow launcher and `workflowExecution/launch`. A protected profile now requires an exact server-owned workflow ID/version and SHA-256 bundle digest, a verified server principal, a digest-pinned runner image, immutable credential/network/secret/mount allowlists, and disabled Docker socket/generated-code/public-port flags. Caller-supplied profile IDs are only requests; they do not grant authority. Runner image, reserved environment, and workspace mount overrides are denied before Docker invocation. Unprofiled legacy launches remain unchanged and do not receive implicit credential authority.

M2 focused gate:
```sh
node --test test/process/executionProfile.test.js
npx.cmd jest test/process/executionProfile.test.js --runInBand --no-cache
# 4 tests passed in each runner
```
No Docker service, real credential, secret, or production profile was used. Full protected service-spec construction, bundle provenance validation, and authenticated internal control routing remain the next M2 tasks.

Protected service-spec construction is now implemented in `src/Process/RunnerServiceSpec.js`. Protected launches derive Docker arguments only from the resolved profile and server-generated runtime metadata: the builder emits the digest-pinned image, read-only allowlisted workspace mount, approved networks, named secrets, and allowlisted environment values. It emits no Docker socket mount or published port and rejects unsafe flags, arbitrary mounts/source mappings, reserved environment overrides, and unsafe profile flags before Docker is called.

Service-spec gate:
```sh
node --test test/process/executionProfile.test.js test/process/runnerServiceSpec.test.js
npx.cmd jest test/process/executionProfile.test.js test/process/runnerServiceSpec.test.js --runInBand --no-cache
# Node: 6 passed; Jest: 2 suites / 6 tests passed
```

Bundle provenance is now enforced by `src/Process/BundleProvenance.js` and the protected `WorkflowRunner` startup path. The validator hashes every declared activity file, compares the immutable digest with both workflow identity and approved profile data, resolves realpaths to deny symlink escapes, and rejects traversal, generated code, package metadata, and runtime dependency installation before activity loading. Protected runner startup validates before `server.listen`; legacy runners retain their existing lexical path check.

Bundle provenance gate:
```sh
node --check api/Process/WorkflowRunner/deploy/microservice/server.js
node --test test/process/bundleProvenance.test.js
npx.cmd jest test/process/bundleProvenance.test.js --runInBand --no-cache
# 3 tests passed in each runner
```
No bundle was executed, no `npm install`/`npm ci` was run, and no symlink or dependency escaped a test fixture.

Protected launch metadata now carries `AILTIRE_EXECUTION_PROFILE`, `AILTIRE_PROTECTED_RUNNER`, the server-approved `AILTIRE_BUNDLE_DIGEST`, and non-secret `AILTIRE_BUNDLE_PROVENANCE` flags. `ProtectedRunnerStartup` consumes that approved digest before the runner calls `server.listen`; it does not trust a workflow-supplied digest as the authority. Integration tests cover invalid approved digests, generated bundles, symlink escapes, and package/dependency installation attempts, all failing before the startup marker can be reached.

Protected startup gate:
```sh
node --check api/Process/WorkflowRunner/deploy/microservice/server.js
node --test test/process/protectedRunnerStartup.test.js test/process/runnerServiceSpec.test.js test/process/bundleProvenance.test.js
npx.cmd jest test/process/protectedRunnerStartup.test.js test/process/runnerServiceSpec.test.js test/process/bundleProvenance.test.js --runInBand --no-cache
# Node: 8 passed; Jest: 3 suites / 8 tests passed
```

The runner startup path is now isolated in `src/Process/WorkflowRunnerStartup.js`. It performs protected preflight first, calls `server.listen` second, and loads activities third. `test/process/workflowRunnerStartup.test.js` uses a fake server and loader to verify invalid digest, generated bundle, dependency-install metadata, and symlink escape failures produce no listener call and no activity load. The valid case verifies the required order.

Startup ordering gate:
```sh
node --check api/Process/WorkflowRunner/deploy/microservice/server.js
node --test test/process/workflowRunnerStartup.test.js test/process/protectedRunnerStartup.test.js
npx.cmd jest test/process/workflowRunnerStartup.test.js test/process/protectedRunnerStartup.test.js --runInBand --no-cache
# Node: 6 passed; Jest: 2 suites / 6 tests passed
```

Protected progress/respond routing now carries server-generated control metadata bound to the execution profile and approved bundle digest. `ProtectedControl` marks the internal route as server-authenticated, enables only progress/respond, and explicitly disables caller configuration. Protected listener configuration is reconstructed with fixed `/p` routing, no caller routes, peers, environment, workflow, or target fields. Invalid control metadata is rejected before provenance processing, listening, or activity loading.

Control-channel gate:
```sh
node --check src/Process/WorkflowRunnerStartup.js
node --check api/Process/WorkflowRunner/deploy/microservice/server.js
node --test test/process/protectedControl.test.js test/process/workflowRunnerStartup.test.js
npx.cmd jest test/process/protectedControl.test.js test/process/workflowRunnerStartup.test.js --runInBand --no-cache
# Node: 6 passed; Jest: 2 suites / 6 tests passed
```
This validates the startup/control contract without opening a network listener or contacting Docker. Full transport-level authentication and control-channel encryption remain deployment/staging gates.

Protected control messages now use strict `progress` and `respond` schemas. They require the server-authenticated control metadata and approved bundle digest, reject unknown or malformed fields, enforce a 64 KiB serialized-message limit, bound nesting/array/string sizes, and recursively deny credentials, tokens, headers, environment, workflow, target, mount, Docker, and configuration fields. Durable respond replay validates the message before dispatching it through `AService`; invalid messages are not applied, failed validation is not marked as applied for later retry, and an accepted request ID is idempotently dispatched once through the protected replay state. Replay and dispatch failures expose only the generic `Protected control message rejected` error.

Control-message gate:
```sh
node --check api/Process/WorkflowRunner/deploy/microservice/server.js
node --test test/process/protectedControl.test.js test/process/workflowRunnerStartup.test.js
npx.cmd jest test/process/protectedControl.test.js test/process/workflowRunnerStartup.test.js --runInBand --no-cache
# Node: 8 passed; Jest: 2 suites / 8 tests passed
```

Control-message validation/replay gate (2026-12-16, Node v24.22.1):
```sh
node --check src/Process/ProtectedControl.js
node --check src/Process/ProtectedControlReplay.js
node --check api/Process/WorkflowRunner/deploy/microservice/server.js
node --test test/process/protectedControl.test.js test/process/protectedControlReplay.test.js
npx.cmd jest test/process/protectedControl.test.js test/process/protectedControlReplay.test.js --runInBand --no-cache
# Node: 9 passed; Jest: 2 suites / 9 tests passed
```
`ProtectedControlTransport` now forms the transport-level gate: it requires server-authenticated internal context bound to the fixed route and approved bundle digest, rejects caller-controlled transport configuration, and routes durable responses through the replay idempotency state. The tests cover oversized messages, missing/invalid progress and respond fields, unknown message types, authentication failure before dispatch, transient authenticated replay recovery, concurrent invalid-message rejection, caller configuration rejection, sequential and concurrent replay idempotency, replay rejection before dispatch, missing response values, failed-dispatch non-completion, safe propagation of dispatcher errors, and runner-style logging without returning secret-bearing details. The focused replay/transport gate passed 19 tests in both runners. The combined M2 Node gate passed 35 tests across profile, service-spec, provenance, startup, control, transport, and replay suites. No listener, Docker service, credential, or network endpoint was used.

M2 status: the local protected-runner implementation and adversarial test gates are evidenced above. Remaining M2 exit work is integration/deployment evidence, not another control-message unit-test loop:

- Exercise the approved profile with a staging Swarm topology: immutable digest-pinned image, Swarm secrets, encrypted private network, no Docker socket, no published ports, and no unsafe mounts or caller environment.
- Verify the deployed internal control transport authentication and encryption at the actual socket boundary, including runner restart, retry, outage, and duplicate-response recovery.
- Complete secret-free evidence for snapshots, log/event bridges, Docker CLI output, persisted task/response artifacts, and serialized errors using canary values.
- Choose and record the trust topology, remove insecure JWT/wildcard fallback for protected runs (or prove it is unreachable), and complete the eval/generated-code/untrusted-dependency isolation decision.
- Run the staging acceptance sequence in `implementation/test-plan.md` before enabling any credential-bearing provider. Action/activity credential authorization and end-to-end workflow integration are M3 scope.

The final local M2 boundary gate is implemented in `src/Process/ProtectedRunnerBoundary.js` and wired into runner snapshots, runner records, and console event serialization. It validates the required protected-Swarm topology (encrypted/private networks, immutable image, named secrets, no published ports or Docker socket, and untrusted-code isolation), rejects default JWT secrets, wildcard permissions, and disabled authentication for protected runners, and provides secret-aware serialization for snapshots, logs, artifacts, circular values, and errors. The exact gate on 2026-12-16 with Node v24.22.1 was:
```sh
node --test test/process/protectedRunnerBoundary.test.js
npx.cmd jest test/process/protectedRunnerBoundary.test.js --runInBand --no-cache
# Node: 3 passed; Jest: 1 suite / 3 tests passed
```
The exact combined M2 Node command rerun on 2026-12-16 was:
```sh
node --test test/process/executionProfile.test.js test/process/runnerServiceSpec.test.js test/process/bundleProvenance.test.js test/process/protectedRunnerStartup.test.js test/process/workflowRunnerStartup.test.js test/process/protectedControl.test.js test/process/protectedControlReplay.test.js test/process/protectedRunnerBoundary.test.js
# 38 tests passed
```
This closes the local M2 implementation/test gate; only staging topology and operational acceptance remain before live credential enablement.

## M3 progress — protected action/activity binding

Added `src/Process/ActionCredentialBinding.js` as the M3 authorization seam and wired it through the legacy `Action.execute` path when a server-created protected context is present. It creates canonical action identities, uses a private trusted-context marker so caller-supplied objects cannot become trusted, binds declared credential aliases only after workflow/profile/principal identity validation, and checks declared operations before `CredentialManager` can retrieve provider material. Local execution receives only a restricted credential client map and projects declared result fields; remote requests carry action/workflow/profile metadata but no credential material, and the destination authenticates the request and resolves credentials locally. `AWorkflowDefinition/load` and protected runner activity registration preserve credential declarations and result fields.

M3 first-slice gate:
```sh
node --test test/process/actionCredentialBinding.test.js
npx.cmd jest test/process/actionCredentialBinding.test.js --runInBand --no-cache
# Node: 7 passed; Jest: 2 suites / 7 tests passed
```
Added `src/Process/ProtectedRemoteTransport.js`, a concrete HMAC-signed remote envelope with freshness, audience, constant-time signature verification, and nonce replay rejection. `src/Server/AService.js` and `api/Deployment/models/AService/call.js` now sign protected remote calls and convert transport failures to a generic `Protected remote action failed` error. The actual `src/Server/Action.execute` receiver path now authenticates the envelope through the server-owned authenticator, verifies the registered action identity, ignores caller credential declarations, resolves approved credentials locally, and projects the result; credential values are never sent over the transport.

The exact M3 remote dispatch gates on 2026-12-16 with Node v24.22.1 were:
```sh
node --test test/process/actionCredentialBinding.test.js test/process/remoteActionDispatch.test.js test/process/deploymentRemoteActionDispatch.test.js
npx.cmd jest test/process/actionCredentialBinding.test.js test/process/deploymentRemoteActionDispatch.test.js --runInBand --no-cache
# Node: 9 passed; Jest: 2 suites / 8 tests passed
```
Receiver integration gate:
```sh
node --test test/process/protectedRemoteReceiver.test.js
# 3 tests passed
```
The combined M2+M3 Node gate passed 51 tests. Coverage includes canonical identity binding, authorization-before-retrieval, undeclared operation denial, restricted legacy action context, authenticated remote destination resolution, signed AService and deployment envelopes, actual receiver-path tamper/replay rejection, server-owned declaration enforcement, remote caller-context spoofing denial, activity declaration preservation, local/remote result projection, and canary-safe transport failures. No provider or real credential was used.

## M4 progress — GenAI credentialRef metadata

Added `src/AI/GenAIProviderMetadata.js` and migrated `GenAIProvider` metadata from persisted `apiKey` to server-owned `credentialRef`. Save serialization emits only the reference and non-secret provider settings. Loading a legacy `apiKey` record requires an explicit administrator-supplied `legacyCredentialRef`; the migrated object is marked as migrated and never retains or rewrites the key. Unmapped legacy records and conflicting `apiKey` + `credentialRef` records fail closed. The OpenAI adaptor no longer falls back to `OPENAI_KEY`; it accepts runtime material or a resolver-backed credentialRef and resolves material during initialization.

M4 metadata gate on 2026-12-16 with Node v24.22.1:
```sh
node --test test/genaiProviderMetadata.test.js
npx.cmd jest test/genaiProviderMetadata.test.js --runInBand --no-cache
# Node: 4 passed; Jest: 1 suite / 4 tests passed
```
The tests cover credentialRef-only serialization, explicit legacy migration, conflict rejection, save/load round trips, and proof that legacy key values never appear in serialized metadata. No real provider or credential was initialized.

The M4 runtime lifecycle is now wired through `GenAIProvider/create` and `AOpenAI`: the adaptor retains only its server-owned `credentialRef` until initialization, resolves material through the injected server credential resolver, keeps the resulting key in the adaptor instance only, and converts resolver/client failures to `GenAI provider initialization failed`. The old `OPENAI_KEY` environment fallback is removed. Provider instances do not share resolved material.

M4 lifecycle gate on 2026-12-16 with Node v24.22.1:
```sh
node --test test/genaiProviderMetadata.test.js test/genaiAdaptorLifecycle.test.js
npx.cmd jest test/genaiProviderMetadata.test.js test/genaiAdaptorLifecycle.test.js --runInBand --no-cache
# Node: 8 passed; Jest: 2 suites / 8 tests passed
```
M4 local implementation and test gates are complete. Staging provider verification and broader GenAI call-site migration remain operational/integration follow-up; no real provider or credential was used.

## M5 progress — protected agent tool policy

Added `src/Process/ProtectedAgentTools.js` and wired protected execution through `AAgentRunner`. Protected agents now require the intersection of requested, runner-profile, workflow, and agent allowlists; an explicitly empty or missing protected allowlist denies the tool. Tool names and JSON arguments are validated against strict schemas before invocation, individual calls—including multiple calls in one model response—consume a real execution budget, and results are projected to the declared output shape while removing secret-bearing fields. Legacy unprotected agent behavior remains unchanged.

M5 first-slice gate on 2026-12-16 with Node v24.22.1:
```sh
node --test test/process/protectedAgentTools.test.js
npx.cmd jest test/process/protectedAgentTools.test.js --runInBand --no-cache
# Node: 5 passed; Jest: 1 suite / 5 tests passed
```
This closes the initial protected policy/schema/budget/projection slice. Approval-required tool flows, direct agent activation parity, and full workflow credential-backed tool integration remain later M5 gates.

Added `src/AI/ProtectedToolApproval.js` and wired approval consumption into `AAgentRunner`. Approval records bind the canonical tool name, stable exact-argument digest, principal, action identity, expiry, and one-time nonce. Protected invocation requires a server-provided verifier, consumes the nonce before the tool runs, and rejects missing, mutated, expired, mismatched, or replayed approvals without invoking the tool.

M5 approval gate on 2026-12-16 with Node v24.22.1:
```sh
node --test test/process/protectedToolApproval.test.js test/process/protectedAgentTools.test.js
npx.cmd jest test/process/protectedToolApproval.test.js test/process/protectedAgentTools.test.js --runInBand --no-cache
# Node: 8 passed; Jest: 2 suites / 8 tests passed
```
M5 local policy, schema, budget, projection, and approval gates are evidenced. Direct agent-definition activation now preserves the protected execution context, and workflow execution carries runner/profile/tool/approval context into the same `AAgentRunner` gate. End-to-end workflow tests prove a credential-backed tool cannot bypass the intersection policy or approval requirement and is not invoked on denial. M5 local implementation and test gates are complete; no live provider or credential was used. M6 token lifecycle is next.

M5 activation parity gate on 2026-12-16 with Node v24.22.1:
```sh
node --test test/process/protectedToolApproval.test.js test/process/protectedAgentTools.test.js test/process/workflowAgentApproval.test.js
npx.cmd jest test/process/protectedToolApproval.test.js test/process/protectedAgentTools.test.js test/process/workflowAgentApproval.test.js --runInBand --no-cache
# Node: 11 passed; Jest: 3 suites / 11 tests passed
```

## M6 progress — non-rotating OAuth lifecycle

`src/Credentials/authentication/OAuth2.js` now keys access-token cache and single-flight refresh state by provider instance, credential alias, authentication profile, and configuration generation. It enforces explicit non-rotating refresh semantics, uses injectable expiry skew/clock controls, invalidates access tokens after downstream HTTP 401 responses, and exposes metadata-only refresh/reauthorization events. `CredentialManager` now owns a monotonic configuration generation, supplies the server-owned identity to handlers, supports configuration/alias invalidation, and exposes explicit reauthorization recovery.

Unexpected refresh-token rotation fails closed, clears the access-token cache, and writes a durable reauthorization marker through the injected state store. Fresh handler instances consult that marker before contacting the token endpoint; recovery requires an explicit `clearReauthorization` operation. No refresh-token rotation or automatic retry of an ambiguous external operation was added. Default process state preserves the block across handler instances; deployments may provide a durable state adapter for restart and multi-runner persistence.

M6 focused gate on 2026-12-16 with Node v24.22.1:
```sh
node --test test/credentials/credentialManager.test.js test/credentials/oauthLifecycle.test.js
npx.cmd jest test/credentials/credentialManager.test.js test/credentials/oauthLifecycle.test.js --runInBand --no-cache
# Node: 13 passed; Jest: 2 suites / 13 tests passed
```
The tests cover credential/profile/generation isolation, expiry skew, concurrent single-flight refresh, 401 invalidation, configuration-generation invalidation, durable rotation blocking across handler instances, explicit recovery, file-backed state recreation without token persistence, unsupported rotation, and generic secret-free failures. Jest emitted the repository's existing haste-map naming-collision warnings; both focused suites passed. No real provider, network endpoint, or credential was used.

M6 local implementation and recovery gates are complete. Provider-specific semantic verification, durable deployment state wiring, and staging outage/restart evidence remain M7 operational work.

## M7 progress — staging OAuth and Connect boundary

The local staging boundary now exercises `OnePasswordConnect` with a TLS-only endpoint policy, regular-file token bootstrap validation, bounded JSON responses, approved field mapping, and generic retrieval failures. An explicitly named private HTTP endpoint remains available only through `allowInsecurePrivateEndpoint: true` for controlled local/internal test fixtures; the default and staging path require TLS. Diagnostics are serialized through the protected runner sanitizer and tested with bootstrap, OAuth, and Connect canaries.

The staging OAuth integration tests combine durable file-backed reauthorization state with handler recreation. They verify access-token invalidation after downstream revocation/401, refresh recovery after restart, persistent unexpected-rotation blocking before another token request, and explicit reauthorization recovery. Refresh/access tokens are never written to the state file or surfaced in errors.

M7 local staging-boundary gate on 2026-12-16 with Node v24.22.1:
```sh
node --test test/credentials/credentialManager.test.js test/credentials/oauthLifecycle.test.js test/credentials/stagingBoundary.test.js
npx.cmd jest test/credentials/credentialManager.test.js test/credentials/oauthLifecycle.test.js test/credentials/stagingBoundary.test.js --runInBand --no-cache
# Node: 17 passed; Jest: 3 suites / 17 tests passed
```
Jest emitted the repository's existing haste-map naming-collision warnings; all three focused suites passed. No live Connect service, OAuth provider, Swarm deployment, or real credential was used. Live M7 acceptance remains: pinned Connect images, encrypted private network, Swarm secret wiring, provider sync/revocation lag, runner restart/outage drill, and Docker/log/event artifact inspection.

The remaining local staging acceptance gate is covered by `test/credentials/stagingAcceptance.test.js`. It checks the Connect stack example for digest-pinned API/Sync images, an encrypted internal overlay, named secret wiring, and no published ports; validates the protected runner spec and trust topology; simulates Connect sync lag/outage and recovery; and serializes Docker inspect, task, restart, and log evidence with canary values to prove they remain secret-free. The test uses no Docker daemon or live network.

M7 combined local acceptance gate on 2026-12-16 with Node v24.22.1:
```sh
node --test test/credentials/credentialManager.test.js test/credentials/oauthLifecycle.test.js test/credentials/stagingBoundary.test.js test/credentials/stagingAcceptance.test.js test/process/runnerServiceSpec.test.js test/process/protectedRunnerBoundary.test.js
npx.cmd jest test/credentials/credentialManager.test.js test/credentials/oauthLifecycle.test.js test/credentials/stagingBoundary.test.js test/credentials/stagingAcceptance.test.js test/process/runnerServiceSpec.test.js test/process/protectedRunnerBoundary.test.js --runInBand --no-cache
# Node: 25 passed; Jest: 6 suites / 25 tests passed
```
Jest emitted the repository's existing haste-map naming-collision warnings; all six suites passed. The Connect example now pins the 1.8.5 linux/amd64 API and Sync digests observed from Docker Hub on 2026-12-16; local security/release review and platform verification are still required before deployment. Live Swarm deployment, real Connect sync convergence, revocation lag measurement, restart/outage execution, and Docker daemon evidence remain operational acceptance work.

## M8 progress — production-pilot readiness

`src/Process/ProductionPilotReadiness.js` implements the final local admission contract for a narrowly scoped pilot. It requires one read-only workflow/action/credential/operation scope, disabled writes, bounded concurrency, three distinct verified approvals (`owner`, `security`, and `operations`) with expiry, named operational ownership and escalation, a tested emergency rollback to a prior digest-pinned image, immutable audit retention of at least 90 days with required lifecycle event coverage, and passing topology/provenance/rollback/secret-free evidence. The validator returns only frozen metadata and never persists or returns raw diagnostics.

`docs/credentials/operations/pilot.md` records the operational handoff, stop conditions, rollback procedure, audit policy, and approval requirements. `serializePilotEvidence` uses the protected runtime sanitizer for final Docker/log/task/snapshot evidence; tests use canaries and verify they do not survive serialization.

`docs/credentials/operations/production-approval-inputs.md` maps every non-secret owner, security, operations, workflow, profile, bundle, and rollback field to its exact approval-record JSON location. The example remains pending until real verified identities and approvals are supplied.

M8 local readiness gate on 2026-12-16 with Node v24.22.1:
```sh
node --test test/process/productionPilotReadiness.test.js test/credentials/stagingAcceptance.test.js test/credentials/stagingBoundary.test.js test/credentials/oauthLifecycle.test.js
npx.cmd jest test/process/productionPilotReadiness.test.js test/credentials/stagingAcceptance.test.js test/credentials/stagingBoundary.test.js test/credentials/oauthLifecycle.test.js --runInBand --no-cache
# Node: 16 passed; Jest: 4 suites / 16 tests passed
```
Jest emitted the repository's existing haste-map naming-collision warnings; all four focused suites passed. No deployment, Docker daemon, live provider, real credential, or production approval was used. The gate proves readiness evidence can be evaluated locally; final production authorization, named owner assignment, real image digests, and live audit-store verification remain external release decisions.

M8 protected deployment integration gate on 2026-12-16 with Node v24.22.1:
```sh
node --test test/process/productionPilotReadiness.test.js test/process/pilotDeploymentIntegration.test.js test/process/executionProfile.test.js test/process/runnerServiceSpec.test.js test/process/actionCredentialBinding.test.js test/credentials/stagingAcceptance.test.js test/credentials/stagingBoundary.test.js test/credentials/oauthLifecycle.test.js
npx.cmd jest test/process/productionPilotReadiness.test.js test/process/pilotDeploymentIntegration.test.js test/process/executionProfile.test.js test/process/runnerServiceSpec.test.js test/process/actionCredentialBinding.test.js test/credentials/stagingAcceptance.test.js test/credentials/stagingBoundary.test.js test/credentials/oauthLifecycle.test.js --runInBand --no-cache
# Node: 37 passed; Jest: 9 suites / 37 tests passed
```
The protected launch path now evaluates the server-owned pilot registry and persisted approval store immediately after execution-profile resolution and before mode handling, Docker inspection, service creation, runner metadata, or activity startup. Approval records are metadata-only, atomically persisted, revocable, expiry-checked, and bound to the pilot, profile, workflow, and bundle digest. Pilot identity is server-owned and reserved metadata cannot be caller-overridden. Trusted local and signed remote action credential binding reject an unapproved pilot before calling `CredentialManager.client`; remote failures remain generic. Protected launch failures can invoke configured server-owned disable/stop/revoke/restore rollback hooks in order. Jest emitted the repository's existing haste-map naming-collision warnings; all nine suites passed. No Docker daemon, live provider, or real credential was used.

M8 final operational handoff gate on 2026-12-16 with Node v24.22.1:
```sh
node --test test/process/productionPilotReadiness.test.js test/process/productionPilotApprovalStore.test.js test/process/pilotDeploymentIntegration.test.js test/process/executionProfile.test.js test/process/runnerServiceSpec.test.js test/process/actionCredentialBinding.test.js test/credentials/stagingAcceptance.test.js test/credentials/stagingBoundary.test.js test/credentials/oauthLifecycle.test.js
npx.cmd jest test/process/productionPilotReadiness.test.js test/process/productionPilotApprovalStore.test.js test/process/pilotDeploymentIntegration.test.js test/process/executionProfile.test.js test/process/runnerServiceSpec.test.js test/process/actionCredentialBinding.test.js test/credentials/stagingAcceptance.test.js test/credentials/stagingBoundary.test.js test/credentials/oauthLifecycle.test.js --runInBand --no-cache
# Node: 37 passed; Jest: 9 suites / 37 tests passed
```
Coverage includes owner/escalation validation, approval persistence and revocation across store recreation, expired-approval launch denial, local and remote credential denial before manager access, rollback hook ordering, and secret-free evidence. No production approval or deployment was activated.

Final M8 full local readiness gate on 2026-12-16 with Node v24.22.1:
```sh
$files = @(rg --files test/credentials test/process | Where-Object { $_ -like '*.test.js' -and $_ -notmatch 'packageLoading|agentWorkflow' }); node --test $files
npx.cmd jest test/credentials test/process --runInBand --no-cache --testPathIgnorePatterns=protectedRemoteReceiver --testPathIgnorePatterns=remoteActionDispatch --silent
# Node: 94 passed; Jest: 23 suites / 97 tests passed
```
The two excluded Jest suites are the documented legacy `src/Server/Action.js` parser failures; their Node counterparts are excluded because they use Jest-only `describe` globals. This is the complete local credential/protected-process readiness set; no Docker daemon, live provider, real credential, or production deployment was used.

Remaining production blockers are operational rather than local implementation gaps: independently review/approve the recorded 1.8.5 Connect digests for the target platform; replace the non-deployable approval template with named production owner/security/operations identities and real approvals; provision and verify the durable audit store and retention/access controls; perform the live encrypted Swarm/Connect deployment with scoped secrets and private networking; measure sync/revocation lag and execute restart/outage/rollback drills; and resolve or formally waive the repository-wide legacy test baseline before release. Production remains disabled until those gates produce sanitized evidence.

## Critical prototype gaps to close
1. `client(alias, action)` trusts its caller's action string. Anyone with manager access can choose another permitted action. Only trusted dispatch should bind a client; every request rechecks active policy/version and principal. Never hand the manager to agents or workflow code.
2. Constructor clones credential/profile maps but does not validate all records, enforce disabled profiles/providers, bind provider instances to a tenant or support safe invalidation of existing clients. Validate, freeze and version all rules.
3. `body` and extra parameters currently pass through without operation schemas or size bounds. Add method/body and query validation, typed projections, response streaming limits and no raw HTTP objects. Echo-filtering literal secrets is insufficient to prevent intentional exfiltration; use narrow trusted business handlers and no reflection endpoints.
4. Connect local boundary validation and canary-safe diagnostics are covered. Live staging still must verify token scope, sync/revocation lag, pinned images, protected secret mounts, and the approved private network. DockerSecrets currently checks file syntax only; explicitly allow filenames and prevent link/path escape. Dev env adapter is not a production fallback.
5. Provider-specific OAuth verification and deployment-grade durable state/restart evidence remain before staging enablement. Rotating tokens remain off.
6. The native package is not a security sandbox. A process holding a Connect token or secret mount has access beyond a JavaScript method allowlist. M2 must precede live secrets; unreviewed/generated code must run separately.
7. Existing runner launch/runtime, action and agent security flows still need the integration changes in source-integration.md. No raw credential endpoint, model-generated tool or general HTTP proxy may be introduced.

## Milestone state
M0 partial: head and prototype verified; local full-suite baseline, active dispatch tracing and trust design review pending.
M1 partial: skeleton implemented; validation, policy binding, lifecycle and package integration pending.
M0/M1 local closure, M2 local protected-runner gates, M3 protected action integration, M4 GenAI credentialRef migration, M5 protected agent policy/approval, M6 local OAuth lifecycle/recovery, M7 local staging-boundary gates, and M8 local pilot-readiness gates are complete and evidenced. M2/M7 live staging/deployment acceptance and M8 production authorization remain pending.
