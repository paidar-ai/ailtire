# Trust boundaries and execution topology

## Decision
Keep CredentialManagement a native Ailtire package and ship the same implementation wherever trusted external actions execute. Do not build a parallel workflow engine or independent credential application. Separate process/container placement is a security decision, not a package boundary.

| Workload | Placement | Authority |
|---|---|---|
| Ordinary workflow, generated code, third-party or unreviewed activities | Ordinary isolated runner | No business vault token or secret mounts; may call authenticated, narrow business operations only |
| Reviewed, immutable workflow and activities | Protected runner if approved | Scoped per-profile vault token; no Docker socket, unapproved mounts, runtime installs or generated code |
| Agent orchestration/model | Agent runtime | No arbitrary credential selection, no raw vault access; approved model adaptor or service calls only |
| Trusted remote service action | Existing trusted Ailtire service/container | Own local registry and scope; authenticates request origin; resolves material locally |
| Deployment/controller | Existing launcher | Can select approved profile and attach named secrets; no need to retrieve secret values |
| Vault provider | Connect API/Sync or alternate adapter | Scoped vault access, private network, no agent-facing ingress |

If even one activity in a runner is not trusted, it cannot receive an actual vault token. Use the service-action path or isolate activities separately. No JavaScript proxy, AsyncLocalStorage, frozen object or bearer token held in the same untrusted process constitutes isolation.

## Authorization invariant
Allow only if identity is verified AND principal is authorized for the workflow/version AND execution profile is approved AND action is canonical and declared AND alias is enabled and bound AND operation and actor are allowed AND required approval is current. Denial happens before vault access. Recheck at each invocation and on resume, not just client creation. Policy changes revoke stale clients by generation. Missing context, empty lists and unknown state deny.

## Remote request boundary
A trusted service accepts a typed named business operation, authenticated service/workload principal, correlation and execution identifiers, validated inputs and (where required) approval reference. Derive caller and allowed profile server-side, not from unsigned headers or workflow inputs. Bind operation to a fixed credential alias and enforce action policy at destination. For retries, use the same logical request ID; writes require explicit idempotency or manual reconciliation. Never send secret material, manager objects, raw headers or arbitrary target URLs over service calls. Return only projected business results and sanitized errors. Use existing AService dispatch rather than a generic credential endpoint.

## Threat/control/verification
| Threat | Control | Verification |
|---|---|---|
| Caller forges identity or profile | Trusted server dispatch, validated context, default deny | Spoofed context and direct MCP/local action rejected before any provider call |
| Malicious activity reads vault token | Separate container/service, no secret mount or vault egress | Inspect runner spec; attempt test-vault reachability from untrusted runner |
| Runner privilege escalation | No socket, no arbitrary binds, restricted user/capabilities, approved digest | Reject launch overrides, inspect actual service |
| SSRF / credential forwarding | Fixed origins/methods, vetted endpoints, no redirects, constrained egress | Cross-origin, redirect and malformed path tests |
| Vault scope crosses organizations | Distinct profile/provider/token, default deny | Cross-tenant requests denied by application AND vault |
| Secrets in state/telemetry | Explicit output projections; safe event schema; no raw causes | Search persisted artifacts for canaries, including failed calls and encoded variants |
| Policy revoked after binding | Reauthorize per operation and version; invalidate cache | Previously bound client fails after disable |
| Unexpected OAuth rotation | Durable reauth-required state, stop refresh owners | Restart and parallel-owner tests |
| Duplicate external write | Idempotent operation strategy or reconcile unknown outcome | Timeout and redelivery test |

## Approval conditions
P0 controls are required for any live secret. If isolated trusted service calls are not available for an untrusted workflow, do not enable that workflow; restrict first pilot to approved immutable code. A separate service deployment is conditional, but isolation is mandatory. Swarm overlay encryption does not itself establish application identity. Network controls and host/manager privileges remain part of the threat model.
