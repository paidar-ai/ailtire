# Operational runbook

## Routine onboarding
Create scoped provider credential in external service and store in approved 1Password item. Record stable field IDs in private registry, bind profile and canonical action, verify least privilege and environment. Review config changes; reload safely and test staging. Never paste token into Codex, Git, logs or workflow input.

## Rotation and disable
Disable alias and stop affected runners; revoke external token at issuing service if immediate invalidation required. Update vault item, wait for verified sync, invalidate caches/adaptors and restart approved workloads as needed. Rotate Connect token using new versioned Swarm secret, update service/profile, confirm new token works, revoke old token and remove obsolete secret. Revocation at Connect alone does not revoke an already issued downstream access token. Record metadata-only evidence.

## OAuth unexpected rotation / invalid grant
Disable alias durably; stop all refresh owners, avoid restart-based retry. Provider may already have invalidated old token. Administrator performs provider-specific reauthorization, saves new material securely, verifies synchronization, clears reauth status and restarts only authorized workers. Never attempt repeated refresh blindly. Rotating refresh support is deferred.

## Provider outage
Fail closed for new operations; do not fall back to an unrelated credential. Check health, Connect Sync state, scoped access, network/DNS and TLS; distinguish stale cache from availability. No raw response dumps. Restore connectivity, verify canary, then retry reads; reconcile writes before retry.

## Suspected exposure
Disable alias/workflow/profile, isolate runner, revoke affected provider tokens and Connect tokens, rotate signing secrets if relevant, preserve sanitized audit evidence, assess blast radius of vault scope and Swarm host access. Review Git history, state files, event logs, model prompts and service specs for exposure; restrict access and remediate according to incident policy. Never assume deleting a log or commit invalidates a secret.

## Rollback
Stop protected runner services; disable credential-enabled profiles; revert reviewed feature commits or redeploy previous pinned image/config. Do not revert to plaintext credential storage. Preserve non-secret audit state and reconcile external operations. Remove unused secret references after confirming no service uses them. Test ordinary workflow paths remain functional.

## Monitoring
Track provider reachability, auth failures, refresh failures, denied calls, operation latency and reauth status. Avoid high-cardinality sensitive payload labels. Review credential scope and enabled profiles regularly; define retention and access for events and snapshots. Operational owner and escalation contacts are to be set locally.
