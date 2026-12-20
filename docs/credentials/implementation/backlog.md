# Implementation backlog (Codex task units)

Each row is independently reviewable; follow milestone dependencies. P0 is required for protected runtime; P1 for first integrated release; P2 future. Acceptance criteria are minimum, not exhaustive.

| ID | Priority | Task | Acceptance criteria |
|---|---|---|---|
| CM-001 | P0 | Baseline and prototype reconciliation | no unrelated modifications; existing tests recorded; dispatch map updated |
| CM-002 | P0 | Register package and metadata models | native package discoverable; no plaintext attributes; generic CRUD cannot grant authority |
| CM-003 | P0 | Provider registry/SPI | two instances coexist; unknown/disabled provider rejects; mock replacement requires no activity change |
| CM-004 | P0 | Connect adapter | stable IDs, file token, bounded timeout, no redirects, safe errors, effective read-only scope |
| CM-005 | P0 | Docker/env adapters | traversal and unauthorized key denied; explicit dev/bootstrap use |
| CM-006 | P0 | Auth handler registry | API key/Bearer pluggable; invalid handler denies; no raw header response |
| CM-007 | P0 | Registry and schemas | config immutable to callers; unknown refs/actions/operations denied; fixed HTTPS origin |
| CM-008 | P0 | Trusted profile resolution | approved workflow/version/profile mapping; user cannot override secret/network/image/mount settings |
| CM-009 | P0 | Secure Swarm launch | no socket/port for protected profile; named secrets attached; safe logs; internal authenticated control works |
| CM-010 | P0 | Bundle provenance | immutable reviewed artifact and dependencies; symlink/path escape denied; no generated code in credential runner |
| CM-011 | P0 | Existing security hardening | no default JWT key/wildcard authorization; protected action cannot bypass auth toggle |
| CM-012 | P0 | Action binding | verified canonical action + identity; env only; reject unauthorized before secret retrieval |
| CM-013 | P0 | Bundle wrapper and workflow registration | preserve credential declaration; pass restricted client; existing actions unchanged |
| CM-014 | P0 | Local/remote dispatch | both service paths reviewed; remote destination authenticates/resolves; no serialized secrets |
| CM-015 | P0 | Response/error projection | strict schema and safe error code; no raw axios/fetch config, no leaked canary |
| CM-016 | P0 | Persistence and event guard | outputs/history/snapshots/console/event store free of canary |
| CM-017 | P1 | GenAI metadata migration | credentialRef load/save roundtrip; no apiKey persisted; legacy migration documented |
| CM-018 | P1 | Adapter isolation | two providers/credentials use separate clients; invalidate on config generation change |
| CM-019 | P1 | Agent policy enforcement | intersection of allowlists, explicit empty denies, no direct protected function bypass |
| CM-020 | P1 | Tool contracts and budgets | invalid/extra inputs rejected, individual call budget enforced, projected tool output only |
| CM-021 | P1 | Approval | fail closed initially; if implemented, bind approval to exact operation and args, expiry, identity, one-time use |
| CM-022 | P1 | Non-rotating OAuth | explicit mode, single-flight, expiry skew, invalidation; unexpected rotation blocks durably |
| CM-023 | P1 | Credential lifecycle events | safe metadata only; event emitted on allow/deny/refresh/outage without payload |
| CM-024 | P1 | Staging Swarm deployment | private Connect, scoped vault, validated image config, smoke test and rollback |
| CM-025 | P1 | End-to-end and security gates | all test plan cases documented, production approval before activation |
| CM-026 | P2 | Rotating OAuth | separate durable single-owner/fencing and recovery design; restricted update permission |
| CM-027 | P2 | Other vaults | adapter conformance tests; dynamic leases only with explicit lifecycle contract |
| CM-028 | P2 | MCP/Persist integration | fixed remote origin, tool restrictions, no secret serialization |
| CM-029 | P2 | Extract trusted operation service | if untrusted code required, separate trust zone; operation-specific API only |
| CM-030 | P2 | Integrity evidence and UI | metadata-only signed evidence, authorized management UI, no raw values |

Suggested commits: foundation (001–007), secure execution (008–011), action integration (012–016), GenAI (017–018), agent controls (019–021), token/events (022–023), staging/verification (024–025). Split fixes as needed.
