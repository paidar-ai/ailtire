# Credential Management — phase 1

Target baseline: paidar-ai/ailtire master e7b57b07cc657b206d4caf3d8705109e7674268b. This additive prototype introduces an API package and independent runtime modules; it does not modify framework dispatch or enable credentials in deployed runners.

## Decisions
- First-class api/CredentialManagement package; no separate application.
- Storage providers and authentication handlers are independently registered. Provider-specific references map fields to normalized material. No secret values belong in persistent models.
- Administrator-owned runtime configuration is the source of authority; metadata models are not yet wired to the registry. Do not make generic CRUD on models a route to modify trusted runtime configuration.
- Action-bound clients use explicit operation definitions, fixed HTTPS origins and redirect denial. Action identity must come from trusted dispatch, never user input. In-process code is trusted, not sandboxed.
- Initial OAuth support is restricted to explicitly non-rotating refresh tokens, with per-process single flight. Rotating tokens and distributed coordination are deferred. Unexpected rotation blocks the alias in the current process; operator recovery is necessary before restart. No live provider was tested.

## Example (trusted runtime only; placeholders)
```js
const {CredentialManager, providers, authentication} = require('./src/Credentials');
const manager = new CredentialManager({
  providers: {business: new providers.OnePasswordConnect({url:'http://connect-api:8080',tokenFile:'/run/secrets/op_connect_token'})},
  handlers: {bearer: new authentication.BearerToken()},
  credentials: {example: {enabled:true, provider:'business',profile:'example',allowedActions:['contacts/read'],reference:{vaultId:'VAULT_ID',itemId:'ITEM_ID',fields:{token:'FIELD_ID'}}}},
  profiles: {example:{type:'bearer',baseUrl:'https://example.invalid',operations:{read:{method:'GET',path:'/contacts/{id}',allowedActions:['contacts/read'],outputFields:['id','name']}}}}
});
// Only trusted dispatch may bind the action identifier.
const client = manager.client('example','contacts/read');
// await client.request({operation:'read',params:{id:'123'}});
```
HTTP Connect endpoint is illustrative for private encrypted overlay; production requires a verified trusted transport. Response projection is deliberately limited to top-level primitives; it is not a general data-loss-prevention mechanism. Explicit schemas and connector-specific projections are required for real business APIs. The environment and Docker secrets adapters are for trusted bootstrap/dev usage; restrict configured references. No raw secret API should be exposed through REST or MCP.

## Next integration sequence (not implemented)
1. Harden workflowExecution/launch.js: trusted execution profiles, no socket or published port by default for credential-bearing runners, no arbitrary env overrides, log only safe metadata, mount scoped Swarm secrets. Pin and approve runner images and activity bundle code and dependencies; do not load untrusted code into a secret-bearing runner.
2. Load package and runtime in WorkflowRunner; preserve action authentication metadata when wrapping bundle functions. Add trusted dispatch identity and inject action-bound client after authentication and authorization in Action.js; propagate trusted context through both AService paths. Resolve remotely on receiving service. Fail closed, sanitize errors and event payloads. Check generic model CRUD and MCP discovery for accidental exposure.
3. Migrate GenAIProvider create/load/save and all serializers away from API key attributes, initialize adaptors with ephemeral credentials; isolate AIHelper eval in a separate secret-free process. Remove default signing secrets and CLI wildcard fallback.
4. AAgentRunner: intersect tool allowlists, validate arguments, count individual calls, project results, use per-credential adaptor instances, route protected tools through authorized dispatch; integrate AHumanRequest for approvals.
5. Coordinate OAuth refresh across Swarm runners (single owner or fenced durable lock), add write capability and durable rotation/recovery only after provider-specific verification. Add credential events with metadata only.
6. Deploy official Connect API/Sync pair on same labeled node with shared local data volume, private encrypted network, Swarm secret bootstrap, pinned images; verify vendor-supported configuration before deployment. No credentials in command arguments or environment. Test failover and revocation.

## Verification
Run `node --test test/credentials/credentialManager.test.js` on Node 22+ or use existing Jest. The standalone test uses mock HTTP, not live 1Password. Run the full Ailtire suite and package loading tests after applying. Do not enable production credentials before integration/security gates pass.
