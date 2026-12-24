# pi-provider-neon-ai-gateway

Pi extension that registers [Neon AI Gateway](https://neon.com/docs/ai-gateway/overview) as a model provider. Published to npm and listed in the pi package gallery at [pi.dev/packages](https://pi.dev/packages).

## Install

From npm:

```bash
pi install npm:pi-provider-neon-ai-gateway
```

Or from git:

```bash
pi install git:github.com/randoneeringllc/pi-provider-neon-ai-gateway
```

Or clone into an extensions directory:

```bash
git clone https://github.com/randoneeringllc/pi-provider-neon-ai-gateway ~/.pi/agent/extensions/neon-ai-gateway
```

For a one-off test:

```bash
pi -e /path/to/pi-provider-neon-ai-gateway/src/index.ts
```

## Configure

You can use AI Gateway on every Neon plan, including **Free**, with prepaid credits and a project in `aws-us-east-2`, `aws-us-east-1`, `aws-eu-central-1`, or `aws-ap-southeast-1`.
An organization admin can add a payment card and buy [prepaid credits](https://neon.com/docs/ai-gateway/prepaid-credits) from **$5** under **Billing > AI gateway credits** in the Neon Console without upgrading the Free plan.
Organization admins can enable [auto-reload](https://neon.com/docs/ai-gateway/prepaid-credits#automatic-top-up) on any plan, including Free, if Neon bills the organization directly by payment card.

### Mint a credential

The gateway token is a branch-scoped bearer (`nt_live_...`) with the `ai_gateway:invoke` scope. It's not your `napi_...` Neon API key. Pick one:

- `neon credentials create --scope ai_gateway:invoke` (or `neon env pull --file .env` to drop it into `.env` automatically)
- Console: Branch > **Credentials** under **Branch** > **Create credential** > check `ai_gateway:invoke`
- API: `POST /api/v2/projects/{project_id}/branches/{branch_id}/credentials` with `{"scopes": ["ai_gateway:invoke"]}`

The token is shown only once.

### Point pi at the gateway

```bash
export NEON_AI_GATEWAY_TOKEN="<token>"
export NEON_AI_GATEWAY_BASE_URL="https://br-your-branch.ai.c-2.us-east-2.aws.neon.tech"
pi
```

Or run `/neon-login` inside pi and paste both values to configure all Neon providers, including `neon-gemini`.
If you logged in before a provider was added, run `/neon-login` again, then `/reload`, to save its credentials.
`/neon-status` reports each provider's configuration and the resolved base URL.
`/neon-logout` removes the stored provider credentials; shell environment variables remain unchanged.

### Management key (optional)

The gateway token alone cannot query the Neon management API. To use the balance, spending-limit, and cap-guard commands below, run `/neon-login` and paste a separate Neon management API key (`napi_...`) when prompted. The key is stored on the same `neon` entry in `auth.json` under `managementKey` and is only sent to `console.neon.tech`. Set it via the shell instead with:

```bash
export NEON_API_KEY="napi_..."
```

A read-access key is enough for viewing. Changing the spending cap requires an organization **admin** key.

## Commands

| Command | Needs key | What it does |
|---|---|---|
| `/neon-login` | no | Store the gateway token, branch URL, and optional management key |
| `/neon-status` | no | Show token, base URL, management key, and cached org id |
| `/neon-logout` | no | Clear the stored credential |
| `/neon-balance` | yes | Show the real AI Gateway credit balance, spending cap, local spend, and headroom |
| `/neon-spending-limit` | yes | Show the org spending cap |
| `/neon-spending-limit set 50` | yes, admin | Set the cap to $50.00 (dollars, up to 2 decimals) |
| `/neon-spending-limit clear` | yes, admin | Remove the cap |
| `/neon-cap-block on` / `off` / `status` | yes | Opt-in guard for the local spending cap and current credit below $2 |
| `/neon-org list` | yes | List the orgs your management key can access |
| `/neon-org use <id\|name>` | yes | Switch the org that your default login's billing commands report on |
| `/neon-org` | no | Show the active org, why it is active, and saved orgs and links |
| `/neon-org add <name>` | no | Save another org's gateway token, URL, and optional management key |
| `/neon-org link <name>` | no | Use a saved org's credits in the current repository |
| `/neon-org unlink` | no | Return the current repository to your default login |
| `/neon-org remove <name>` | no | Delete a saved org and its links |
| `/neon-models` | no | List bundled Neon chat models with input, output, and cache-read pricing |
| `/neon-models live` | gateway token | List models enabled on the configured Gateway without changing the picker |
| `/neon-usage [project-id]` | yes | Show Gateway token totals by project, or by branch for one project |
| `/neon-catalog preferred` / `all` / `status` | no | Choose a deduplicated or full model catalog; reload to apply changes |
| `/neon-decide enable` / `disable` / `status` | no | Control the optional Jev decision tool; gateway credentials are required for calls |
| `/neon-embed enable` / `disable` / `status` | no | Control the optional Neon embedding tool |
| `/neon-search enable` / `disable` / `status` | no | Control the optional Neon web search tool |
| `/neon-limits` | no | Show the latest upstream rate-limit headers from 429 responses |

### `/neon-balance`

Fetches the real prepaid credit balance from `/organizations/{org_id}/billing/aigw_credits/balance` and the spending cap from `/organizations/{org_id}/billing/spending_limit`. Local spend is aggregated from the session JSONL files under `~/.pi/agent/sessions/` for `neon`, `neon-anthropic`, `neon-responses`, `neon-gemini`, and successful `neon_decide` and `neon_embed` tool calls.
Alerts, footer percentages, and the opt-in cap guard use that same combined local spend.

```text
Neon account balance:
  Org:           org-twilight-cake-44366159
  Spending cap:  $100.00
  Balance:       $77.77 (as of 2026-09-22 23:11 UTC)
  Local spend:   $1.62 across 45 sessions (since Sep 2026)
  Headroom:      $75.77 (conservative local estimate)
  Note:          Local spend ignores other machines and any Neon DB charges. Org-wide credit metering may be delayed.
```

`Headroom` takes the smaller known allowance: `max(0, cap - local spend)` and `max(0, current balance - $2)`.
If only one value is available, it uses that allowance; if neither is available, it omits headroom.
It shows headroom even when there are no completed local sessions.
Current prepaid balance already draws down as usage is metered, so headroom does not subtract cumulative local spend from it again.
This is a conservative local estimate, not guaranteed org-wide capacity: metering may be delayed, and concurrent requests can take the balance below $2 or negative.
See [Neon's prepaid credit rules](https://neon.com/docs/ai-gateway/prepaid-credits).

### Live models and usage

`/neon-models live` reads the [Gateway model list](https://neon.com/docs/ai-gateway/models) using your Gateway token.
It can show models that Pi does not register.
The default `/neon-models` stays offline and shows bundled prices.

`/neon-usage` shows Neon-reported token counts by project for the last seven complete UTC days.
Pass a project ID to see its branch totals, for example `/neon-usage calm-night-03860858`.
The command uses the selected organization from `/neon-org` or reads the first accessible organization without saving it.
It requires a management key and an [eligible paid plan](https://neon.com/docs/guides/consumption-metrics).
These counts can lag and contain no dollar costs or per-model totals.
Use `/neon-balance` for credit balance and this machine's estimated spend.

### Spending cap alerts

When a spending cap is configured, the extension warns once per session when local spend crosses 50%, 80%, and 95% of the cap. Alerts say "this machine" because the extension cannot observe usage from other machines.

### Footer status

The extension publishes a `neon-cap` status with the cap and this machine's percentage used, for example `$100.00 · 12%`.

To show it in the powerline footer, add a custom item and a layout slot in your pi config:

```nix
customItems = [
  { id = "nixos"; statusKey = "nixos"; excludeFromExtensionStatuses = true; }
  { id = "neon-cap"; statusKey = "neon-cap"; }
];

powerlineConfig.layout.left = [
  "custom:nixos"
  "model"
  "thinking"
  "shell_mode"
  "path"
  "git"
  "queue"
  "context_pct"
  "cost"
  "custom:neon-cap"
];
```

### Opt-in cap blocking

By default, alerts are advisory and blocking is off.
Enable the guard to refuse Neon requests when cumulative local spend reaches a known local comparison cap, or when known current prepaid balance is below $2:

```text
/neon-cap-block on
```

The setting persists in `auth.json` under `neon.capBlockEnabled`.
The cap compares only against this machine's cumulative local spend, not Neon's daily usage.
The credit check uses current balance independently of local spend; exactly $2 is allowed unless the local cap is reached.
A low-credit block tells you to add credits rather than wait for a temporary retry:

```text
Neon cap block: current prepaid balance $1.99 is below the $2.00 minimum. Add credits under Billing in the Neon Console to resume Gateway calls; a temporary retry does not replenish credits. No request was sent. Run /neon-cap-block off to disable this guard.
```

The guard covers Neon models, `neon_decide`, `neon_embed`, and `neon_search`. Models from other providers keep working.
It checks once per prompt, so a prompt that is already running can go past the limit.
A local-cap block reports local spend and the local comparison cap instead.
The guard requires a management key and a saved org, as before.
If cap or balance lookup fails, the other known condition still applies; if neither condition can be verified, the guard fails open.
Disabling this local guard does not bypass Gateway credit or usage limits.

### Use another org's credits in a repository

Neon charges usage to the org that owns the gateway token.
To spend a second org's credits in one repository, save that org once and link the repository:

```text
/neon-org add kaneo
/neon-org link kaneo
```

`add` asks for a gateway token created in that org, its gateway URL, and an optional management key.
`link` applies from your next prompt, and the footer shows `neon: kaneo`.
Everywhere else, pi keeps using your default login from `/neon-login` or the environment.

- A link covers the repository, its subfolders, and its git worktrees. Clones, submodules, and nested repositories need their own link.
- Outside git, a link covers the current folder and its subfolders.
- Model requests, `neon_decide`, `neon_embed`, `neon_search`, and `/neon-models live` all use the linked org.
- Pi never falls back to your default login in a linked repository. If the linked org's token or credits fail, you see an error that names the org.
- If you move a linked repository, link it again. Until then, it uses your default login. `/neon-org` marks links whose folder is missing.
- Pi stores saved orgs in `~/.pi/agent/neon-orgs.json`, readable only by you. Files in a repository cannot choose an org.
- Pi lists Neon models only when a default login exists, so keep one configured.
- `/neon-balance`, `/neon-usage`, `/neon-spending-limit`, cap alerts, and `/neon-cap-block` follow the linked org. They need that org's own management key and never use `NEON_API_KEY` or your default key for it.
- Local spend is counted per org from the first prompt after you link. Earlier costs stay with your default login.
- To add a management key or rotate a token later, run `/neon-org add <name>` again. Leave a field blank to keep its saved value.

### Multi-org

Outside linked repositories, `/neon-balance`, `/neon-spending-limit`, and the cap-alerts hook use the org persisted in `auth.json` under `neon.orgId`. To list or switch:

```text
/neon-org
/neon-org list
/neon-org use org-twilight-cake-44366159
/neon-org use My Org
```

The active org is marked with `*` in the list output. The first time you run one of these commands without a stored `orgId`, the extension auto-selects the first org returned by `/users/me/organizations` and persists it. `/neon-org use` matches case-insensitive on exact id or name.

## Use

```
/model
```

By default, each model appears once: `neon-responses` for supported OpenAI models, `neon-anthropic` for Claude, and `neon` for the remaining chat models.
Run `pi --list-models` to see available selections and `/neon-models` for chat-catalog pricing.

Gemini image generators that advertise image output and publish an image-output rate are excluded in both picker modes. Vision chat models that accept images and return text remain available.

To show every endpoint, including duplicates, run `/neon-catalog all`, then `/reload`.
Run `/neon-catalog preferred` and `/reload` to return to the default, or `/neon-catalog status` to see the saved and active modes.
The preference persists in `neon-catalog.json` under pi's agent directory.
Existing sessions that selected a hidden endpoint may fall back to another model on resume; select the preferred model or enable `all` mode and reload to restore the old selection.
If a preferred provider is unavailable, run `/neon-login` again and `/reload` to store credentials for all Neon providers.

### Web search (opt-in)

Run `/neon-search enable` to expose `neon_search`.
The setting persists in `neon-search.json` in pi's agent directory.
Run `/neon-search disable` to hide the tool and block new calls.

Pass a `query` of up to 4,000 characters, such as `{"query":"Find the latest PostgreSQL minor release notes on postgresql.org"}`.
The default backend uses GPT-6 Luna and requires a search.
Set `"backend": "gemini"` to use Gemini 3.8 Flash, which may answer without searching.
The tool labels unsourced answers, lists returned sources, and leaves Google redirect links unresolved.
Check the cited pages before acting on the answer.

Search reuses your Gateway credentials and sends only the supplied query, not the conversation.
Do not include secrets in the query.
Neon bills search requests; local spending estimates and cap alerts do not include these calls.
See [Neon's search grounding docs](https://neon.com/docs/ai-gateway/recipes/search-grounding).

### Embeddings (opt-in)

The `neon_embed` tool generates vectors through [Neon's embeddings endpoint](https://neon.com/docs/ai-gateway/embeddings).
It defaults to disabled; run `/neon-embed enable` to expose it and `/neon-embed disable` to hide it.
The preference persists separately from gateway credentials.

Pass `input` as text or an array of up to 150 nonempty strings, and optionally set `model` to `qwen3-embedding-0-6b` (default), `bge-large-en`, or `gte-large-en`.
The tool returns complete vectors and input-token usage; large batches can consume substantial context.
Neon bills each request, and recorded embedding usage contributes to local spending totals, alerts, and the opt-in cap guard.
`bge-large-en` silently drops input after 512 tokens, so split longer text before embedding.

### Decision models (opt-in)

The `neon_decide` tool uses [Neon's decision endpoint](https://neon.com/docs/ai-gateway/decisions) to classify, route, or score text, JSON, and images.
It defaults to **disabled**, so it does not compete with another decision tool such as `pi-jev`.

```text
/neon-decide enable
/neon-decide status
/neon-decide disable
```

Changes take effect immediately and persist in `neon-decisions.json` under pi's agent directory, normally `~/.pi/agent/`.
Disabling hides the tool and blocks new calls, including calls from stale declarations.
It does not cancel a request that already started, change your chat model, or disable tools from other packages.
The preference stays separate from gateway credentials and survives `/neon-logout`.

Enable the tool, then ask pi to call `neon_decide` with arguments such as:

```json
{
  "state": "I was charged twice. Please refund the duplicate payment.",
  "questions": {
    "refund": { "type": "noul", "instructions": "Is a refund requested?" },
    "department": {
      "type": "choice",
      "instructions": "Which team should handle this?",
      "criteria": { "billing": "Payments and refunds", "support": "Other requests" }
    },
    "severity": {
      "type": "score",
      "instructions": "How serious is the issue?",
      "criteria": ["Cosmetic", "Incorrect charge", "Cannot access service"]
    }
  }
}
```

`state` accepts text or a JSON object.
Each question returns a probability (`noul`), an option with probabilities (`choice`), or a numeric level with probabilities (`score`).
Choice and score questions need at least two options or levels.

For images, map an asset ID to a local PNG or JPEG path in `images`.
Put the same ID in `state` and refer to that state field in the question instructions:

```json
{
  "state": { "photo": "img-1" },
  "images": { "img-1": "./package.png" },
  "questions": { "damaged": { "type": "noul", "instructions": "Is the package in `photo` damaged?" } }
}
```

Relative paths resolve from the session working directory.
The tool reads and sends file contents to Neon; images count as billed input tokens.
Image files must total at most 24 MiB and the complete request must fit within 32 MiB.
Jev 1.14 and Jev 1.16 require images at least 280 × 280 pixels; OpenJev accepts smaller images.

| Model | Selection | Input price per million tokens |
|---|---|---|
| Jev 1.14 | Default, or `"model": "typesafeai-jev-1-14-0"` | $0.042 |
| Jev 1.16 | `"model": "typesafeai-jev-1-16-0"` | $0.042 |
| OpenJev (Qwen 3.5 4B) | `"model": "openjev-qwen35-4b"` | $0.042 |

Calls reuse `/neon-login` credentials or `NEON_AI_GATEWAY_TOKEN` and `NEON_AI_GATEWAY_BASE_URL`.
The tool sends supplied state, questions, and any images to `/typesafe/v1/systemone`, bills input tokens only, and reports usage in pi and local Neon spending totals.
Requests support cancellation, time out after 30 seconds, and do not retry automatically.
Decision models do not support chat or streaming and do not appear in the `/model` picker.

## Models

Sourced from [neon.com/models.json](https://neon.com/models.json). The catalog and its per-model capability table are generated: run `npm run update-models` after upstream changes. The capability table (which models reject `temperature`, which support tools) drives the payload cleanup in `src/stream.ts`.
Generated model costs include published context-length tiers, so pi uses the higher rate when input tokens, including cache tokens, exceed the model's threshold.
These remain estimates: missing cache rates fall back to the base rate, and GPT-5.5 Pro uses its input rate for cache reads because OpenAI publishes no cache discount.

The `neon` provider uses Chat Completions; `neon-anthropic` uses native Anthropic Messages; `neon-responses` uses `/openai/v1/responses`; `neon-gemini` uses `/gemini/v1beta` in all-endpoints mode.
`gpt-5-3-codex` and `gpt-5-5-pro` require the Responses endpoint, so they are exposed only on `neon-responses` ([Neon endpoint guidance](https://neon.com/docs/ai-gateway/models#which-endpoint-to-use)).
`neon-responses` also exposes GPT-5.1, GPT-5.2, GPT-5.4 and its Mini and Nano variants, GPT-5.5, and GPT-5.6 Luna, Sol, and Terra.
GPT-6.1 Terra, GPT-6 Sol, and GPT-6 Luna also use Responses by default, where requests can use tools without forcing reasoning off.
GPT-6.2 Astra, GPT-6.2 Sol, and GPT-6.3 Astra use Responses by default because their chat upstream rejects function tools at every reasoning effort.
On Responses they use `low` effort when Pi thinking is off, and Pi drops `temperature` and `top_p`, which they reject.
Pi also drops those two fields for GPT-6.1 Sol and GPT-6 Astra on Responses.
On Responses, GPT-6 Luna and Sol use `low` effort when Pi thinking is off because neither model accepts `none`.
These shared models remain available on chat completions in `/neon-catalog all` mode.
`gpt-6-1-sol` and `gpt-6-astra` also live on `neon-responses`: their chat upstream rejects function tools with every reasoning effort, including `none`, so tool use needs the Responses endpoint. Their chat entries stay for text-only use in `all` mode.

- **Anthropic**: claude-fable-5, claude-fable-5-1, claude-fable-5-2, claude-haiku-4-5, claude-haiku-5-5, claude-opus-4-1, claude-opus-4-5, claude-opus-4-6, claude-opus-4-7, claude-opus-4-8, claude-opus-5, claude-opus-5-5, claude-opus-5-6, claude-sonnet-4-5, claude-sonnet-4-6, claude-sonnet-5, claude-sonnet-5-5, claude-sonnet-5-6
- **OpenAI**: gpt-5-1, gpt-5-2, gpt-5-4, gpt-5-4-mini, gpt-5-4-nano, gpt-5-5, gpt-5-6-luna, gpt-5-6-sol, gpt-5-6-terra, gpt-6-1-sol, gpt-6-1-terra, gpt-6-2-astra, gpt-6-2-sol, gpt-6-3-astra, gpt-6-astra, gpt-6-luna, gpt-6-sol, gpt-oss-120b, gpt-oss-20b; plus `gpt-5-3-codex` and `gpt-5-5-pro` on `neon-responses`
- **Google**: gemini-3-1-flash-lite, gemini-3-1-pro, gemini-3-5-flash, gemini-3-5-flash-lite, gemini-3-7-flash, gemini-3-8-flash, gemini-3-flash, gemini-4-argon, gemini-4-carbon, gemini-4-hydrogen, gemini-4-neon, gemini-helium, gemma-3-12b
- **Meta**: llama-4-maverick, meta-llama-3-1-8b-instruct, meta-llama-3-3-70b-instruct
- **xAI**: grok-4-6, grok-4-7
- **Moonshot**: kimi-k3, kimi-k3-1-pro, kimi-k3-1-pro-fast
- **DeepSeek**: deepseek-v4-1-flash-1017, deepseek-v4-1-flash-1017-fast, deepseek-v4-1-flash-1214-fast
- **Alibaba**: qwen3-next-80b-a3b-instruct, qwen35-122b-a10b
- **ZhipuAI**: glm-5-2, glm-5-3, glm-5-3-flash, glm-5-4
- **TypeSafe decisions**: Jev 1.14, Jev 1.16, and OpenJev through the optional `neon_decide` tool, separate from chat

Claude models use native Anthropic Messages on `neon-anthropic`; chat completions on `neon` are available in `all` mode.
Claude Opus 5.6 and Claude Sonnet 5.6 use Anthropic Messages after live tool and thinking checks, though Neon's endpoint docs do not list them yet.
Both always think, so Pi thinking off uses low adaptive effort.
OpenAI Responses models use `neon-responses`; TypeSafe decision models use `neon_decide`.
This list is a snapshot; the generated catalog is the source of truth, so check `/neon-models` or `pi --list-models` for the current set.

All catalog models are available on every Neon plan, including Free, with prepaid credits; a separate access request is no longer required.

### Model compatibility

Gemini 3 streaming omits the rejected `stream_options` field.
Gemini 3 and 4 tool calls keep their opaque [thought signatures](https://ai.google.dev/gemini-api/docs/generate-content/thought-signatures) through saved history and replay, and a final `stop` becomes `tool_calls` only when that choice emitted tools.
Normal text stops and truncation stay unchanged.
The extension omits `reasoning_effort` for Gemini 4 chat requests, so these models use their default thinking behavior.
Pi's thinking selection does not control Gemini 4 reasoning depth on this endpoint.
Gemini 4 Hydrogen has a published input limit of 983,040 tokens and costs $1.50 per million input tokens and $7.50 per million output tokens.
For long Hydrogen sessions, set `compaction.models["neon/gemini-4-hydrogen"].reserveTokens` to at least `65536` in Pi settings so compaction starts near or below the input limit.
Carbon cost estimates use Neon's published rates per million tokens: $4 input, $20 output, and $0.20 cached input.

To use [native Gemini](https://neon.com/docs/ai-gateway/gemini) with Gemini 4 Argon, Carbon, or Neon, run `/neon-catalog all`, then `/reload`, and pick `neon-gemini`.
Use Pi with pi-ai 1.3.0 or later for Gemini 4 thinking levels.
The native route supports temperature and thinking levels, while Pi thinking off keeps the model's default thinking behavior.
If `GOOGLE_GENAI_USE_ENTERPRISE` or `GOOGLE_GENAI_USE_VERTEXAI` selects Vertex AI, unset the flag before using this route.
The Google SDK adapter does not expose HTTP response headers to `/neon-limits`.

Newer Claude models on `neon-anthropic` use these native thinking modes:

| Models | Thinking off | Thinking on |
|---|---|---|
| Opus 5.5, Fable 5/5.1/5.2 | Adaptive, low effort; off is unavailable | Adaptive, requested effort |
| Sonnet 5.5 | `between_tools` | Adaptive, requested effort |
| Opus 4.7/4.8/5, Sonnet 5, Haiku 5.5 | Disabled | Adaptive, requested effort |

Fable 5.2 native support is live-tested for streaming, tool replay, and adaptive thinking, including the low-effort fallback when pi thinking is off.
Neon's native endpoint docs do not yet list Fable 5.2; the gateway rejects disabled thinking.
Claude chat completions omit `reasoning_effort`, so use `neon-anthropic` to select Fable's thinking effort.
Other Claude models keep the pinned SDK's existing thinking behavior.
See [Neon's native thinking reference](https://neon.com/docs/ai-gateway/anthropic-messages#extended-thinking).

Newer Claude models tie each thinking block to the system prompt and tools it was written under.
After `/reload` or a tool change, they reject earlier thinking with `The block is bound to a different conversation`.
The extension then resends the request once without the earlier thinking blocks and keeps removing them for the rest of that pi session.
Claude loses that earlier reasoning, and prompt caching restarts, but new thinking stays.
Neon's gateway rejects Anthropic's `thinking.block_binding` setting, so the extension removes the blocks itself.

On chat completions, these models accept function tools only with `reasoning_effort: "none"`: gpt-5-4, gpt-5-4-mini, gpt-5-4-nano, gpt-5-5, gpt-5-6-luna, gpt-5-6-sol, gpt-5-6-terra, gpt-6-1-terra, gpt-6-luna, and gpt-6-sol.
The extension sets `none` automatically when tools are present; reasoning without tools keeps the requested effort.
Function tools cannot work on chat for `gpt-6-1-sol` and `gpt-6-astra` (they reject `none` too); use `neon-responses` for tool-driven work with those models.
GPT-OSS, Llama, Qwen, and Gemma models get `max_completion_tokens` renamed to `max_tokens`, which their upstream requires.
Gemini 3/4, `gemma-3-12b`, and `qwen35-122b-a10b` receive `system` in place of pi's `developer` message role.

## Errors

The gateway speaks standard OpenAI Chat Completions. Common status codes:

| Status | What it means |
|---|---|
| 400 | Bad request. Notable: OpenAI models reject requests with more than 128 tools (`Invalid 'tools': array too long`) |
| 401 | Missing or invalid token |
| 403 | Token lacks `ai_gateway:invoke` scope, or branch isn't in credential lineage |
| 413 | Body exceeds 32 MiB |
| 429 | Short-window rate limit, daily spend cap, or prepaid balance below $2. Check the cause before retrying |
| 502 | Upstream blip, retry |

For 429 responses, [Neon's prepaid credit docs](https://neon.com/docs/ai-gateway/prepaid-credits#usage-limits) distinguish:

- **Short-window limits:** honor `Retry-After`, which points to the next minute.
  Any `x-ratelimit-*` headers come from the upstream provider, not Neon's limits.
- **Daily spend cap:** defaults to $20 per day and may vary by account.
  A short-window retry does not reset it; wait for the daily allowance or request a limit increase.
- **Depleted credit:** new calls return 429 while current balance is below $2.
  Add credits in the Neon Console; retrying alone does not replenish them.

The default token limit is 200,000 TPM for input and output separately, and may vary by account.
Balance draws down as usage is metered and can go negative with concurrent requests.
These are Gateway limits, separate from the opt-in cumulative local-spend guard.
This extension does not add automatic retries for these conditions.

Full table: [chat completions reference](https://neon.com/docs/ai-gateway/chat-completions#error-handling).

### Tool limit (128) on OpenAI models

OpenAI models through the gateway accept at most 128 tools per request; the upstream rejects anything more with a 400 `Invalid 'tools': array too long` error (live-verified on `gpt-6-luna` at 129 tools; Gemini, Claude, Kimi, and GLM accept more). A pi session with many extensions and MCP servers can cross this limit, and subagent sessions inherit the full toolset. When it happens, the extension appends the remedy to the error: disable MCP servers or unused tools, or switch to a non-OpenAI model. Pi's `--exclude-tools` and `pi config` (disable an extension or MCP server) reduce the tool count.

## What the extension does

The gateway accepts OpenAI Chat Completions but rejects different params per upstream model. The extension wraps `openAICompletionsApi` and:

- Strips `$schema` markers from `tools[].function.parameters` and `response_format.json_schema.schema`
- Removes unsupported OpenAI fields (`store`, `prompt_cache_key`, `prompt_cache_retention`)
- Per-model cleanup of `frequency_penalty`, `presence_penalty`, `seed`, `stop`, `temperature`, `top_p`, `reasoning_effort`
- Enriches the upstream 128-tool rejection with its remedy, and 429 account-quota errors with `Retry-After`
- Translates GPT-OSS harmony `[{ type: "text" }, { type: "reasoning" }]` into flat `content` + `reasoning_content`
- Unwraps Neon's `{ error: { message } }` envelope

Beyond request handling, the extension adds local spend tracking, spending cap alerts, real AI Gateway balance lookup, rate-limit header capture, model pricing, and an opt-in turn guard. See [Commands](#commands).

## Develop

```bash
npm ci
npm test               # unit tests
npm run check          # type check
npm run test:smoke     # hits a real Neon endpoint (needs NEON_AI_GATEWAY_TOKEN + NEON_AI_GATEWAY_BASE_URL)
```

Smoke tests use the extension's adapters and bill real gateway usage.
Choose a provider explicitly to compare the same Claude model on both endpoints:

```bash
npm run test:smoke -- claude-sonnet-4-6 --provider neon
npm run test:smoke -- claude-sonnet-4-6 --provider neon-anthropic --tools
npm run test:smoke -- gpt-5-5-pro --provider neon-responses --tools --thinking
npm run test:smoke -- gemini-4-neon --provider neon-gemini --tools --thinking
npm run test:smoke -- gpt-6-luna --provider neon --tools --thinking
npm run test:smoke -- gemini-3-8-flash --provider neon --tools
npm run test:smoke -- gemini-4-argon --provider neon --tools
npm run test:smoke -- claude-sonnet-5-5 --provider neon-anthropic --tools --thinking
```

Without `--provider`, Claude models use `neon-anthropic`, the two Responses-only models use `neon-responses`, and everything else uses `neon`.
`--tools` checks one local echo-tool call and its follow-up reply, with at most two requests.
The check fails on gateway errors, missing or unexpected tool calls, truncated responses, or a reply other than `smoke test ok`.
Luna chat-completions tool calls use `reasoning_effort: "none"`, even with `--thinking`, because the gateway requires it.

Decision smoke tests use the same request helper as the tool and accept environment or stored Neon credentials:

```bash
npm run test:smoke:decisions -- typesafeai-jev-1-14-0
npm run test:smoke:decisions -- openjev-qwen35-4b
```

These explicit smoke commands make paid requests even when the agent-facing decision tool is disabled.

## Docs

- [Overview](https://neon.com/docs/ai-gateway/overview)
- [Authentication](https://neon.com/docs/ai-gateway/authentication)
- [Model catalog](https://neon.com/docs/ai-gateway/models)
- [Chat completions](https://neon.com/docs/ai-gateway/chat-completions)
- [Decisions](https://neon.com/docs/ai-gateway/decisions)
- [Troubleshooting](https://neon.com/docs/ai-gateway/troubleshooting)

## License

GPL-3.0. See [LICENSE](./LICENSE).
