# Architecture decision register

Status: accepted design direction from discussion unless noted as proposed implementation detail. Revisit when current source contradicts assumptions.

| ADR | Decision | Rationale / trade-off |
|---|---|---|
| 001 | First-class `api/CredentialManagement` package, not application | Reuse Ailtire metamodel, lifecycle and deployment. |
| 002 | Independent storage adapters | 1Password is first provider; other vaults can be added without changing workflow. |
| 003 | Independent authentication handlers | Vault storage differs from token exchange and request signing. |
| 004 | Persist references only | Avoid secrets in model CRUD, serialization and history; private registry is authoritative initially. |
| 005 | Action-level authentication | Workflows remain business orchestration; operations are explicit and bound by trusted dispatch. |
| 006 | Agent tools never receive raw credentials | Reuse AAgentRunner and typed business tools; approve sensitive operations outside model. |
| 007 | Logical package independent of physical deployment | Embed for trusted runners initially; extract broker if trust/scale demands it. |
| 008 | Docker Swarm Connect pair, scoped bootstrap secrets | Fits existing infrastructure; no public route or shared business token across all workloads. |
| 009 | Execution profiles belong in Process | Config first, model later; restrict sockets, mounts, images, ports, networks and secrets. |
| 010 | No new persistence service or distributed cache for MVP | Existing framework/config + transient tokens; rotating OAuth is explicitly deferred. |
| 011 | Trusted code only in credential-bearing process | Node in-process allowlists cannot sandbox JS; isolate eval and untrusted bundles. |
| 012 | Metadata-only lifecycle events | Reuse AEvent/Kafka; future integrity evidence without exposing secrets. |
| 013 | Public framework, private operational configuration | Avoid company/vault data and credentials in public repository. |
| 014 | Backward compatible opt-in | Existing noncredential actions remain unchanged; security fixes may need separately reviewed migration. |
| 015 | Defer AToken model and dynamic leases | Runtime cache and non-secret status sufficient; avoid persistent token values. |

## Alternatives rejected for now
Standalone credential application, parallel workflow SDK, new agent engine, new identity provider, custom vault, dedicated admin UI, automatic rotating-token writes, general raw-secret HTTP API. Reconsider only with demonstrated need. A trusted operation service becomes mandatory if arbitrary or unreviewed code needs authenticated access; do not postpone isolation just to preserve MVP simplicity.
