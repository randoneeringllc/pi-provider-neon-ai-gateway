# Design

## Context

- Pi resolves a provider's credential from `auth.json` or the environment, then passes `apiKey`, `env`, and `headers` to the extension's stream function. Because the providers set `authHeader: true`, `headers` already contains `Authorization: Bearer <default token>`.
- The tools and `/neon-models live` read credentials through `readNeonDecisionCredential`. Billing code reads the `neon` entry in `auth.json` through `readStoredNeonCredential`.
- `auth.json` is shared by every pi process on the machine, so rewriting it would switch unrelated sessions.
- Stream functions receive no working directory. Extension events, commands, and tools do, through `ctx.cwd`.
- `aggregateLocalSpend` sums every Neon cost in every session file and has no notion of an organization.

## Goals / Non-Goals

**Goals:**

- Decide the active organization in one place that all Neon requests and billing code share.
- Leave users without links on the same code path and credentials they have now.

**Non-Goals:**

- Hide the default login from pi. Pi still needs it to list Neon models as available.
- Route by git remote URL, branch, or model.
- Correct the organization on costs recorded before this change.

## Decisions

### Override credentials inside the extension

A small wrapper around each registered stream function replaces the credentials pi passed in.
For a linked organization it sets `apiKey` and the base URL in `env`, removes any `Authorization` or `x-api-key` header regardless of case, and adds the linked organization's `Authorization` header.
With no link, the wrapper passes the options through untouched.

Alternatives considered:

- *Rewrite `auth.json` on switch.* Moves every open session, including ones in other repositories.
- *Register a second set of providers per organization.* Doubles the model picker and leaves the choice to memory.
- *Load a per-folder environment file with `direnv`.* Works today, but keeps a token in the repository folder and misses worktrees elsewhere.

### Keep organizations in their own file

`~/.pi/agent/neon-orgs.json` holds saved organizations and links:

```json
{
  "version": 1,
  "orgs": {
    "kaneo": { "token": "...", "baseUrl": "...", "managementKey": "...", "orgId": "org-..." }
  },
  "links": [{ "kind": "git", "path": "/home/me/kaneo/.git", "org": "kaneo" }]
}
```

Pi treats top-level keys in `auth.json` as providers, so extra entries there could confuse it.
Writes go to a temporary file with mode `0600` and then rename over the target, as the existing preference files do.
A missing file means no organizations. A file that exists but fails to parse is an error state, never an empty list.

### Identify a repository by its git directory

The matcher walks up from the real path of the working directory to the nearest `.git`.
A directory is the repository's identity. A file is a worktree pointer, so the matcher follows it to the main repository's git directory and requires that repository's worktree record to point back.
Without the check back, a downloaded folder could include a `.git` file that claims to belong to a linked repository and spend that organization's credits.
The worktree record must also sit inside the main repository's `.git/worktrees`, and the matcher does not follow a symlinked `.git`, because a folder could otherwise supply its own matching record.

The matcher reads these files directly and runs no subprocess.
Folders outside git match by path prefix, and the longest match wins.

### Resolve once per turn

Each extension instance holds the active organization in its own closure, which keeps separate sessions in one process apart.
It resolves at `session_start` and `before_agent_start`, so a link made in any terminal applies from the next prompt and one turn never mixes organizations.
Commands resolve on demand from `ctx.cwd`.

The state is `default`, `linked`, or `error`. The error state makes streams and tools fail before any network call.

### Record the organization in the session file

When the active organization differs from the last one recorded in the session, the extension calls `pi.appendEntry("neon-org", { org })` before the turn, with `null` for the default login.
`aggregateLocalSpend` reads entries in file order and assigns each cost to the latest record, or to the default login when there is none.
Records hold only the local name, because an organization saved without a management key has no known Neon ID.

Working out the organization later from the session's folder would fail once a worktree is deleted, and would reassign costs from before the link.

### Keep the linked organization's keys separate

Billing code receives one resolved context with the organization ID, management key, and display name.
For a linked organization the key comes only from its saved entry. `NEON_API_KEY` and the default key are never candidates, because they may belong to another organization.
Alert caches and shown thresholds reset when the organization changes.

### Name the organization in gateway errors

The wrapper appends `[Neon org: <name>]` to the error event's message.
It changes the event, not the HTTP response, because pi's Gemini adapter rejects a custom `fetch`.
The name goes at the end because pi recognizes some context-overflow errors only at the start of the message.

## Risks / Trade-offs

- [A Neon code path misses the override and bills the default organization] → Route every credential read through the shared resolver, and test each provider and tool with different default and linked tokens, asserting that the default token never appears in the request.
- [A token pasted under the wrong name] → With a management key, `/neon-org add` confirms which organizations the key can see, but the gateway has no documented way to report a token's owner. The live check confirms it through usage.
- [A repository moves and its link stops matching] → Requests would use the default login. `/neon-org` marks links whose path no longer exists, and the footer shows no organization.
- [Subagents that run in a separate clone] → They need their own link. Registered worktrees match without one.
- [Terminal input shows the pasted token] → Same as `/neon-login` today.
- [Organization removed after costs were recorded] → Its costs keep its recorded name and stay out of the default total. Saving a different organization under the same name would inherit them.

## Migration Plan

No migration. Users without `neon-orgs.json` see no change.
To roll back, install the previous version. It ignores the new file and session records, and all repositories use the default login again.

Ship in two pull requests before the next release: routing first, then billing.
Between them, billing commands in a linked repository would still report the default organization, so do not publish until both merge.
