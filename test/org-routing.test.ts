import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { Api, AssistantMessageEventStream, Context, Model, SimpleStreamOptions } from "@earendil-works/pi-ai/compat";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import registerExtension from "../src/index.js";
import { linkLocation, removeOrg, saveOrg } from "../src/org-store.js";
import { setAgentDir, unsetAgentDir } from "./helpers/agent-dir.js";

type Provider = {
	models: Model<Api>[]; api: Api;
	streamSimple: (model: Model<Api>, context: Context, options?: SimpleStreamOptions) => AssistantMessageEventStream;
};
type Tool = Parameters<ExtensionAPI["registerTool"]>[0];
type Command = Parameters<ExtensionAPI["registerCommand"]>[1];
type Handler = (event: unknown, ctx: unknown) => unknown;

const PROVIDERS = ["neon", "neon-anthropic", "neon-responses", "neon-gemini"] as const;
const ORG = { token: "nt_live_kaneo", baseUrl: "https://kaneo.example" };

describe("per-repository organization routing", () => {
	let root: string;
	let repo: string;
	let other: string;
	let requests: { url: string; text: string; headers: Headers }[];
	let respond: () => Response;

	function app() {
		const providers = new Map<string, Provider>();
		const tools = new Map<string, Tool>();
		const commands = new Map<string, Command>();
		const handlers: [string, Handler][] = [];
		const status = new Map<string, string | undefined>();
		const notes: string[] = [];
		registerExtension({
			registerProvider: (name: string, config: Provider) => { providers.set(name, config); },
			registerCommand: (name: string, command: Command) => { commands.set(name, command); },
			registerTool: (tool: Tool) => { tools.set(tool.name, tool); },
			on: (event: string, handler: Handler) => { handlers.push([event, handler]); },
			appendEntry: vi.fn(),
		} as unknown as ExtensionAPI);
		const ctx = (cwd: string) => ({ cwd, ui: {
			notify: (message: string) => { notes.push(message); },
			setStatus: (key: string, text: string | undefined) => { status.set(key, text); },
		} });
		return {
			status, notes,
			emit: async (event: string, cwd: string) => { for (const [name, handler] of handlers) if (name === event) await handler({}, ctx(cwd)); },
			command: (name: string, args: string, cwd: string) => commands.get(name)!.handler(args, ctx(cwd) as never),
			tool: (name: string, params: unknown) => tools.get(name)!.execute("call", params as never, undefined, undefined, { cwd: "/" } as never),
			stream: async (name: string) => {
				const provider = providers.get(name)!;
				const stream = provider.streamSimple(
					{ ...provider.models[0]!, api: provider.api, provider: name, headers: { "X-Api-Key": "nt_live_personal" } } as Model<Api>,
					{ messages: [{ role: "user", content: "hi", timestamp: 0 }] },
					{
						apiKey: "nt_live_personal", env: { NEON_AI_GATEWAY_BASE_URL: "https://personal.example" },
						headers: { authorization: "Bearer nt_live_personal", "x-extra": "kept" }, maxRetries: 0,
					} as SimpleStreamOptions,
				);
				let error: string | undefined;
				for await (const event of stream) if (event.type === "error") error = event.error.errorMessage;
				return error;
			},
		};
	}

	beforeEach(() => {
		root = realpathSync(mkdtempSync(join(tmpdir(), "pi-neon-routing-")));
		const agent = join(root, "agent");
		repo = join(root, "kaneo");
		other = join(root, "other");
		for (const dir of [agent, join(repo, ".git"), other]) mkdirSync(dir, { recursive: true });
		setAgentDir(agent);
		writeFileSync(join(agent, "neon-catalog.json"), JSON.stringify({ mode: "all" }));
		for (const name of ["decisions", "embeddings", "search"]) writeFileSync(join(agent, `neon-${name}.json`), JSON.stringify({ enabled: true }));
		vi.stubEnv("NEON_AI_GATEWAY_TOKEN", "nt_live_personal");
		vi.stubEnv("NEON_AI_GATEWAY_BASE_URL", "https://personal.example");
		requests = [];
		respond = () => Response.json({ error_code: "UNAUTHORIZED", message: "bad token" }, { status: 401 });
		vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const request = new Request(input, init);
			requests.push({ url: request.url, headers: request.headers, text: `${request.url} ${JSON.stringify(Object.fromEntries(request.headers as unknown as Iterable<[string, string]>))} ${await request.text()}` });
			return respond();
		}));
		saveOrg("kaneo", ORG);
		linkLocation({ kind: "git", path: join(repo, ".git") }, "kaneo");
	});
	afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); unsetAgentDir(); rmSync(root, { recursive: true, force: true }); });

	function expectOnly(url: string, token: string): void {
		expect(requests.length).toBeGreaterThan(0);
		const unwanted = token === ORG.token ? /personal/u : /kaneo/u;
		for (const request of requests) {
			expect(request.url.startsWith(url), request.url).toBe(true);
			expect(request.headers.get("authorization")).toBe(`Bearer ${token}`);
			expect(request.text).not.toMatch(unwanted);
		}
	}

	it.each(PROVIDERS)("sends only the linked organization's credentials on %s and names it in errors", async (name) => {
		const pi = app();
		await pi.emit("session_start", repo);
		const error = await pi.stream(name);
		expectOnly(ORG.baseUrl, ORG.token);
		expect(requests[0]?.headers.get("x-extra")).toBe("kept");
		expect(error).toMatch(/bad token.*\[Neon org: kaneo\]$/su);
	});

	it.each(PROVIDERS)("leaves default credentials unchanged on %s", async (name) => {
		const pi = app();
		await pi.emit("session_start", other);
		const error = await pi.stream(name);
		expect(requests.length).toBeGreaterThan(0);
		for (const request of requests) {
			expect(request.url.startsWith("https://personal.example")).toBe(true);
			expect(request.text).not.toContain("kaneo");
		}
		expect(error).not.toContain("Neon org");
	});

	it.each([403, 429])("never falls back after HTTP %i", async (status) => {
		respond = () => Response.json({ error_code: "REQUEST_LIMIT_EXCEEDED", message: "limit" }, { status });
		const pi = app();
		await pi.emit("session_start", repo);
		for (const name of PROVIDERS) expect(await pi.stream(name), name).toMatch(/limit.*\[Neon org: kaneo\]$/su);
		expectOnly(ORG.baseUrl, ORG.token);
	});

	it.each([400, 413, 429, 503])("keeps the original HTTP %i error first so pi still recognizes it", async (status) => {
		for (const body of [null, JSON.stringify({ message: "failed" })]) {
			respond = () => new Response(body, { status, headers: { "content-type": "application/json" } });
			const pi = app();
			for (const name of PROVIDERS) {
				await pi.emit("session_start", other);
				const original = await pi.stream(name);
				await pi.emit("session_start", repo);
				expect(await pi.stream(name), name).toBe(`${original} [Neon org: kaneo]`);
			}
		}
	});

	it.each([
		["neon_decide", { state: "hi", questions: { ok: { type: "noul", instructions: "ok?" } } }],
		["neon_embed", { input: "hi" }],
		["neon_search", { query: "hi" }],
	])("routes %s", async (name, params) => {
		const pi = app();
		await pi.emit("session_start", repo);
		await expect(pi.tool(name, params)).rejects.toThrow(/\[Neon org: kaneo\]$/);
		expectOnly(ORG.baseUrl, ORG.token);
		requests.length = 0;
		await pi.emit("before_agent_start", other);
		await expect(pi.tool(name, params)).rejects.toThrow(/^(?!.*Neon org)/su);
		expectOnly("https://personal.example", "nt_live_personal");
	});

	it("routes live model discovery by folder", async () => {
		const pi = app();
		await pi.command("neon-models", "live", repo);
		expectOnly(ORG.baseUrl, ORG.token);
		expect(pi.notes.at(-1)).toMatch(/\[Neon org: kaneo\]$/);
		requests.length = 0;
		await pi.command("neon-models", "live", other);
		expectOnly("https://personal.example", "nt_live_personal");
	});

	it("applies a link on the next turn and keeps each instance separate", async () => {
		const first = app();
		const second = app();
		await first.emit("session_start", other);
		await second.emit("session_start", repo);
		linkLocation({ kind: "folder", path: other }, "kaneo");
		await first.stream("neon");
		expect(requests.at(-1)?.url).toContain("personal.example");
		await first.emit("before_agent_start", other);
		await first.stream("neon");
		expect(requests.at(-1)?.url).toContain("kaneo.example");
		expect(first.status.get("neon-org")).toBe("neon: kaneo");
		removeOrg("kaneo");
		await first.emit("before_agent_start", other);
		expect(first.status.get("neon-org")).toBeUndefined();
		await second.stream("neon");
		expect(requests.at(-1)?.url).toContain("kaneo.example");
	});

	it.each(["unreadable file", "missing organization"])("fails before any request with an %s", async (problem) => {
		const path = join(root, "agent", "neon-orgs.json");
		writeFileSync(path, problem === "unreadable file" ? "{ broken" : JSON.stringify({
			version: 1, orgs: {}, links: [{ kind: "git", path: join(repo, ".git"), org: "kaneo" }],
		}));
		const pi = app();
		await pi.emit("session_start", repo);
		const expected = problem === "unreadable file" ? /neon-orgs\.json/ : /'kaneo', which is not saved/;
		for (const name of PROVIDERS) expect(await pi.stream(name)).toMatch(expected);
		await expect(pi.tool("neon_embed", { input: "hi" })).rejects.toThrow(expected);
		await pi.command("neon-models", "live", repo);
		expect(pi.notes.at(-1)).toMatch(expected);
		expect(requests).toEqual([]);
		expect(pi.status.get("neon-org")).toBe("neon: org error");
	});

	it("does not create an organization file for users without one", async () => {
		const agent = join(root, "fresh");
		mkdirSync(agent);
		setAgentDir(agent);
		await app().emit("session_start", repo);
		expect(existsSync(join(agent, "neon-orgs.json"))).toBe(false);
	});
});
