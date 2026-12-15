import { Type } from "@earendil-works/pi-ai";
import { validateGatewayToken } from "./auth.js";
import { NEON_AI_GATEWAY_TOKEN_ENV, resolveNeonGeminiBaseUrl, resolveNeonResponsesBaseUrl } from "./config.js";

const MAX_QUERY_LENGTH = 4_000;
const TIMEOUT_MS = 60_000;

export const searchParameters = Type.Object({
	query: Type.String({ minLength: 1, maxLength: MAX_QUERY_LENGTH }),
	backend: Type.Optional(Type.Union([Type.Literal("openai"), Type.Literal("gemini")])),
}, { additionalProperties: false });

interface SearchSource {
	title: string;
	url: string;
	domain?: string;
}

interface SearchResult {
	answer: string;
	searched: boolean;
	queries: string[];
	sources: SearchSource[];
}

interface SearchOptions {
	credential?: { key?: string; env?: Record<string, string | undefined> };
	signal?: AbortSignal;
}

function record(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function list(value: unknown): unknown[] {
	return Array.isArray(value) ? value : [];
}

function strings(value: unknown): string[] {
	return list(value).filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "");
}

function addSource(sources: Map<string, SearchSource>, url: unknown, title: unknown, domain?: unknown): void {
	if (typeof url !== "string" || sources.has(url)) return;
	const parsed = URL.parse(url);
	if (!parsed || !["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) return;
	sources.set(url, {
		title: typeof title === "string" && title.trim() ? title : typeof domain === "string" && domain.trim() ? domain : parsed.hostname,
		url,
		...(typeof domain === "string" && domain.trim() ? { domain } : {}),
	});
}

function parseOpenAISearch(value: unknown): SearchResult {
	const response = record(value);
	if (response.status !== "completed") throw new Error("Neon OpenAI search did not complete.");
	const sources = new Map<string, SearchSource>();
	const queries = new Set<string>();
	const text: string[] = [];
	let searched = false;
	for (const entry of list(response.output).map(record)) {
		if (entry.type === "web_search_call" && entry.status === "completed") {
			searched = true;
			const action = record(entry.action);
			if (action.type === "search") {
				for (const query of strings(action.queries)) queries.add(query);
				if (typeof action.query === "string" && action.query.trim()) queries.add(action.query);
			}
		}
		if (entry.type !== "message") continue;
		for (const part of list(entry.content).map(record)) {
			if (part.type !== "output_text" || typeof part.text !== "string") continue;
			text.push(part.text);
			for (const annotation of list(part.annotations).map(record)) {
				if (annotation.type === "url_citation") addSource(sources, annotation.url, annotation.title);
			}
		}
	}
	return { answer: text.join("\n").trim(), searched: searched || sources.size > 0, queries: [...queries], sources: [...sources.values()] };
}

function parseGeminiSearch(value: unknown): SearchResult {
	const candidate = record(list(record(value).candidates)[0]);
	const parts = list(record(candidate.content).parts).map(record);
	const answer = parts.flatMap((part) => part.thought !== true && typeof part.text === "string" ? [part.text] : []).join("").trim();
	const metadata = record(candidate.groundingMetadata);
	const sources = new Map<string, SearchSource>();
	for (const chunk of list(metadata.groundingChunks).map(record)) {
		const web = record(chunk.web);
		addSource(sources, web.uri, web.title, web.domain);
	}
	const queries = [...new Set(strings(metadata.webSearchQueries))];
	return { answer, searched: queries.length > 0 || sources.size > 0, queries, sources: [...sources.values()] };
}

export async function requestNeonSearch(value: unknown, options: SearchOptions = {}): Promise<SearchResult> {
	const args = record(value);
	if (typeof args.query !== "string" || !args.query.trim() || args.query.length > MAX_QUERY_LENGTH) {
		throw new Error(`Neon search needs a nonempty query of at most ${MAX_QUERY_LENGTH} characters.`);
	}
	const backend = args.backend ?? "openai";
	if (backend !== "openai" && backend !== "gemini") throw new Error("Neon search backend must be openai or gemini.");
	const token = options.credential?.key?.trim() || options.credential?.env?.[NEON_AI_GATEWAY_TOKEN_ENV]?.trim() || process.env[NEON_AI_GATEWAY_TOKEN_ENV]?.trim();
	if (!token) throw new Error("Neon search needs a gateway token. Run /neon-login or set NEON_AI_GATEWAY_TOKEN.");
	validateGatewayToken(token);
	const resolveBaseUrl = backend === "openai" ? resolveNeonResponsesBaseUrl : resolveNeonGeminiBaseUrl;
	const baseUrl = resolveBaseUrl({ processEnv: process.env, credentialEnv: options.credential?.env });
	if (!baseUrl) throw new Error("Neon search needs a base URL. Run /neon-login or set NEON_AI_GATEWAY_BASE_URL.");
	const query = args.query.trim();
	const [path, payload] = backend === "openai"
		? ["/responses", { model: "gpt-6-luna", input: query, store: false, tool_choice: "required", tools: [{ type: "web_search" }] }]
		: ["/models/gemini-3-8-flash:generateContent", { contents: [{ role: "user", parts: [{ text: query }] }], tools: [{ google_search: {} }] }];
	const timeout = AbortSignal.timeout(TIMEOUT_MS);
	const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
	let response: Response;
	let data: unknown;
	try {
		signal.throwIfAborted();
		response = await fetch(`${baseUrl}${path}`, {
			method: "POST",
			headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
			body: JSON.stringify(payload),
			redirect: "error",
			signal,
		});
		if (response.ok) data = await response.json();
	} catch (error) {
		if (options.signal?.aborted) throw new Error("Neon search cancelled.");
		if (timeout.aborted) throw new Error("Neon search timed out after 60 seconds.");
		if (error instanceof SyntaxError) throw new Error("Neon search returned invalid JSON.");
		throw new Error("Neon search request failed. Check the gateway URL and network connection.");
	}
	if (!response.ok) {
		await response.body?.cancel().catch(() => undefined);
		throw new Error(`Neon search failed (HTTP ${response.status}). Check gateway credentials and limits.`);
	}
	const result = backend === "openai" ? parseOpenAISearch(data) : parseGeminiSearch(data);
	if (!result.answer) throw new Error("Neon search returned no answer.");
	return result;
}
