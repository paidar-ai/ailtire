# Verification and release gates

No live production credentials in tests. Use unique random canary strings, mock endpoints and staging-only vault items. Assertions must check failure paths as well as successful output. All six committed standalone tests passed on Node v24.24.0 using the exact 17 committed files on 2026-12-15. This is not proof of full integration. Run standalone Node tests and repository-supported Jest tests; reconcile runner conventions. Capture actual commands, versions, pass/fail and pre-existing failures in milestone notes.

| Test family | Cases / required outcomes |
|---|---|
| Provider conformance | Mock and Connect interchangeable; two instances isolated; absent/malformed item/field, unauthorized token, timeout, malformed JSON, redirect rejected; health doesn't expose secrets |
| Config and reference safety | duplicate/unknown aliases; disabled profile; wrong adapter; invalid URL; file traversal and symlink escape; arbitrary module import rejected |
| Authorization | profile/actor/action/operation intersection; spoofed env/action/alias, disabled global auth, direct method, REST, MCP, remote and agent bypass denied before provider call |
| Request restrictions | alternate origin, scheme, redirects, invalid path/query params, unknown method/operation, extra fields, oversized body/response denied; no raw error object |
| OAuth | valid cache, expiry skew, concurrent refresh, failure, 401 invalidate, different aliases/providers isolated; rotation unsupported and persistent reauth state; no ambiguous write replay |
| Runner launch | missing/invalid profile denies protected run; no socket, ingress port or arbitrary mount; reserved env override rejected; named scoped secrets only; immutable approved image; safe command logging |
| Activity bundles | trusted metadata preserved; malicious module path/symlink or digest mismatch rejected; no unreviewed/generated JS or package installation in secret-bearing runner |
| Workflow integration | normal task, agent task, human request, retry/resume; local and remote errors mark failure; no credentials in inputs/context/output/history |
| GenAI | no plaintext in create/save/load/export/defaults; separate adaptors for separate credential identity; rotate/invalidate; failed provider init safe |
| Agent | empty/missing protected allowlist denies; intersection; direct tool bypass; malformed JSON/schema; multi-tool count; approval denial/expiry/replay; model cannot select credential or receive raw auth |
| Leakage | scan logs, stdout/stderr events, Kafka records, state snapshots, errors, prompts, REST/MCP results, Docker inspect/service spec and workspace files for canary values and common encoded representations |
| Resilience | Connect outage/stale cache, revocation, runner restart, duplicate event, network timeout, ambiguous external mutation, fail-closed control-plane error |
| Compatibility | package loader, ordinary workflows, legacy methods, normal MCP/REST/CLI, existing Jest suite; document breaking security migrations |

## Staging acceptance sequence
1. Deploy Connect to staging with a scoped canary vault. Verify no public service ports. Retrieve a canary through a trusted test action without displaying value.
2. Execute approved read-only operation and denied operation; verify provider was not called on denial. Test distinct organization token cannot access other vault.
3. Exercise mock/staging OAuth and agent model; scan all relevant persisted artifacts and telemetry for canary.
4. Revoke test token and restart or invalidate runtime; confirm subsequent operation fails closed after documented synchronization/cache window. Provider-side token revocation is required for immediate external invalidation.
5. Stop Connect, verify safe failure and recovery. Test runner recreation and control channel; verify no duplicate writes.
6. Review configuration and test evidence with operator. Enable production only with explicit approval, narrow scope, documented rollback and no unresolved P0 failures.

## Definition of done
Code committed on local feature branch when authorized, architecture and migration docs current, tests executed with results recorded, no real secrets in repository or artifacts, no outstanding critical/high trust-boundary issue in selected deployment, staging gates passed. Production readiness is separate from code completion.
