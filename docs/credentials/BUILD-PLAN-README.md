# Ailtire Credential Management — engineering handoff

**Baseline:** `paidar-ai/ailtire`, `master`, commit `bd7d44fc11b45ca1cee5897b849035692ad94bce` (verified 2026-12-15).  
**Audience:** Darren Pulsipher and Codex in IntelliJ.  
**Goal:** internal-first, native Ailtire credential package with independent vault and authentication adapters, deployed with 1Password Connect in Docker Swarm.

This revised architecture and build-out bundle is synchronized to the current default branch. The 17-file credential prototype is already committed. **Do not apply the old source ZIP again.** Extract this documentation-only bundle at the repository root; no existing source or docs/credentials/README.md will be overwritten. Start with the handoff below.

## Start here
1. `CURRENT-STATE.md` — verified baseline, remaining gaps and test evidence.
2. `CODEX-HANDOFF.md` — copy the initial task into Codex in IntelliJ.
3. `architecture/architecture.md`, `architecture/contracts.md`, `architecture/source-integration.md` and `decisions/ADR.md` — architecture and decisions.
4. `architecture/trust-boundaries.md` and `architecture/provider-extension.md` — protected execution and vault extension contracts.
5. `implementation/build-plan.md`, `implementation/backlog.md`, `implementation/next-sprint.md` and `implementation/test-plan.md` — ordered build tasks, acceptance and release evidence.
6. `operations/swarm.md`, `operations/runbook.md` and `examples/` — staging and operations. Examples are illustrative, not production deployment manifests.

## Current position
M0 is partially evidenced; M1 prototype exists (six isolated tests pass against the exact committed files). Complete the M0/M1 security and package loading gates, then proceed immediately to M2 secure execution profiles. M3–M8 are not implemented by this commit. No production secret, full framework test, or Swarm deployment was exercised.

## Architectural decisions
- Native `api/CredentialManagement` package; runtime under `src/Credentials`. Not a separate application.
- Vault backend and service authentication mechanism are independent plugins; 1Password Connect is the first external provider, not a framework dependency.
- Production runtime authority is derived from verified identity, execution profile, canonical action, alias, and named operation. Untrusted code cannot hold vault tokens.
- Docker Secrets are for bootstrap and limited direct secret use; 1Password remains the initial source of truth. Additional vaults are added only when needed.
