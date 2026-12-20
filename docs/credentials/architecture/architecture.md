# Architecture specification

## Drivers and boundaries
Ailtire is the existing workflow, agent, model, event and deployment framework. Extend it rather than introduce a competing application. Internal usage, simple operation and future growth are the design constraints. 1Password Business remains the source of truth for long-lived credentials; Connect is the first external storage adapter. An action declares what authenticated operation it needs. The runner profile bounds its available authority, and the authenticated caller/agent policy further narrows it. Separate storage from authentication: changing vaults does not require changing activities or OAuth logic.

## Logical architecture
```mermaid
flowchart TD
  P[Process: Workflow Engine / Launcher / Runner] --> D[Trusted action dispatch]
  A[GenAI: Agent Runner / model adapter] --> D
  S[Security: identity and policy] --> D
  D --> C[Credential Management package]
  A --> C
  C --> H[Authentication handler registry]
  C --> V[Credential provider registry]
  H --> X[Approved external operations]
  V --> O[1Password Connect]
  V --> B[Docker Secrets / Environment / Mock]
  V -. future .-> F[Vault / cloud secret managers]
  O --> W[1Password Business]
  C --> E[Metadata-only Ailtire events]
```

## Package layout
```
api/CredentialManagement/index.js
api/CredentialManagement/models/{ACredential,ACredentialProvider,AAuthenticationProfile}/index.js
api/CredentialManagement/interface/       # metadata and health only, later
api/CredentialManagement/handlers/        # lifecycle notifications, later
api/CredentialManagement/deploy/          # Connect deployment example, optional
api/CredentialManagement/doc/
src/Credentials/{index,CredentialManager,CredentialProvider,AuthenticationHandler}.js
src/Credentials/providers/{OnePasswordConnect,DockerSecretsProvider,EnvironmentProvider,MockProvider}.js
src/Credentials/authentication/{ApiKey,BearerToken,OAuth2}.js
src/Process/                             # execution profile support
src/AI/                                  # existing provider and agent integration
test/credentials/
```
Use existing package discovery and class model conventions. Runtime code in `src/Credentials` mirrors existing `src/Persist/providers` and `src/Process`. No new database or application. Deployment may later extract the logical package as a service without changing action contracts.

## Domain model
```mermaid
classDiagram
  ACredentialProvider "1" <-- "*" ACredential : provider
  AAuthenticationProfile "1" <-- "*" ACredential : authenticationProfile
  ACredentialProvider : name
  ACredentialProvider : type
  ACredentialProvider : enabled
  ACredential : name
  ACredential : reference JSON
  ACredential : allowedActions JSON
  ACredential : enabled
  AAuthenticationProfile : name
  AAuthenticationProfile : type
  AAuthenticationProfile : enabled
```
The metadata models describe configuration; administrator-owned registry is the initial authoritative source. Do not make model CRUD automatically grant access. Profile contains method/origin/operation mapping in trusted configuration. No persistent AToken model in MVP; access tokens are transient. Future AExecutionProfile model belongs in Process; start with trusted config objects.

## Execution flow
```mermaid
sequenceDiagram
  participant W as Workflow runner
  participant D as Action dispatcher
  participant S as Security policy
  participant C as Credential manager
  participant V as Vault adapter
  participant H as Authentication handler
  participant E as External API
  W->>D: action ref + business inputs + trusted identity
  D->>S: verify caller, profile, action, capabilities
  S-->>D: allow or deny
  D->>C: bind approved credential alias to canonical action
  C->>V: resolve normalized credential fields
  V-->>C: transient material
  C->>H: obtain request authentication (refresh if necessary)
  H-->>C: transient authentication
  C->>E: approved method/path/body, authenticated request
  E-->>C: response
  C-->>D: schema-projected business result
  D-->>W: result or sanitized error
```
Credentials are obtained lazily on invocation; do not preload the entire vault. Profile and operation allowlists are immutable to workflow callers. External origin is fixed; path parameters validated; redirects disabled; timeouts and response sizes limited. Never return raw HTTP objects. Remote actions resolve credentials at the destination, using authenticated service identity. Do not send secret values or closures over AService.

## Physical architecture
Start with a Connect API/Sync pair co-located on one labeled Swarm node, private encrypted overlay, a shared local Connect data volume and bootstrap Docker Secrets. Only trusted credential-enabled runner services join the overlay and mount scoped tokens. Untrusted/AI-generated code and Docker-build runners must not receive business tokens. No published runner port by default for protected profiles; route internal control traffic over a private authenticated network. Preserve human response/progress functionality via an authenticated internal control path. Connect server and business vaults are separate trust boundaries. A runner holding a Connect token can access its entire authorized vault scope; an in-process action allowlist cannot constrain malicious JS. Scope vaults/tokens accordingly. If untrusted code needs authenticated operations, a separate trusted execution boundary for named operations is mandatory before that workload is enabled. This may be an existing trusted Ailtire service hosting this same package; a new standalone application is not required. See trust-boundaries.md.

## Nonfunctional requirements
- Fail closed if credential configuration, trusted identity, provider, policy or operation is absent or invalid.
- No raw secret retrieval surface accessible through REST, MCP, workflow actions or agent tools.
- No credential values persisted or emitted; only safe audit metadata. Model/provider keys never appear in serialized objects.
- Compatibility for actions without credentials; opt-in runner profiles. Explicit migration for legacy GenAI keys.
- No automatic retry of ambiguous writes without idempotency/reconciliation. Distinguish vault outage, authorization denial, refresh failure and external rejection using stable sanitized error codes.
- Provider instances may coexist; no hard dependency on 1Password in core logic. No auto-discovery of arbitrary code modules from untrusted configuration.
