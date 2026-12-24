# Tasks

## 1. Organization store and repository matching (PR 1)

- [x] 1.1 Add the organization store with validation, atomic `0600` writes, and a distinct unreadable-file state; verify with unit tests for permissions, malformed JSON, reserved names, and preserved links on replacement
- [x] 1.2 Add the repository matcher; verify with unit tests for the root, subfolders, a `/tmp` worktree, an unregistered worktree claim, a nested repository, a submodule, a non-git folder, and a symlinked path
- [x] 1.3 Add the resolver that returns `default`, `linked`, or `error` for a folder; verify each state with unit tests

## 2. Request routing (PR 1)

- [x] 2.1 Wrap the four provider stream functions with the credential override; verify with captured requests that URL and headers carry only the linked token, and that requests without a link are unchanged
- [x] 2.2 Resolve at `session_start` and `before_agent_start`; verify that a link applies on the next turn and that two extension instances keep separate organizations
- [x] 2.3 Route `neon_decide`, `neon_embed`, `neon_search`, and `/neon-models live` through the resolver; verify each with different default and linked tokens
- [x] 2.4 Fail before any network call in the error state, and name the organization in 401, 403, and 429 errors; verify that no request reaches the default gateway

## 3. Commands and documentation (PR 1)

- [x] 3.1 Add `/neon-org add`, `link`, `unlink`, and `remove`; verify cancel, confirm, unknown-name, and success paths, and that no output contains a secret
- [x] 3.2 Extend `/neon-org`, `/neon-org list`, and `/neon-status` with the active organization, the reason, and stale links, and show the footer name; verify output in linked and default repositories while existing `/neon-org use` tests still pass
- [x] 3.3 Document setup, matching rules, and the no-fallback rule in the README and changelog; verify the commands against the implementation
- [x] 3.4 Run `npm run check`, `npm test`, and `npm pack --dry-run`, and confirm that `openspec/` stays out of the package

## 4. Live routing check (PR 1)

- [ ] 4.1 With the kaneo token entered by the user, send one small request per enabled provider from the kaneo repository and from this one; verify that each succeeds and that usage appears in the expected organization

## 5. Billing (PR 2)

- [x] 5.1 Record organization changes in the session file; verify one record per change and none for sessions that only use the default login
- [x] 5.2 Count local spend per organization; verify unmarked sessions, a link partway through a session, tool costs, a deleted worktree, and a removed organization
- [x] 5.3 Pass the resolved billing context to `/neon-balance`, `/neon-usage`, and `/neon-spending-limit`; verify that a linked organization without a key sends no management request even when `NEON_API_KEY` is set
- [x] 5.4 Apply the context to cap alerts, the footer percentage, and `/neon-cap-block`; verify both organization scenarios in the spec and that caches reset on change
- [x] 5.5 Update the README and changelog, then run `npm run check` and `npm test`; verify that both pass
- [ ] 5.6 Run `/neon-balance` in the kaneo repository and in this one; verify that each names the expected organization

## 6. Make cap blocking stop requests (separate PR, existing bug)

- [ ] 6.1 Make `/neon-cap-block` refuse the request itself, because pi's `before_agent_start` hook can only add a message; verify with the real pi CLI that no gateway request leaves when the balance is below $2 or local spend has reached the cap

## Workflow follow-up

- Publish only after both pull requests merge.
- Archive the change after the live checks pass.
