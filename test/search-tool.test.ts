import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setAgentDir, unsetAgentDir } from "./helpers/agent-dir.js";
import registerExtension from "../src/index.js";

type Tool = Parameters<ExtensionAPI["registerTool"]>[0];
type Command = Parameters<ExtensionAPI["registerCommand"]>[1];

function harness(): { tool: () => Tool; toggle: (action: string) => Promise<void> } {
	const tools = new Map<string, Tool>();
	const commands = new Map<string, Command>();
	registerExtension({
		registerTool: (tool: Tool) => tools.set(tool.name, tool),
		registerCommand: (name: string, command: Command) => commands.set(name, command),
		registerProvider: vi.fn(),
		on: vi.fn(),
	} as unknown as ExtensionAPI);
	return {
		tool: () => {
			const tool = tools.get("neon_search");
			if (!tool) throw new Error("Missing neon_search");
			return tool;
		},
		toggle: async (action) => {
			const command = commands.get("neon-search");
			if (!command) throw new Error("Missing /neon-search");
			await command.handler(action, { ui: { notify: vi.fn() } } as unknown as Parameters<Command["handler"]>[1]);
		},
	};
}

async function execute(tool: Tool, params: { query: string; backend?: string }, signal?: AbortSignal): Promise<Awaited<ReturnType<Tool["execute"]>>> {
	return tool.execute("search", params, signal, undefined, {} as Parameters<Tool["execute"]>[4]);
}

describe("neon_search", () => {
	let dir: string;
	const fetchMock = vi.fn<typeof fetch>();
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "pi-neon-search-"));
		setAgentDir(dir);
		vi.stubEnv("NEON_AI_GATEWAY_TOKEN", "nt_live_test");
		vi.stubEnv("NEON_AI_GATEWAY_BASE_URL", "https://gateway.example/v1");
		fetchMock.mockReset();
		vi.stubGlobal("fetch", fetchMock);
	});
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
		unsetAgentDir();
		rmSync(dir, { recursive: true, force: true });
	});

	it("starts hidden, persists enablement, and blocks stale tools after disabling", async () => {
		const app = harness();
		expect(app.tool().exposure).toBe("hidden");
		await expect(execute(app.tool(), { query: "API docs" })).rejects.toThrow(/disabled/i);
		await app.toggle("enable");
		const stale = harness().tool();
		expect(stale.exposure).toBe("direct");
		await harness().toggle("disable");
		await expect(execute(stale, { query: "API docs" })).rejects.toThrow(/disabled/i);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("requires an OpenAI search and deduplicates citations without following links", async () => {
		const annotation = { type: "url_citation", title: "Postgres", url: "https://postgresql.org/docs/" };
		fetchMock.mockResolvedValue(Response.json({ status: "completed", output: [
			{ type: "web_search_call", status: "completed", action: { type: "search", queries: ["Postgres docs"] } },
			{ type: "message", content: [{ type: "output_text", text: "See the Postgres docs.", annotations: [annotation, annotation, { ...annotation, url: "file:///tmp/test" }] }] },
		] }));
		const app = harness();
		await app.toggle("enable");
		const result = await execute(app.tool(), { query: " Postgres docs " });
		expect(result.details).toEqual({ answer: "See the Postgres docs.", searched: true, queries: ["Postgres docs"], sources: [{ title: "Postgres", url: "https://postgresql.org/docs/" }] });
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, init] = fetchMock.mock.calls[0]!;
		expect(url).toBe("https://gateway.example/openai/v1/responses");
		expect(init).toMatchObject({ method: "POST", redirect: "error", headers: { Authorization: "Bearer nt_live_test" } });
		expect(JSON.parse(String(init?.body))).toMatchObject({ model: "gpt-6-luna", input: "Postgres docs", store: false, tool_choice: "required", tools: [{ type: "web_search" }] });
	});

	it("returns Gemini sources and omits thinking text", async () => {
		fetchMock.mockResolvedValue(Response.json({ candidates: [{
			content: { parts: [{ text: "internal", thought: true }, { text: "Read the Node docs." }] },
			groundingMetadata: {
				webSearchQueries: ["Node API"],
				groundingChunks: [{ web: { uri: "https://search.example/redirect", title: "Node.js", domain: "nodejs.org" } }],
			},
		}] }));
		const app = harness();
		await app.toggle("enable");
		const result = await execute(app.tool(), { query: "Node API", backend: "gemini" });
		expect(result.details).toEqual({ answer: "Read the Node docs.", searched: true, queries: ["Node API"], sources: [{ title: "Node.js", url: "https://search.example/redirect", domain: "nodejs.org" }] });
		const [url, init] = fetchMock.mock.calls[0]!;
		expect(url).toBe("https://gateway.example/gemini/v1beta/models/gemini-3-8-flash:generateContent");
		expect(JSON.parse(String(init?.body))).toMatchObject({ contents: [{ role: "user", parts: [{ text: "Node API" }] }], tools: [{ google_search: {} }] });
	});

	it("labels a Gemini answer without grounding and rejects invalid input before sending it", async () => {
		fetchMock.mockResolvedValue(Response.json({ candidates: [{ content: { parts: [{ text: "An answer." }] } }] }));
		const app = harness();
		await app.toggle("enable");
		await expect(execute(app.tool(), { query: " " })).rejects.toThrow(/query/i);
		await expect(execute(app.tool(), { query: "Node", backend: "other" })).rejects.toThrow(/backend/i);
		await expect(execute(app.tool(), { query: "Node", backend: "gemini" })).resolves.toMatchObject({
			details: { searched: false, sources: [] },
			content: [{ type: "text", text: expect.stringContaining("No web search reported") }],
		});
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("rejects cancellation and malformed responses", async () => {
		const app = harness();
		await app.toggle("enable");
		await expect(execute(app.tool(), { query: "API" }, AbortSignal.abort())).rejects.toThrow(/cancelled/i);
		expect(fetchMock).not.toHaveBeenCalled();
		fetchMock.mockResolvedValue(Response.json({ status: "completed", output: [] }));
		await expect(execute(app.tool(), { query: "API" })).rejects.toThrow(/no answer/i);
	});
});
