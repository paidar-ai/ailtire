# 1Password Connect and Docker Swarm deployment design

Reference: https://developer.1password.com/docs/connect/ and https://docs.docker.com/engine/swarm/secrets/. Validate vendor image versions, supported credentials file configuration, permissions and volume paths against current documentation before use. The example stack is deliberately not a turnkey production deployment.

## Setup sequence
- Create dedicated automation vaults by environment and organization; separate read-only and future write/rotation vaults. Do not grant access to employee/personal or recovery vaults. Configure Connect integration and download its credentials JSON securely; issue read-only tokens for each approved runner scope. Protect credentials JSON as sensitive bootstrap material.
- Choose one labeled node for the initial Connect pair. API and Sync must use same local data volume on that node. Label exactly one node initially to avoid split placement. No shared Ceph active store or concurrent replicas unless supported/tested; Ceph may store protected backups and non-secret evidence.
- Create private encrypted overlay `credential-network` and named Swarm secrets from protected files. Do not paste secret values into shell history, command arguments or environment. Keep bootstrap files outside repo, restrict file access, remove local staging copies according to recovery policy.
- Pin tested image versions/digests, verify UID/GID and file read permissions, deploy example pair with no public ports. Restrict access to private network; verify outbound TLS to 1Password and local transport security. If using plaintext HTTP within encrypted overlay, verify it is truly private and protected; prefer authenticated TLS where supported.
- Attach only named scoped token secret to approved runner. The Connect credentials JSON is for Connect containers only, not the workflow runner. Config references token filename and endpoint, not token contents. Keep launcher logs and service spec free of secret values.
- Validate health and authorized canary retrieval without outputting material. Confirm another vault cannot be read. Test sync/revocation lag and failure behavior. Production deployment only after gates.

## Illustrative commands (no secrets in arguments)
```sh
docker node update --label-add connect-node=true <chosen-node>
docker network create --driver overlay --opt encrypted credential-network
docker secret create op_connect_credentials_v1 /protected/path/1password-credentials.json
docker secret create op_business_token_v1 /protected/path/connect-token
# The example is pinned to the 1.8.5 linux/amd64 digests recorded on 2026-12-16; independently verify the registry digest, platform, vulnerability policy, and local approval before deployment.
# docker stack deploy -c docs/credentials/examples/connect-stack.example.yml op-connect
```
For the service launcher attach `--network credential-network` and `--secret source=op_business_token_v1,target=op_connect_token` only from the administrator-selected profile. No raw token env. The example endpoint may need the Swarm service DNS name (`op-connect_connect-api`) depending on network aliases; validate from runner. Do not use public Traefik or Cloudflare routes for Connect.

## Production deployment and rollback drill checklist

Record an operator and reviewer for every checkbox. Do not paste secret values into the record.

- [ ] Confirm the selected Connect API/Sync digests, target platform, image scan result, and rollback image digest; compare both with the registry and the signed release review.
- [ ] Confirm the three verified pilot approvals are active in `ProductionPilotApprovalStore`, bound to the exact workflow/profile/bundle digest, and have not expired or been revoked.
- [ ] Label exactly one approved Swarm node, create or verify the encrypted internal overlay, and verify no published ports, Docker socket, unsafe mounts, or caller environment overrides.
- [ ] Create versioned external Swarm secrets from protected files; verify names, target paths, mode, ownership, and that `docker service inspect`/logs contain no values.
- [ ] Render and review the stack/service spec; hash the reviewed render; deploy the Connect pair and protected runner only after the owner/security/operations sign-off.
- [ ] Verify health, scoped canary retrieval, unauthorized-vault denial, sync convergence, downstream OAuth revocation/401 recovery, and runner restart recovery without returning material.
- [ ] Capture sanitized evidence from `docker service inspect`, task state, logs, snapshots, and audit events; retain metadata only.
- [ ] Drill rollback: disable the pilot profile, stop protected runners, revoke the scoped provider/Connect material if required, restore the previous digest-pinned images/configuration, verify ordinary workflows, and record the result.
- [ ] Drill recovery: obtain a fresh approval set, provision replacement versioned secrets if needed, revalidate bundle/profile digests, and re-run the read-only canary before re-enabling.

Abort and escalate on any digest mismatch, approval expiry, secret-bearing artifact, unexpected network/port/socket, sync uncertainty, failed rollback step, or ambiguous external operation. No automatic production retry is permitted.

## Availability and backup
Single Connect pair/node is an intentional MVP availability limitation. On failure restore approved node/volume or redeploy from protected bootstrap credentials according to vendor procedures. Do not assume CephFS or shared active cache is supported. For later HA validate independent Connect pairs, credentials/token compatibility, sync convergence, health and failover. Swarm manager/root access is highly privileged; restrict management, patch nodes, audit deployments. Overlay membership is not a substitute for workload identity. Apply egress restrictions using host firewall or controlled proxy; Swarm has no native Kubernetes-style network policies.
