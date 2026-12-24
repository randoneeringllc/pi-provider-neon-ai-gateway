# Changelog

All notable changes to `pi-provider-neon-ai-gateway` are documented here. Versions follow [Semantic Versioning](https://semver.org/).

## Unreleased

### Added

- Per-repository organizations. `/neon-org add` saves another org's gateway token, and `/neon-org link` makes a repository and its worktrees use that org's credits for models, tools, and `/neon-models live`. Linked repositories never fall back to your default login. The footer names the linked org.
- Billing per organization. In a linked repository, `/neon-balance`, `/neon-usage`, `/neon-spending-limit`, cap alerts, and `/neon-cap-block` use the linked org's own management key, and local spend is counted per org from the first prompt after linking.
- Claude Opus 5.6 and Claude Sonnet 5.6 on `neon-anthropic`, with live-tested streaming, tool replay, and adaptive thinking. Both models reject disabled and budget thinking, so Pi thinking off uses low adaptive effort. Neon's native endpoint docs do not yet list these models.
- GPT-6.2 Astra, GPT-6.2 Sol, and GPT-6.3 Astra on `neon-responses` with tool calls and reasoning effort. Their chat entries reject function tools, so the preferred catalog now lists them on Responses. Pi thinking off maps to `low`, and GPT-6.2 Astra tops out at `xhigh`.
- 11 chat models from `https://neon.com/models.json`: `claude-opus-5-6`, `claude-sonnet-5-6`, `deepseek-v4-1-flash-1017`, `deepseek-v4-1-flash-1017-fast`, `deepseek-v4-1-flash-1214-fast`, `gemini-helium`, `glm-5-4`, `gpt-6-2-astra`, `gpt-6-2-sol`, `gpt-6-3-astra`, and `kimi-k3-1-pro-fast`. Neon publishes $0 prices for Claude 5.6, DeepSeek V4.1 Flash 1214 Fast, and Kimi K3.1 Pro Fast, so local spend tracking counts them as free.
- Jev 1.16 (`typesafeai-jev-1-16-0`) for `neon_decide` at $0.042 per million input tokens.
- `/neon-models live` lists models enabled on the configured Gateway without changing the model picker. `/neon-usage [project-id]` shows seven days of Neon-reported token counts by project or branch on eligible paid plans.
- Optional `neon_search` tool with OpenAI and Gemini backends, source links, and persistent `/neon-search` controls. The tool defaults to off.
- Gemini 4 Neon on `neon-gemini` in all-endpoints mode, with native temperature and thinking controls. Gemini 4 Hydrogen stays on Chat Completions.
- Opt-in `neon-gemini` provider for Gemini 4 Argon and Carbon in the all-endpoints catalog, with native temperature and thinking controls. The default chat routes stay unchanged. If you use stored credentials, run `/neon-login` again, then `/reload`.
- GPT-6.1 Terra, GPT-6 Sol, and GPT-6 Luna on `neon-responses`, with native reasoning effort and tool replay. Chat Completions remains available in the all-endpoints catalog and still forces `reasoning_effort: "none"` for tool calls.
- Gemini 4 Neon (`gemini-4-neon`) and Gemini 4 Hydrogen (`gemini-4-hydrogen`) on Chat Completions, with published token limits and pricing.

- Claude Fable 5.2 (`claude-fable-5-2`) with published limits and pricing, plus live-tested native Messages streaming, tools, and adaptive thinking. Thinking off uses low adaptive effort because the gateway rejects disabled thinking; Neon's native endpoint docs do not yet list this model.
- Gemini 4 Carbon (`gemini-4-carbon`) with published limits, Gemini 4 payload cleanup, and thought-signature replay. Chat keeps the model's default thinking.
- Kimi K3.1 Pro (`kimi-k3-1-pro`) with Neon's published token rates and catalog limits.

- `/neon-catalog preferred|all|status` switches between a deduplicated model picker and all gateway endpoints after `/reload`.
- `neon-responses` exposes 12 additional GPT-5 models with catalog pricing, context limits, and supported reasoning-effort mappings.
- `neon_decide` accepts local PNG and JPEG assets for image questions, with Jev's required image opt-in header.
- Optional `neon_embed` tool and persistent `/neon-embed` controls for Neon's embedding models, with batched text input and input-token cost reporting.
- The upstream 128-tool rejection on OpenAI models (`400 Invalid 'tools': array too long`) now carries an actionable remedy in the streamed error: disable MCP servers or unused tools, or switch to a non-OpenAI model. Verified against the live gateway on `gpt-6-luna` (129+ tools fails, 128 passes; Gemini, Claude, Kimi, and GLM accept more), documented in the README Errors section.
- Optional `neon_decide` tool for Jev 1.14 and OpenJev on `/typesafe/v1/systemone`, with typed `noul`, `choice`, and `score` questions, structured answers, cancellation, and a 30-second timeout.
- `/neon-decide enable`, `disable`, and `status` control the tool immediately and persist the preference across sessions. Decision support defaults to disabled so users can keep another decision integration such as `pi-jev`.
- Decision calls reuse gateway credentials, report input-only costs in pi, and contribute to local Neon spending totals. `npm run test:smoke:decisions -- <model-id>` checks the live decision API.
- Gemini 4 Argon (`gemini-4-argon`) with upstream limits, modalities, capabilities, and pricing.
- `/neon-login` stores credentials for both `neon` and `neon-anthropic`, `/neon-status` reports each provider, and `/neon-logout` removes both stored credentials.
- Local spend, cap alerts and blocking, footer percentages, and rate-limit capture now include Anthropic provider responses.
- 13 new Claude chat models from `https://neon.com/models.json`: `claude-fable-5`, `claude-fable-5-1`, `claude-haiku-4-5`, `claude-sonnet-4-5`, `claude-sonnet-4-6`, `claude-sonnet-5`, `claude-opus-4-1`, `claude-opus-4-5`, `claude-opus-4-6`, `claude-opus-4-7`, `claude-opus-4-8`, `claude-opus-5`, `claude-opus-5-5`. Regenerate the catalog with `npm run update-models`.
- `neon-anthropic` provider exposes the same 13 Claude models on the `/anthropic/v1/messages` endpoint. Use it from the `/model` picker to get extended thinking (budget-based or adaptive, depending on the model) and prompt caching (`cache_control` on content blocks), neither of which chat completions can forward. Reuses the same `NEON_AI_GATEWAY_TOKEN` and branch URL; pricing and capability metadata are shared with the chat catalog.
- 9 more chat models from `https://neon.com/models.json`: `claude-haiku-5-5`, `claude-sonnet-5-5`, `gemini-3-7-flash`, `gemini-3-8-flash`, `glm-5-3`, `gpt-6-1-sol`, `gpt-6-luna`, `gpt-6-sol`, `grok-4-7`. Regenerate the catalog with `npm run update-models`.
- `neon-anthropic` provider now also covers `claude-haiku-5-5` and `claude-sonnet-5-5`. The set is hardcoded in `scripts/update-models.ts` and reconciled with the upstream Anthropic Messages docs.
- `npm run test:smoke` supports `--provider neon|neon-anthropic` and `--tools` for an echo-tool round trip. Both paths use the extension adapters. Without `--provider`, Claude uses Anthropic Messages and other models use chat completions.
- The model catalog generator skips upstream entries marked `released: false`, so announced-but-unavailable models cannot reach the picker on a regen. An absent flag keeps the entry for backward compatibility.
- `neon-responses` provider exposes `gpt-5-3-codex` and `gpt-5-5-pro` on the `/openai/v1/responses` endpoint, the two models Neon's chat completions endpoint cannot serve. Each catalog entry carries a `thinkingLevelMap` derived from the upstream effort options, clamping unsupported pi thinking levels upward so `gpt-5-5-pro` never receives `none`. Reuses the same `NEON_AI_GATEWAY_TOKEN` and branch URL; `/neon-login` now stores credentials for all three providers (re-run it, then `/reload`, if you logged in before this update).
- The generated catalog now carries the cache prices Neon publishes: 47 of 55 chat models have a real `cacheRead`, 22 also have `cacheWrite`, and models without published cache pricing keep 0. `/neon-models` shows the real cache-read rates instead of dashes.

### Changed

- Removed `gemini-3-6-flash`, which no longer appears in Neon's published catalog. Use `gemini-3-7-flash` instead.
- Updated prices from `https://neon.com/models.json`. Gemini 4 Hydrogen now costs $1.50 input, $7.50 output, and $0.075 cache read per million tokens instead of $0. Grok 4.7 drops from $2.50/$7.50 to $2/$6. Grok 4.6 and Grok 4.7 charge $4 input, $12 output, and $1 cache read above 200,000 input tokens. Claude Sonnet 5.5 cache reads drop from $0.20 to $0.10 on chat and Anthropic Messages.
- Removed the retired `gpt-5`, `gpt-5-mini`, and `gpt-5-nano` models from Chat Completions and Responses. Use `gpt-5-4`, `gpt-5-4-mini`, and `gpt-5-4-nano` instead. The default smoke test now uses `gpt-5-4-mini`.
- The chat catalog no longer lists `deepseek-v4-1-flash`, which is absent from Neon's published catalog.
- Regenerated the model catalog and removed Inkling, which no longer appears in Neon's catalog.
- The default model catalog shows one preferred endpoint per model: Responses for supported OpenAI models, native Anthropic Messages for Claude, and Chat Completions for other models.
- Older sessions that selected a hidden endpoint may fall back on resume; enable the all-endpoints catalog and reload to restore those entries.
- Upgraded the pinned `@earendil-works/pi-ai` and `@earendil-works/pi-coding-agent` dev dependencies from 0.85.1 to 1.3.0. The stream adapters now normalize context through the SDK's `normalizeContext`, and the generated catalog builders use a shared base because 1.3.0 turns `Model.compat` into a discriminated union. The gateway-specific workarounds (Gemini signatures, Claude thinking modes, error wrapping) are all still needed against 1.3.0 and stay in place.
- `scripts/update-models.ts` owns the `ANTHROPIC_MODEL_IDS` set and emits the `ANTHROPIC_MODELS` array in the generated `src/models.ts`. The next regen no longer drops the anthropic catalog.

### Fixed
- npm publishing uses the current GitHub repository URL so npm can verify release provenance.
- Chat catalog generation skips Gemini image generators without hiding image-input chat models.

- Gemini 4 Carbon cost estimates now use the published rates of $4 input, $20 output, and $0.20 cached input per million tokens instead of zero.

- Cap blocking checks current prepaid credit below $2 separately from the cumulative local-spend cap, including when only one limit is available.
- `/neon-balance` headroom reserves $2 without subtracting local spend from current credit again, handles negative balances, and labels delayed org-wide metering.
- README 429 guidance separates temporary rate limits, daily caps, and credit top-ups.
- README eligibility and credit purchase guidance now includes Free-plan AI Gateway access without upgrading, with purchases from $5 and paid-only auto-reload.
- Kimi K3.1 Pro cost estimates use Neon's published rates of $2 input, $10 output, and $0.20 cached input per million tokens instead of zero.
- Successful `neon_embed` calls now count toward local Neon spending, alerts, and cap blocking.
- Generated chat, Anthropic, and Responses model costs include Neon's published long-context tiers for pi's usage estimates.
- Gemini 3/4, Gemma 3 12B, and Qwen 3.5 122B chat requests map `developer` messages to `system` for upstream compatibility.
- Llama, Qwen, and Gemma chat requests use `max_tokens` in place of the upstream-rejected `max_completion_tokens`.
- GPT-5.5 Pro cached input uses the standard $30 per million token rate for local cost estimates; OpenAI publishes no cached-input discount for this model.
- Decision and embedding model types cannot enter the chat catalog, even when their family does not identify them as non-chat. Jev models no longer generate invalid chat entries with zero token limits.
- Gemini 4 tool calls preserve thought signatures through saved history and normalize a final `stop` after tools to `tool_calls`. A live tool round trip reproduces the missing normalization before the fix and passes afterward.
- Gemini 4 requests omit the gateway-rejected `reasoning_effort` field. The model uses its default thinking behavior; pi's thinking selection cannot change its reasoning depth through chat completions.
- Gemini 3 streaming omits the gateway-rejected `stream_options` field without disabling streaming.
- Gemini tool calls preserve opaque thought signatures through saved assistant history and tool replay, and normalize a final `stop` to `tool_calls` only after that choice emits tools.
- Newer native Claude models use adaptive thinking with `output_config.effort`, Sonnet 5.5 uses `between_tools` when thinking is off, and unsupported sampling stays out of native requests.
- Re-running `/neon-login` preserves the saved cap-block setting.
- GPT-6 Luna tool calls use `reasoning_effort: "none"` on chat completions, matching the existing GPT-5.6 Luna workaround. Live tool tests confirm the gateway requires and accepts it.
- The `reasoning_effort: "none"` chat tool workaround now covers the whole live-verified family: gpt-5-4, gpt-5-4-mini, gpt-5-4-nano, gpt-5-5, gpt-5-6-luna, gpt-5-6-sol, gpt-5-6-terra, gpt-6-luna, and gpt-6-sol all reject function tools with any other effort.
- `gpt-6-1-sol` and `gpt-6-astra` are exposed on `neon-responses`. Their chat upstream rejects function tools with every reasoning effort, `none` included, so tool-driven use needs the Responses endpoint; their chat entries stay for text-only use (live-verified both ways).
- Every gpt-oss request sent `max_completion_tokens`, which the gpt-oss upstream rejects as an unknown field. The transform renames it to `max_tokens`; live checks pass on plain, tool, and thinking requests for both gpt-oss-120b and gpt-oss-20b.
- `claude-opus-5-5` returned an empty string when it reasoned. The Neon gateway sends `message.content` as a list of `reasoning` and `text` blocks; pi-ai's openai-completions parser expects a string. The streaming normalizer flattens the list into the `content` plus `reasoning_content` shape the `gpt-oss` harmony adapter uses.
- `gemini-3-7-flash` and `gemini-3-8-flash` no longer send `frequency_penalty` and `presence_penalty` to the gateway. The two Gemini branches in `transformNeonPayload` collapsed into one `/^gemini-3-/u` regex so every Gemini 3 model inherits the same penalty stripping, with a regression test that loops the catalog.

### Notes

- The catalog omits `"none"` from GPT-6 Luna's reasoning options, but the gateway requires it for chat-completions tool calls. Default and `"low"` effort return 400; `"none"` passes the live tool round trip. Reasoning without tools stays unchanged.
- Opus 5.5 and Fable 5/5.1 cannot disable native thinking, so the extension uses low adaptive effort when thinking is off in pi.
- Haiku 5.5's native endpoint rejects budget-based thinking despite its catalog metadata; live tool checks pass with adaptive thinking and low effort.

## v0.3.0 - 2026-09-23

### Added

- `/neon-org list` shows every org the management key can access, with the active org marked.
- `/neon-org use <id|name>` switches the active org and persists it under `neon.orgId` in `auth.json`. Match is case-insensitive on exact id or name.
- `/neon-balance` and `/neon-spending-limit` now resolve the active org through `resolveActiveOrg`. When `neon.orgId` is absent, the extension auto-selects the first org from `/users/me/organizations` and persists it. When set, the extension uses it directly without re-discovering.
- `.github/CODEOWNERS` with `@randoneering` as the default reviewer for the repository.

### Documentation

- README rewritten to document `/neon-balance`, `/neon-spending-limit`, `/neon-cap-block`, `/neon-models`, `/neon-limits`, and `/neon-org`. The old "prepaid balance is not exposed" claim is replaced with the real `aigw_credits/balance` endpoint and the real command output.
- Nix config snippet for the `neon-cap` powerline-footer status added.

## v0.2.3 - 2026-09-23

### Added

- Real AI Gateway credit balance in `/neon-balance` via the `GET /organizations/{org_id}/billing/aigw_credits/balance` endpoint. The output now shows the balance with its `as_of` timestamp and recomputes `Headroom` using the smaller of the spending cap and the credit balance.
- `/neon-cap-block on` / `off` / `status` opt-in guard that prevents agent turns when local spend reaches the binding limit. Disabled by default. Persists `capBlockEnabled` on the existing `neon` auth entry. Fails open when the management API cannot verify the limit.
- `/neon-models` lists every Neon model with input, output, and cache-read pricing per million tokens.
- `/neon-limits` shows the latest upstream rate-limit headers (`Retry-After`, `X-Ratelimit-{Limit,Remaining,Reset}-{Requests,Tokens}`) captured by the `after_provider_response` hook.
- `neon-cap` status published to the powerline-footer extension so the cap and local-spend percentage render in the footer without changing the picker.

## v0.2.2 - 2026-09-23

### Added

- Cap-threshold notifications via a `before_agent_start` hook. The hook warns once per session when local Neon spend crosses 50%, 80%, or 95% of the configured spending cap. The cap is cached for 15 minutes so the hook does not hit the management API on every turn.

## v0.2.1 - 2026-09-22

### Fixed

- Claude sessions on `neon-anthropic` no longer fail on every turn with `The block is bound to a different conversation` after `/reload` or a tool change. The extension resends once without the earlier thinking blocks, then keeps removing them for that session.
- `/neon-cap-block` now refuses Neon model and tool requests. Before, it only added a message that said the turn was prevented, and the request still went out. Models from other providers keep working while it blocks.
- GPT-6.1 Sol and GPT-6 Astra on `neon-responses` no longer fail with `400 Unsupported parameter: 'temperature'` when a temperature or `top_p` is set. Pi now drops both fields for these models.
- `neon_decide` image requests on Jev 1.16 now send the `TypeSafe-Danger-Zone-Images` opt-in header. Without it, the gateway returned `400 Images are experimental`. Live testing shows Jev 1.16 also needs images at least 280 × 280 pixels.
- 429 `REQUEST_LIMIT_EXCEEDED` responses now surface the `Retry-After` value as `; retry after Ns` in the streamed error message. The helper is no-op when `Retry-After` is missing, malformed, zero, non-positive, or when the 429 has a different error code.

## v0.2.0 - 2026-09-22

### Added

- `/neon-balance` shows the org spending cap and this machine's cumulative Neon spend. The cap is read from the public Neon management API at `/organizations/{org_id}/billing/spending_limit`. Local spend is aggregated from session JSONL files under `~/.pi/agent/sessions/`. Requires a separate `napi_...` management key, prompted optionally by `/neon-login` or accepted via the `NEON_API_KEY` env var.
- `/neon-login` now optionally prompts for a Neon management API key. `/neon-status` reports whether the key and a cached org id are configured.
- `/neon-spending-limit` shows the current org spending cap and caches the resolved org id in `auth.json` for reuse by `/neon-balance`.

### Fixed

- Fall back to the process environment when a stored gateway URL is empty.
- Reject shell-expression tokens during `/neon-login` instead of allowing pi to evaluate them.
- Return a streamed configuration error for malformed gateway base URLs.
- Harden SSE handling for partial lines, leading whitespace, multiline data, and passthrough lines.
- Normalize flat and JSON error responses consistently, including responses without a standard JSON content type.
- Reconcile model metadata with Neon's catalog and apply model-specific request field rules.
- Keep the GPT-5.6 Luna tool workaround that forces `reasoning_effort: "none"`.
- Pin the tested pi core packages and add package and release workflow checks.

## v0.1.3 - 2026-09-19

### Added

- Documentation: `AGENTS.md` linking to the Neon AI Gateway docs.
- Project guidance for pull requests and agents.

### Fixed

- Harden gateway config validation and stream handling.

## v0.1.2 - 2026-09-19

### Fixed

- Internal hardening of the request transformer and stream normalizer.

## v0.1.1 - 2026-09-18

### Fixed

- Initial fixes after the first npm publish.

## v0.1.0 - 2026-09-18

### Added

- Initial release of `pi-provider-neon-ai-gateway`.
- Registers the Neon AI Gateway as a model provider in pi.
- Commands: `/neon-login`, `/neon-status`, `/neon-logout`.
- Per-model cleanup of OpenAI fields that Neon's upstream rejects (`store`, `prompt_cache_key`, `prompt_cache_retention`, `frequency_penalty`, `presence_penalty`, `seed`, `stop`, `temperature`, `top_p`, `reasoning_effort`).
- GPT-OSS harmony-to-flat-content translation.
- Neon `{ error: { message } }` envelope unwrapping.
- Supports all 34 Neon AI Gateway models at the time of release.
