# Vault provider and authentication plug-in extension

The two extension axes are independent. A vault returns normalized secret material to trusted runtime; an authentication handler consumes material to authenticate a fixed operation. Neither decides whether an agent or action is entitled to it.

| Storage adapter | Stage | Material source |
|---|---|---|
| MockProvider | prototype / tests | In-memory synthetic material |
| DockerSecretsProvider | prototype / bootstrap | Named read-only mounted secrets |
| EnvironmentProvider | prototype / dev only | Explicit approved keys, no default production fallback |
| OnePasswordConnect | first external integration | Scoped Connect token; vault/item/field identifiers |
| HashiCorp Vault | future | Approved auth method, path, field mapping; dynamic leases require further contract |
| AWS Secrets Manager | future | Workload identity, region, secret identifier and field mapping |
| Azure Key Vault | future | Workload identity, vault URI, secret identifiers |
| Google Secret Manager | future | Workload identity, project and secret/version references |

These future adapters are candidates, not implemented or externally validated. Each may coexist in one process under different named provider instances, subject to its trust boundary. Never have a caller choose a provider by sending an arbitrary backend or module path.

## Required conformance contract
- Explicit registration of trusted implementation by type; provider instance configuration validated independently; immutable registry generation.
- `get(reference)`: read mapped fields only, return normalized record of nonempty strings; no secret logging. Invalid or unapproved ref fails safely.
- `health()`: transport reachability, separate from authorized canary retrieval; expose only safe status.
- `capabilities()`: effective read/write/lease support. Default false for unimplemented operations. No write or enumerate on initial adapters.
- Optional lifecycle init/close and invalidation; abort/timeout, response limits, transport and identity restrictions. Never fall back to another provider.
- All provider implementations are trusted code, not dynamic workflow plugins. Implementations and dependency versions reviewed/pinned.
- Never store plaintext credentials as model fields, in a configuration file, or in operation records.

## Add a provider
1. Define opaque reference schema and trusted bootstrap configuration.
2. Create adapter under src/Credentials/providers; preserve existing provider SPI; register its type through explicit allowlist.
3. Map provider-specific fields to normalized logical names expected by the handler.
4. Run shared conformance tests (known/missing fields, auth denied, timeout, malformed response, no redirect, effective capability, scope, safe errors).
5. Use a synthetic operation with the same alias and auth profile; substitute the provider instance and reference only. Activity source and operation contract must remain unchanged.
6. Document provisioning, least privilege, revocation and failure handling; validate real adapter in isolated staging before approval.

## Authentication extension
MVP handlers: apiKey, bearer, OAuth2 refresh with verified non-rotating token semantics. Future handlers may support OAuth client credentials, GitHub App, signed API requests, mutual TLS, short-lived cloud identities or SSH; avoid forcing every scheme into HTTP headers. Use private request preparation or approved SDK adaptor with typed configuration, not a public raw-secret API. Token cache identity includes tenant/provider instance, alias, auth profile and config generation. Secret readers and authentication handlers must not be exposed as MCP tools.
