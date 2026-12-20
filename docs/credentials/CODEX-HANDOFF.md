# Codex execution instructions

## Initial prompt (copy into Codex)

Implement the Ailtire Credential Management architecture described under `docs/credentials/`. Work in the existing `paidar-ai/ailtire` repository, not a new application. First inspect the current branch, working tree, package loading, workflow dispatcher, agent runner, existing tests and any existing credential prototype. Compare to baseline bd7d44fc11b45ca1cee5897b849035692ad94bce and reconcile newer code rather than blindly applying this plan. Preserve unrelated user changes. Follow root AGENTS.md and repository conventions. Create or use a feature branch `feature/credential-management` only if consistent with the user's workspace policy. Implement one milestone at a time, run targeted tests, document decisions, and make reviewable commits when authorized. Do not push, merge, deploy, read real secrets, or enable production credentials without explicit approval. Do not create a separate application, duplicate workflow/agent engines, or introduce infrastructure beyond the initial Connect pair unless justified. Keep public framework code generic and private business configuration out of Git. The 17-file prototype is committed; do NOT reapply or regenerate it. Start with the remaining M0/M1 gates in CURRENT-STATE.md and implementation/next-sprint.md, then proceed through the dependency gates in `implementation/build-plan.md`. Report changed files, tests actually executed, failures, remaining risks and next tasks. Treat generated-code execution and dynamically loaded activity bundles as trust-boundary issues. Never claim a milestone is complete solely because code was generated.

## Operating rules for subsequent tasks
- Read the current source, not just the design; update architecture notes when actual framework dispatch differs. Preserve existing APIs by making credential support opt-in.
- Avoid wholesale refactors; use CommonJS JavaScript and current test conventions; no new dependency without a clear reason.
- Never expose raw secrets as Ailtire model attributes, REST/MCP endpoints, tool results, events, workflow inputs/outputs, environment arguments, or logs.
- Keep the trusted credential registry separate from generic model CRUD. All credentials and operations default to deny.
- Do not trust agent-selected aliases, workflow-supplied environment variables, model-generated code or externally supplied activity bundles.
- Never execute generated JavaScript with production credential access. Test with canary secrets, not real credentials.
- For each milestone provide a brief summary, source paths, test command and actual result, acceptance criteria and blockers. Stop before live deployment if any security gate fails.

## Suggested local commands
```sh
git status --short
git log -5 --oneline
git rev-parse HEAD
# If safe, create a local feature branch; do not overwrite an existing branch.
git switch -c feature/credential-management
# Inspect package.json and lockfile, then use the repository-supported Node version.
# If prototype is already present:
node --test test/credentials/credentialManager.test.js
# Run framework tests using existing Jest conventions; reconcile test runner conflicts.
npm test -- --runInBand
```
Do not run git switch blindly in a dirty worktree. A separate worktree is an alternative. Do not change npm registry authentication or print environment contents.
