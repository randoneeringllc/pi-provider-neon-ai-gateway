/**
 * Neon AI Gateway configuration constants and helpers.
 *
 * `NEON_AI_GATEWAY_TOKEN` holds the gateway token and
 * `NEON_AI_GATEWAY_BASE_URL` holds the branch endpoint.
 * `NEON_API_KEY` holds a separate Neon management API key used only for
 * /neon-balance lookups against the public console API.
 */

export const NEON_AI_GATEWAY_TOKEN_ENV = "NEON_AI_GATEWAY_TOKEN";
export const NEON_AI_GATEWAY_BASE_URL_ENV = "NEON_AI_GATEWAY_BASE_URL";
export const NEON_API_KEY_ENV = "NEON_API_KEY";
export const NEON_GEMINI_PROVIDER_ID = "neon-gemini";
export const NEON_PROVIDER_IDS = ["neon", "neon-anthropic", "neon-responses", NEON_GEMINI_PROVIDER_ID] as const;

export function isNeonProviderId(value: unknown): value is (typeof NEON_PROVIDER_IDS)[number] {
	return NEON_PROVIDER_IDS.some((id) => id === value);
}

/**
 * Base URL for the public Neon management API. Used by /neon-balance to
 * resolve the org spending limit and (on first run) the user's org id.
 */
export const NEON_API_BASE_URL = "https://console.neon.tech/api/v2";

/**
 * Normalize a user-supplied Neon branch base URL.
 *
 * - Trims whitespace
 * - Rejects non-http(s) schemes, embedded credentials, and query/fragment parts
 * - Strips trailing slashes and any trailing `/v1` segment so callers can
 *   append `/v1` themselves without producing `//v1`
 *
 * Throws on invalid input so bad config fails at login, not on the first request.
 */
export function normalizeNeonBaseUrl(value: string): string {
	const url = new URL(value.trim());
	if (url.protocol !== "https:" && url.protocol !== "http:") {
		throw new Error("Neon AI Gateway base URL must use http or https");
	}
	if (url.username || url.password) {
		throw new Error("Neon AI Gateway base URL must not contain credentials");
	}
	if (url.search || url.hash) {
		throw new Error("Neon AI Gateway base URL must not contain a query or fragment");
	}
	url.pathname = url.pathname.replace(/\/+$/u, "").replace(/\/v1$/u, "") || "/";
	return url.toString().replace(/\/+$/u, "");
}

export interface ResolveOptions {
	processEnv?: Record<string, string | undefined>;
	credentialEnv?: Record<string, string | undefined> | null;
}

/**
 * Resolve the effective Neon base URL, ready for a `/v1` suffix.
 *
 * Checks credentialEnv (stored credential) first, then processEnv (shell).
 * Returns undefined when neither is set.
 */
export function resolveNeonBaseUrl(options: ResolveOptions = {}): string | undefined {
	return resolveNeonBaseUrlWithPath(options, "/v1");
}

/**
 * Resolve the effective Neon base URL, ready for the Anthropic Messages
 * endpoint at `<base>/anthropic/v1/messages`.
 *
 * Same precedence as `resolveNeonBaseUrl`. Strips a trailing `/anthropic`
 * so a user-supplied base URL like `https://branch.example/anthropic`
 * resolves to `https://branch.example/anthropic` rather than
 * `https://branch.example/anthropic/anthropic`.
 */
export function resolveNeonAnthropicBaseUrl(options: ResolveOptions = {}): string | undefined {
	return resolveNeonBaseUrlWithPath(options, "/anthropic", ["/anthropic"]);
}

/**
 * Resolve the effective Neon base URL, ready for the OpenAI Responses
 * endpoint at `<base>/openai/v1/responses`.
 *
 * Same precedence as `resolveNeonBaseUrl`. Strips a trailing `/openai/v1` (or
 * `/openai`) so a user-supplied base URL like
 * `https://branch.example/openai/v1` resolves to `https://branch.example`
 * plus the canonical suffix rather than a doubled path.
 */
export function resolveNeonResponsesBaseUrl(options: ResolveOptions = {}): string | undefined {
	return resolveNeonBaseUrlWithPath(options, "/openai/v1", ["/openai/v1", "/openai"]);
}

export function resolveNeonGeminiBaseUrl(options: ResolveOptions = {}): string | undefined {
	return resolveNeonBaseUrlWithPath(options, "/gemini/v1beta", ["/gemini/v1beta", "/gemini"]);
}

export function resolveNeonDecisionBaseUrl(options: ResolveOptions = {}): string | undefined {
	return resolveNeonBaseUrlWithPath(options, "/typesafe/v1", ["/typesafe/v1", "/typesafe"]);
}

function resolveNeonBaseUrlWithPath(
	options: ResolveOptions,
	path: string,
	stripSuffixes: readonly string[] = [path],
): string | undefined {
	const fromCredential = options.credentialEnv?.[NEON_AI_GATEWAY_BASE_URL_ENV];
	const fromProcess = options.processEnv?.[NEON_AI_GATEWAY_BASE_URL_ENV];
	const raw = fromCredential || fromProcess;
	if (!raw) return undefined;
	const stripped = stripSuffixes.reduce(
		(acc, suffix) => acc.replace(new RegExp(`${escapeRegExp(suffix)}$`, "u"), ""),
		normalizeNeonBaseUrl(raw),
	);
	return `${stripped}${path}`;
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

export interface ResolveManagementKeyOptions {
	processEnv?: Record<string, string | undefined>;
	storedManagementKey?: string;
}

/**
 * Resolve the Neon management API key.
 *
 * Precedence: stored credential (from auth.json) over process environment.
 * Whitespace-only and empty values are treated as missing so the caller
 * can fall through to the next source without extra checks.
 */
export function resolveNeonManagementKey(options: ResolveManagementKeyOptions = {}): string | undefined {
	const fromStored = options.storedManagementKey?.trim();
	if (fromStored) return fromStored;
	const fromProcess = options.processEnv?.[NEON_API_KEY_ENV]?.trim();
	return fromProcess || undefined;
}
