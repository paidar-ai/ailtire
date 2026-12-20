# Next sprint — finish foundation, then secure Process runtime

Start from verified head bd7d44f, or a later local head after reconciliation. Work in a feature branch or authorized worktree. Design tasks below are proposed source paths, not a claim they exist. Do not deploy or read real secrets.

## Task A — reconcile and test baseline (CM-001, CM-002)
- Inspect AGENTS.md, git status/diff/log, Loader and package discovery; preserve local changes.
- Confirm cm package and all three metadata classes load using full framework. Identify model CRUD exposure and prevent it from modifying trusted config.
- Reconcile Node test file with Jest discovery: choose explicit standalone script plus test exclusion or move tests to Jest conventions; keep six cases; record full baseline pass/fail.
- Document active local/remote/MCP/legacy/agent paths and exact trust topology.

Exit: local test results and loader evidence; no new failures, documented pre-existing failures.

## Task B — harden prototype (CM-003–007)
- Modify src/Credentials/CredentialManager.js and registry/bootstrap modules: validate provider/handler instances, allowed aliases, profiles, operations and required fields. Deep-freeze config; reject unknowns and disabled state.
- Define internal verified context, version/revocation guard and operation validators. Preserve prototype signature only for tests or private compatibility; no production authorization from a freeform action string.
- Harden providers, OAuth config, request constraints and safe error codes; isolate test providers. Test denied calls never contact vault.
- Add conformance and adverse input tests; establish strict request and response budgets and provider transport rules.

Exit: standalone and relevant framework tests pass; no secret-bearing runtime activated; durable reauth handling remains gate before OAuth enablement.

## Task C — execution profile resolver (CM-008)
- Proposed new src/Process/ExecutionProfile.js: resolve server-owned profile from verified workflow ID/version/digest and authorized principal; no caller-owned trust flags.
- Define profile schema and resolved value shape: runner image digest, bundle digest, permitted credentials, networks, named secret mounts, input env allowlist, allowlisted mounts, ingress/control route and restrictions.
- Call resolver in api/Process/interface/workflowExecution/launch.js and trace WorkflowLauncher/index.js inputs. Reject unknown profiles, caller overrides, unsafe environment and unauthorized bundle/image/mount changes.
- Ordinary legacy runs remain functional where safe; no implicit credential delivery to legacy profiles.
- Add test/process/executionProfile.test.js (or repo-consistent path): allowed mapping, denial, malformed config, profile spoof, forbidden override, immutable config.

Exit: profile tests pass and no protected run can bypass resolver.

## Task D — secure launcher and runner (CM-009–011)
- Separate privileged build/deployment work from credential-enabled execution. No protected runner socket, public port, arbitrary bind, unreviewed code or runtime npm installs.
- Update launch.js to construct service spec only from validated profile. Log safe metadata, not full command/env. Scope network and named secrets. Preserve authenticated progress/respond channel.
- Update api/Process/WorkflowRunner/deploy/microservice/server.js: validate bundle provenance, path root, dependencies and configuration; initialize credential registry only in approved trusted runtime; do not pass vault authority to untrusted code.
- Review api/Process/models/AWorkflowDefinition/load.js preservation of declarations; do not let workflow source grant authority. Defer actual bound client injection to M3.
- Verify AIHelper/eval and security protocol defaults cannot be reached in credential-bearing runtime; fix or isolate.
- Add service-spec and runner trust tests with fakes; no actual Docker deployment needed for unit tests. Staging later verifies actual spec.

Exit: negative security tests, ordinary workflow compatibility, clean canary artifacts, and explicit protected-runtime review. M2 gate must pass before live credentials.

## Next milestones after M2
M3 action integration and service-backed operation, M4 GenAI ref migration, M5 agent policy and approval, M6 OAuth lifecycle, M7 staging Connect, M8 narrowly scoped pilot. See build-plan.md and backlog.md. Treat each as separate reviewable task group; no auto-deployment.

## Required sprint report
For each task: commit/diff, exact changed paths, actual test commands and results, baseline failures, evidence for acceptance criteria, risk and next approved action. Describe any deviation from design. Do not claim completion from a generated implementation alone.
