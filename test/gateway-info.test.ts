import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setAgentDir, unsetAgentDir } from "./helpers/agent-dir.js";
import registerExtension from "../src/index.js";

type Command = Parameters<ExtensionAPI["registerCommand"]>[1];

function harness(): { run: (name: string, args: string) => Promise<void>; notify: ReturnType<typeof vi.fn> } {
	const commands = new Map<string, Command>();
	const notify = vi.fn();
	registerExtension({
		registerCommand: (name: string, command: Command) => commands.set(name, command),
		registerProvider: vi.fn(),
		registerTool: vi.fn(),
		on: vi.fn(),
	} as unknown as ExtensionAPI);
	return { notify, run: async (name, args) => {
		const command = commands.get(name);
		if (!command) throw new Error(`Missing /${name}`);
		await command.handler(args, { ui: { notify } } as unknown as Parameters<Command["handler"]>[1]);
	} };
}

function periods(...values: number[]): unknown[] {
	return [{ consumption: values.map((value) => ({ metrics: [{ metric_name: "ai_gateway_input_tokens", value }] })) }];
}

describe("live Gateway information", () => {
	let dir: string;
	const fetchMock = vi.fn<typeof fetch>();
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "pi-neon-info-"));
		setAgentDir(dir);
		vi.stubEnv("NEON_AI_GATEWAY_TOKEN", "nt_live_shell");
		vi.stubEnv("NEON_AI_GATEWAY_BASE_URL", "https://shell.example");
		vi.stubEnv("NEON_API_KEY", undefined);
		writeFileSync(join(dir, "auth.json"), JSON.stringify({
			neon: { type: "api_key", key: "nt_live_stored", managementKey: "napi_test", orgId: "org-test", env: { NEON_AI_GATEWAY_BASE_URL: "https://branch.example/v1" } },
		}));
		fetchMock.mockReset();
		vi.stubGlobal("fetch", fetchMock);
	});
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
		unsetAgentDir();
		rmSync(dir, { recursive: true, force: true });
	});

	it("keeps the bundled catalog offline and lists enabled models only on explicit live lookup", async () => {
		fetchMock.mockResolvedValue(Response.json({ object: "list", data: [
			{ id: "future-model", enabled: true },
			{ id: "unreleased-model", enabled: false },
		] }));
		const { run, notify } = harness();
		await run("neon-models", "");
		expect(fetchMock).not.toHaveBeenCalled();
		await run("neon-models", "live");
		expect(fetchMock).toHaveBeenCalledWith("https://branch.example/v1/models", expect.objectContaining({
			redirect: "error", headers: expect.objectContaining({ Authorization: "Bearer nt_live_stored" }),
		}));
		const output = String(notify.mock.lastCall?.[0]);
		expect(output).toContain("future-model");
		expect(output).not.toContain("unreleased-model");
	});

	it("reports project totals across cursor pages, without replacing missing metrics with zero", async () => {
		fetchMock.mockResolvedValueOnce(Response.json({ projects: [
			{ project_id: "project-one", periods: periods(1200, 153) },
		], pagination: { cursor: "opaque/+==" } })).mockResolvedValueOnce(Response.json({ projects: [
			{ project_id: "project-two", periods: periods(0) },
		] }));
		const { run, notify } = harness();
		await run("neon-usage", "");
		expect(fetchMock).toHaveBeenCalledTimes(2);
		const first = new URL(String(fetchMock.mock.calls[0]?.[0]));
		const next = new URL(String(fetchMock.mock.calls[1]?.[0]));
		expect(first.origin + first.pathname).toBe("https://console.neon.tech/api/v2/consumption_history/v2/projects");
		expect(first.searchParams.get("org_id")).toBe("org-test");
		expect(first.searchParams.get("granularity")).toBe("daily");
		expect(first.searchParams.get("metrics")).toContain("ai_gateway_total_tokens");
		expect(Date.parse(first.searchParams.get("to")!) - Date.parse(first.searchParams.get("from")!)).toBe(7 * 86400_000);
		expect(next.searchParams.get("cursor")).toBe("opaque/+==");
		next.searchParams.delete("cursor");
		expect(next.href).toBe(first.href);
		expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ redirect: "error", headers: { Authorization: "Bearer napi_test" } });
		const output = String(notify.mock.lastCall?.[0]);
		expect(output).toContain("project-one: input 1,353");
		expect(output).toContain("project-two: input 0");
		expect(output).not.toContain("output 0");
	});

	it("uses the branch endpoint when a project ID is supplied and explains forbidden usage", async () => {
		fetchMock.mockResolvedValueOnce(Response.json({ branches: [{ project_id: "project-one", branch_id: "br-test", periods: periods(6) }] }))
			.mockResolvedValueOnce(new Response(null, { status: 403 }));
		const { run, notify } = harness();
		await run("neon-usage", "project-one");
		const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
		expect(url.pathname).toBe("/api/v2/consumption_history/v2/branches");
		expect(url.searchParams.get("project_ids")).toBe("project-one");
		expect(notify.mock.lastCall?.[0]).toContain("br-test: input 6");
		await run("neon-usage", "");
		expect(notify.mock.lastCall?.[0]).toMatch(/403.*paid plan/i);
	});

	it("does not display partial usage when pagination repeats a cursor", async () => {
		fetchMock.mockResolvedValueOnce(Response.json({
			projects: [{ project_id: "project-one", periods: periods(2) }], pagination: { cursor: "same" },
		})).mockResolvedValueOnce(Response.json({
			projects: [{ project_id: "project-two", periods: periods(3) }], pagination: { cursor: "same" },
		}));
		const { run, notify } = harness();
		await run("neon-usage", "");
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(notify.mock.lastCall?.[0]).toMatch(/repeated cursor/i);
		expect(notify.mock.lastCall?.[0]).not.toContain("input 2");
	});
});
