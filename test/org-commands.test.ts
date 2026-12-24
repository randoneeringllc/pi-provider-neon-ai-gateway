import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerNeonAuthCommands } from "../src/auth.js";
import { linkLocation, readOrgStore, saveOrg } from "../src/org-store.js";
import { registerNeonOrgCommand } from "../src/orgs.js";
import { setAgentDir, unsetAgentDir } from "./helpers/agent-dir.js";

type Command = Parameters<ExtensionAPI["registerCommand"]>[1];
const ORG = { token: "nt_live_secret", baseUrl: "https://kaneo.example" };

describe("saved organization commands", () => {
	let root: string;
	let repo: string;
	let inputs: (string | undefined)[];
	let confirm: boolean;
	let shown: string[];
	let status: string | undefined;
	const fetchMock = vi.fn();

	async function run(name: string, args: string, cwd = repo): Promise<string> {
		const commands = new Map<string, Command>();
		const pi = { registerCommand: (key: string, command: Command) => { commands.set(key, command); } } as unknown as ExtensionAPI;
		registerNeonOrgCommand(pi);
		registerNeonAuthCommands(pi);
		const before = shown.length;
		await commands.get(name)!.handler(args, { cwd, ui: {
			notify: (message: string) => { shown.push(message); },
			setStatus: (_key: string, text: string | undefined) => { status = text; },
			input: async (title: string) => { shown.push(title); return inputs.shift(); },
			confirm: async (title: string, message: string) => { shown.push(`${title} ${message}`); return confirm; },
			select: async (title: string, options: string[]) => { shown.push(title, ...options); return inputs.shift(); },
		} } as never);
		return shown.slice(before).join("\n");
	}

	beforeEach(() => {
		root = realpathSync(mkdtempSync(join(tmpdir(), "pi-neon-org-commands-")));
		repo = join(root, "kaneo");
		mkdirSync(join(repo, ".git"), { recursive: true });
		mkdirSync(join(root, "agent"));
		setAgentDir(join(root, "agent"));
		vi.stubEnv("NEON_API_KEY", "");
		inputs = [];
		confirm = true;
		shown = [];
		status = undefined;
		fetchMock.mockReset().mockImplementation(async () => Response.json({ organizations: [{ id: "org-me", name: "Me" }, { id: "org-kaneo", name: "Kaneo" }] }));
		vi.stubGlobal("fetch", fetchMock);
	});
	afterEach(() => {
		expect(shown.join("\n")).not.toMatch(/nt_live_secret|napi_secret/u);
		vi.unstubAllGlobals(); vi.unstubAllEnvs(); unsetAgentDir(); rmSync(root, { recursive: true, force: true });
	});

	it("saves an organization chosen through its own management key", async () => {
		inputs = ["nt_live_secret", "https://kaneo.example/v1/", "napi_secret", "Kaneo (org-kaneo)"];
		expect(await run("neon-org", "add kaneo")).toContain("Saved Neon organization 'kaneo' (org-kaneo)");
		expect(readOrgStore().orgs.kaneo).toEqual({ ...ORG, managementKey: "napi_secret", orgId: "org-kaneo" });
		expect(new Headers(fetchMock.mock.calls[0]![1].headers).get("authorization")).toBe("Bearer napi_secret");
	});

	it("saves without a management key and says billing is unavailable", async () => {
		inputs = ["nt_live_secret", "https://kaneo.example", ""];
		expect(await run("neon-org", "add kaneo")).toMatch(/billing commands are unavailable/i);
		expect(readOrgStore().orgs.kaneo).toEqual(ORG);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each<[string, (string | undefined)[]]>([
		["Bad Name", []],
		["default", []],
		["kaneo", [undefined]],
		["kaneo", ["!nt_live_secret"]],
		["kaneo", ["nt_live_secret", undefined]],
		["kaneo", ["nt_live_secret", "not a url"]],
		["kaneo", ["nt_live_secret", "https://kaneo.example", undefined]],
		["kaneo", ["nt_live_secret", "https://kaneo.example", "wrong_key"]],
		["kaneo", ["nt_live_secret", "https://kaneo.example", "napi_secret", undefined]],
	])("saves nothing for add %s with inputs %#", async (name, answers) => {
		inputs = [...answers];
		expect(await run("neon-org", `add ${name}`)).not.toBe("");
		expect(existsSync(join(root, "agent", "neon-orgs.json"))).toBe(false);
	});

	it("saves nothing when the management key lookup fails", async () => {
		fetchMock.mockResolvedValue(Response.json({ message: "denied" }, { status: 401 }));
		inputs = ["nt_live_secret", "https://kaneo.example", "napi_secret"];
		expect(await run("neon-org", "add kaneo")).toContain("401");
		expect(existsSync(join(root, "agent", "neon-orgs.json"))).toBe(false);
	});

	it("asks before replacing and keeps links", async () => {
		saveOrg("kaneo", ORG);
		linkLocation({ kind: "git", path: join(repo, ".git") }, "kaneo");
		confirm = false;
		await run("neon-org", "add kaneo");
		expect(readOrgStore().orgs.kaneo).toEqual(ORG);
		confirm = true;
		inputs = ["nt_live_rotated", "https://new.example", ""];
		await run("neon-org", "add kaneo");
		expect(readOrgStore().orgs.kaneo).toEqual({ token: "nt_live_rotated", baseUrl: "https://new.example" });
		expect(readOrgStore().links).toHaveLength(1);
	});

	it("adds a management key without asking for the token again", async () => {
		saveOrg("kaneo", ORG);
		inputs = ["", "", "napi_secret", "Kaneo (org-kaneo)"];
		await run("neon-org", "add kaneo");
		expect(readOrgStore().orgs.kaneo).toEqual({ ...ORG, managementKey: "napi_secret", orgId: "org-kaneo" });
		inputs = ["", undefined];
		expect(await run("neon-org", "add kaneo")).toContain("Nothing was changed");
		expect(readOrgStore().orgs.kaneo?.managementKey).toBe("napi_secret");
	});

	it("links from a subfolder, explains the choice, and unlinks", async () => {
		saveOrg("kaneo", ORG);
		const sub = join(repo, "apps");
		mkdirSync(sub);
		expect(await run("neon-org", "link kaneo", sub)).toContain(`Linked ${repo} to 'kaneo'`);
		expect(status).toBe("neon: kaneo");
		expect(await run("neon-org", "")).toContain(`Active Neon organization: kaneo, linked at ${repo}`);
		expect(await run("neon-status", "")).toContain("Active Neon organization: kaneo");
		expect(await run("neon-org", "", root)).toContain("no link applies here");
		expect(await run("neon-status", "", root)).not.toContain("kaneo");
		expect(await run("neon-org", "unlink", sub)).toContain(`Unlinked ${repo}`);
		expect(status).toBeUndefined();
		expect(readOrgStore().links).toEqual([]);
		expect(await run("neon-org", "unlink")).toContain("No Neon organization is linked here");
	});

	it("links nothing for an unknown name and lists saved names", async () => {
		saveOrg("kaneo", ORG);
		expect(await run("neon-org", "link other")).toContain("Saved: kaneo");
		expect(readOrgStore().links).toEqual([]);
	});

	it("lists affected locations before removal and respects the answer", async () => {
		saveOrg("kaneo", ORG);
		await run("neon-org", "link kaneo");
		confirm = false;
		expect(await run("neon-org", "remove kaneo")).toContain(repo);
		expect(readOrgStore().links).toHaveLength(1);
		confirm = true;
		expect(await run("neon-org", "remove kaneo")).toContain("Removed 'kaneo' and 1 link");
		expect(readOrgStore()).toEqual({ version: 1, orgs: {}, links: [] });
	});

	it("marks links whose folder is missing", async () => {
		saveOrg("kaneo", ORG);
		linkLocation({ kind: "git", path: join(root, "moved", ".git") }, "kaneo");
		expect(await run("neon-org", "")).toContain(`${join(root, "moved")} (missing; this link no longer applies)`);
	});

	it("explains that use leaves credits alone and suggests linking a saved name", async () => {
		writeFileSync(join(root, "agent", "auth.json"), JSON.stringify({ neon: { managementKey: "napi_secret", orgId: "org-me" } }));
		saveOrg("work", ORG);
		expect(await run("neon-org", "use Kaneo")).toContain("Requests keep its gateway token and credits");
		expect(JSON.parse(readFileSync(join(root, "agent", "auth.json"), "utf8")).neon.orgId).toBe("org-kaneo");
		expect(await run("neon-org", "use work")).toContain("/neon-org link work");
		expect(await run("neon-org", "list")).toMatch(/Saved organizations:\n {2}work \(no management key\)[\s\S]*\* 2\. Kaneo/u);
	});

	it("reports a broken organization file without changing it", async () => {
		const path = join(root, "agent", "neon-orgs.json");
		writeFileSync(path, "{\"nt_live_secret");
		expect(await run("neon-org", "")).toContain("neon-orgs.json");
		expect(await run("neon-org", "link kaneo")).toContain("neon-orgs.json");
		expect(await run("neon-status", "")).toContain("neon-orgs.json");
		expect(readFileSync(path, "utf8")).toBe("{\"nt_live_secret");
	});
});
