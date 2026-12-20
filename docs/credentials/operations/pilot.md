# Production pilot readiness and handoff

The pilot admission gate is implemented by `src/Process/ProductionPilotReadiness.js`. It is a reviewable, server-owned check; passing local tests does not authorize deployment.

## Required pilot scope

- One workflow and version, one canonical read-only action, one credential alias, and one declared operation.
- `readOnly: true`, writes disabled, one concurrent run, and an explicit daily run limit.
- No broad HTTP proxy, model-generated credential tool, financial action, infrastructure credential, or rotating OAuth profile.

## Approval gate

Three distinct verified principals must approve the exact pilot configuration: `owner`, `security`, and `operations`. Each approval has an expiry and is rejected if expired, unverified, duplicated by principal, or missing from the quorum. Persist the metadata-only record through `ProductionPilotApprovalStore`; revocation must update the record before recovery. A configuration change requires a new approval set.

`docs/credentials/examples/production-pilot.approval-record.example.json` is intentionally non-deployable until operators replace every marked field with verified identities, exact digests, approval timestamps, and tested rollback data. Use [`production-approval-inputs.md`](production-approval-inputs.md) for the exact field locations. Do not change its status to approved without the three real approvals.

## Ownership and rollback

The record names an operational owner, team, and escalation route. Rollback must be tested before admission and include an emergency stop, protected-runner stop/disable, and restoration of the previous digest-pinned image/configuration. The protected launch path may invoke server-owned `disableProfile`, `stopRunner`, optional `revokeCredential`, and `restoreDeployment` hooks in that order; hook errors produce a generic rollback failure. Reconcile ambiguous external operations before retrying; do not blindly replay writes.

## Audit and evidence

Audit storage is append-only/immutable, secret-free, and retained for at least 90 days. It records deployment, approval, denial, rollback, and credential-lifecycle metadata without tokens, raw provider responses, environment dumps, Docker secrets, or workflow inputs. Final evidence must show topology, bundle provenance, rollback, and artifact scans passed. Docker inspect, logs, task records, snapshots, and errors are serialized through the protected sanitizer before retention.

## Stop conditions

Stop the pilot on credential revocation, Connect sync uncertainty, provenance mismatch, unauthorized action, secret-bearing diagnostic, failed health check, or rollback-test failure. Disable the profile and runner, revoke provider/Connect material as appropriate, preserve sanitized evidence, and obtain a fresh approval set before recovery.
