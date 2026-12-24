# Proposal

## Why

Neon charges AI Gateway usage to the organization that owns the token's branch.
Someone in two organizations can only spend one organization's credits today, because `/neon-org use` changes the organization that billing commands report on and leaves the gateway token alone.
Work in the kaneo repository should spend the kaneo organization's credits, and all other work should keep spending the default login's credits.

## What Changes

- `/neon-org add <name>` saves a second organization's gateway token, gateway URL, and optional management key.
- `/neon-org link <name>` makes the current repository use that organization, including its subfolders and git worktrees.
- `/neon-org unlink` and `/neon-org remove <name>` undo those steps.
- In a linked repository, model requests, `neon_decide`, `neon_embed`, `neon_search`, and `/neon-models live` use the linked organization's credentials.
- A linked repository never falls back to the default login. Missing, unreadable, or rejected credentials produce an error that names the organization.
- `/neon-balance`, `/neon-usage`, `/neon-spending-limit`, cap alerts, and `/neon-cap-block` report on the active organization.
- Local spend is counted per organization, starting when a repository is linked.
- The footer names the linked organization, and `/neon-org` explains why it is active.
- `/neon-org use` keeps its current behavior for the default login.

The current login, from environment variables or `/neon-login`, stays the default and needs no migration.

## Capabilities

### New Capabilities

- `org-routing`: Saving organizations, linking repositories to them, and choosing the credentials each request uses.
- `org-billing`: Reporting balance, usage, caps, and local spend for the active organization.

### Modified Capabilities

None. This repository has no existing specs.

## Impact

- **Code:** a new organization store and repository matcher, `src/orgs.ts`, provider registration in `src/index.ts`, credential lookup for the tools, and the billing code in `src/account.ts`, `src/alerts.ts`, `src/cap-block.ts`, and `src/gateway-info.ts`.
- **Files on disk:** a new `~/.pi/agent/neon-orgs.json` that holds secrets. `auth.json` keeps its current shape.
- **Session files:** a small entry records which organization a session uses. The model never sees it.
- **Dependencies:** none added.
- **Out of scope:** creating tokens through the Neon API, running two organizations in one session, and committing organization settings to a repository.
