import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { Api, AssistantMessageEventStream, Context, Model, SimpleStreamOptions } from "@earendil-works/pi-ai/compat";
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { aggregateLocalSpend } from "../src/account.js";
import registerExtension from "../src/index.js";
import { linkLocation, removeOrg, saveOrg, type SavedOrg } from "../src/org-store.js";
import { setAgentDir, unsetAgentDir } from "./helpers/agent-dir.js";

type Command = Parameters<ExtensionAPI["registerCommand"]>[1];
type Tool = Parameters<ExtensionAPI["registerTool"]>[0];
type Provider = { models: Model<Api>[]; api: Api; streamSimple: (model: Model<Api>, context: Context, options?: SimpleStreamOptions) => AssistantMessageEventStream };
type Handler = (event: unknown, ctx: unknown) => unknown;
type Entry = Record<string, unknown>;

const cost = (total: number, extra: Entry = {}): Entry => ({
	type: "message", message: { role: "assistant", provider: "neon", usage: { cost: { total } }, timestamp: 1, ...extra },
});
const mark = (org: string | null): Entry => ({ type: "custom", customType: "neon-org", data: { org } });

describe("billing per organization", () => {
	let root: string;
	let agent: string;
	let repo: string;
	let other: string;
	let requests: { path: string; auth: string | null; method: string }[];
	let caps: Record<string, number>;
	let balances: Record<string, number>;

	function app(entries: Entry[] = []) {
		const commands = new Map<string, Command>();
		const providers = new Map<string, Provider>();
		const tools = new Map<string, Tool>();
		const handlers: [string, Handler][] = [];
		const notes: string[] = [];
		const status = new Map<string, string | undefined>();
		registerExtension({
			registerProvider: (name: string, config: Provider) => { providers.set(name, config); },
			registerTool: (tool: Tool) => { tools.set(tool.name, tool); },
			registerCommand: (name: string, command: Command) => { commands.set(name, command); },
			on: (event: string, handler: Handler) => { handlers.push([event, handler]); },
			appendEntry: (customType: string, data: unknown) => { entries.push({ type: "custom", customType, data }); },
		} as unknown as ExtensionAPI);
		const ctx = (cwd: string) => ({ cwd, sessionManager: { getEntries: () => entries }, ui: {
			notify: (message: string) => { notes.push(message); },
			setStatus: (key: string, text: string | undefined) => { status.set(key, text); },
		} });
		return {
			entries, notes, status,
			run: async (name: string, args: string, cwd: string) => { await commands.get(name)!.handler(args, ctx(cwd) as never); return notes.at(-1)!; },
			stream: async (name: string) => {
				const provider = providers.get(name)!;
				const stream = provider.streamSimple({ ...provider.models[0]!, api: provider.api, provider: name } as Model<Api>,
					{ messages: [{ role: "user", content: "hi", timestamp: 0 }] },
					{ apiKey: "nt_live_me", env: { NEON_AI_GATEWAY_BASE_URL: "https://me.example" }, maxRetries: 0 } as SimpleStreamOptions);
				for await (const event of stream) if (event.type === "error") return event.error.errorMessage;
				return undefined;
			},
			tool: (name: string, params: unknown) => tools.get(name)!.execute("call", params as never, undefined, undefined, { cwd: "/" } as never),
			emit: async (event: string, cwd: string) => {
				const results = [];
				for (const [name, handler] of handlers) if (name === event) results.push(await handler({}, ctx(cwd)));
				return results.filter((result) => result !== undefined);
			},
		};
	}
	const writeSession = (name: string, entries: Entry[]) => {
		mkdirSync(join(agent, "sessions", name), { recursive: true });
		appendFileSync(join(agent, "sessions", name, "s.jsonl"), `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`);
	};
	const save = (extra: Partial<SavedOrg> = { managementKey: "napi_kaneo", orgId: "org-kaneo" }) =>
		saveOrg("kaneo", { token: "nt_live_kaneo", baseUrl: "https://kaneo.example", ...extra });

	beforeEach(() => {
		root = realpathSync(mkdtempSync(join(tmpdir(), "pi-neon-billing-")));
		agent = join(root, "agent"); repo = join(root, "kaneo"); other = join(root, "other");
		for (const dir of [agent, join(repo, ".git"), other]) mkdirSync(dir, { recursive: true });
		setAgentDir(agent);
		writeFileSync(join(agent, "auth.json"), JSON.stringify({ neon: { managementKey: "napi_me", orgId: "org-me", capBlockEnabled: true } }));
		vi.stubEnv("NEON_API_KEY", "napi_env");
		requests = [];
		caps = { "org-me": 10, "org-kaneo": 100 };
		balances = { "org-me": 2500, "org-kaneo": 5000 };
		vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const request = new Request(input, init);
			const url = new URL(request.url);
			requests.push({ path: url.pathname + url.search, auth: request.headers.get("authorization"), method: request.method });
			const org = /org-(?:me|kaneo)/u.exec(url.href)?.[0] ?? "";
			if (url.pathname.endsWith("/spending_limit")) return Response.json({ spending_limit_cents: caps[org]! * 100 });
			if (url.pathname.endsWith("/balance")) return Response.json({ balance_cents: balances[org], as_of: "2026-12-22T00:00:00Z" });
			return Response.json({ projects: [], pagination: {} });
		}));
		save();
		linkLocation({ kind: "git", path: join(repo, ".git") }, "kaneo");
	});
	afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); unsetAgentDir(); rmSync(root, { recursive: true, force: true }); });

	it("splits recorded costs by organization, including tools and removed organizations", async () => {
		writeSession("old", [cost(1)]);
		writeSession("mixed", [cost(2), mark("kaneo"), cost(4), cost(8, { role: "toolResult", provider: undefined, toolName: "neon_embed" }), mark(null), cost(16)]);
		writeSession("deleted-worktree", [{ type: "session", cwd: join(root, "gone") }, mark("kaneo"), cost(32)]);
		removeOrg("kaneo");
		expect(await aggregateLocalSpend(agent)).toMatchObject({ totalCost: 19, sessionCount: 2 });
		expect(await aggregateLocalSpend(agent, "kaneo")).toMatchObject({ totalCost: 44, sessionCount: 2 });
		expect(await aggregateLocalSpend(agent, "other")).toMatchObject({ totalCost: 0, sessionCount: 0 });
	});

	it("records only organization changes and nothing for default-only sessions", async () => {
		const pi = app();
		await pi.emit("before_agent_start", other);
		expect(pi.entries).toEqual([]);
		await pi.emit("before_agent_start", repo);
		await pi.emit("before_agent_start", repo);
		await pi.emit("before_agent_start", other);
		expect(pi.entries).toEqual([mark("kaneo"), mark(null)]);
		const resumed = app([mark("kaneo")]);
		await resumed.emit("before_agent_start", repo);
		expect(resumed.entries).toHaveLength(1);
		expect(JSON.stringify(pi.entries)).not.toMatch(/nt_live|napi_/u);
	});

	it.each(["neon-balance", "neon-usage", "neon-spending-limit"])("%s follows the active organization", async (command) => {
		writeSession("s", [cost(3), mark("kaneo"), cost(7)]);
		const pi = app();
		const linked = await pi.run(command, "", repo);
		expect(linked).toContain("kaneo (org-kaneo)");
		expect(requests.every((request) => request.auth === "Bearer napi_kaneo" && request.path.includes("org-kaneo"))).toBe(true);
		if (command === "neon-balance") expect(linked).toMatch(/\$50\.00[\s\S]*\$7\.00 across 1 session/u);
		requests.length = 0;
		const personal = await pi.run(command, "", other);
		expect(personal).toContain("org-me");
		expect(personal).not.toContain("kaneo");
		expect(requests.length).toBeGreaterThan(0);
		expect(requests.every((request) => request.auth === "Bearer napi_me" && request.path.includes("org-me"))).toBe(true);
	});

	it("changes only the linked organization's cap and names it", async () => {
		const pi = app();
		expect(await pi.run("neon-spending-limit", "set 20", repo)).toContain("kaneo (org-kaneo)");
		expect(await pi.run("neon-spending-limit", "clear", repo)).toContain("kaneo (org-kaneo)");
		expect(requests.map(({ method }) => method)).not.toContain("GET");
		expect(requests.every((request) => request.path.includes("org-kaneo") && request.auth === "Bearer napi_kaneo")).toBe(true);
	});

	it("never borrows a management key for a linked organization", async () => {
		save({});
		writeSession("s", [cost(500)]);
		const pi = app();
		for (const command of ["neon-balance", "neon-usage", "neon-spending-limit", "neon-spending-limit set 5", "neon-spending-limit clear"]) {
			const [name, ...args] = command.split(" ");
			expect(await pi.run(name!, args.join(" "), repo), command).toMatch(/'kaneo' has no management key.*\/neon-org add kaneo/su);
		}
		await pi.emit("session_start", repo);
		expect(await pi.emit("before_agent_start", repo)).toEqual([]);
		expect(await pi.run("neon-cap-block", "", repo)).toMatch(/enabled.*'kaneo' has no management key/su);
		expect(requests).toEqual([]);
	});

	it("keeps alerts, the footer, and the guard on the active organization", async () => {
		writeSession("s", [cost(50), mark("kaneo"), cost(1)]);
		const pi = app();
		await pi.emit("session_start", repo);
		expect(await pi.emit("before_agent_start", repo)).toEqual([]);
		expect(pi.status.get("neon-cap")).toBe("$100.00 · 1%");
		expect(pi.notes).toEqual([]);
		expect(await pi.stream("neon")).not.toContain("Neon cap block");
		await pi.emit("before_agent_start", other);
		expect(await pi.stream("neon")).toMatch(/^Neon cap block: local spend \$50\.00/u);
		expect(pi.status.get("neon-cap")).toBe("$10.00 · 100%");
	});

	it("sends no model or tool request while blocked, and none are blocked in the default login", async () => {
		balances["org-kaneo"] = 199;
		writeFileSync(join(agent, "neon-catalog.json"), JSON.stringify({ mode: "all" }));
		for (const name of ["decisions", "embeddings", "search"]) writeFileSync(join(agent, `neon-${name}.json`), JSON.stringify({ enabled: true }));
		vi.stubEnv("NEON_AI_GATEWAY_TOKEN", "nt_live_me");
		vi.stubEnv("NEON_AI_GATEWAY_BASE_URL", "https://me.example");
		const pi = app();
		const calls = [
			...["neon", "neon-anthropic", "neon-responses", "neon-gemini"].map((name) => () => pi.stream(name)),
			...([
				["neon_decide", { state: "hi", questions: { ok: { type: "noul", instructions: "ok?" } } }],
				["neon_embed", { input: "hi" }],
				["neon_search", { query: "hi" }],
			] as const).map(([name, params]) => () => pi.tool(name, params).then(() => undefined, (error: Error) => error.message)),
		];
		await pi.emit("before_agent_start", repo);
		requests.length = 0;
		for (const call of calls) expect(await call()).toMatch(/^Neon cap block for kaneo: .*\$1\.99/su);
		expect(requests).toEqual([]);
		await pi.emit("before_agent_start", other);
		requests.length = 0;
		for (const call of calls) expect(await call() ?? "").not.toContain("Neon cap block");
		expect(requests.length).toBeGreaterThanOrEqual(calls.length);
	});

	it("resumes requests as soon as blocking is turned off", async () => {
		balances["org-me"] = 100;
		const pi = app();
		await pi.emit("before_agent_start", other);
		expect(await pi.stream("neon")).toContain("Neon cap block");
		await pi.run("neon-cap-block", "off", other);
		requests.length = 0;
		expect(await pi.stream("neon")).not.toContain("Neon cap block");
		expect(requests).toHaveLength(1);
	});

	it("repeats threshold alerts after switching organizations and clears a stale footer", async () => {
		writeSession("s", [cost(6), mark("kaneo"), cost(60)]);
		const pi = app();
		await pi.emit("before_agent_start", other);
		await pi.emit("before_agent_start", repo);
		expect(pi.notes.filter((note) => note.includes("50%+"))).toHaveLength(2);
		expect(pi.notes.at(-1)).toContain("kaneo");
		save({});
		await pi.emit("before_agent_start", repo);
		expect(pi.status.get("neon-cap")).toBeUndefined();
	});

	it("reports an unreadable organization file and sends nothing", async () => {
		writeFileSync(join(agent, "neon-orgs.json"), "{");
		const pi = app();
		for (const command of ["neon-balance", "neon-usage", "neon-spending-limit"]) {
			expect(await pi.run(command, "", other)).toContain("neon-orgs.json");
		}
		await pi.emit("before_agent_start", other);
		expect(requests).toEqual([]);
		expect(pi.entries).toEqual([]);
	});
});
