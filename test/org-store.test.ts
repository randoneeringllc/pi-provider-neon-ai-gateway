import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { linkLocation, readOrgStore, removeOrg, saveOrg, unlinkLocation, validateOrgName } from "../src/org-store.js";
import { setAgentDir, unsetAgentDir } from "./helpers/agent-dir.js";

const org = { token: "nt_live_kaneo", baseUrl: "https://kaneo.example" };

describe("organization store", () => {
	let dir: string;
	const path = () => join(dir, "neon-orgs.json");
	beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "pi-neon-org-store-")); setAgentDir(dir); });
	afterEach(() => { unsetAgentDir(); rmSync(dir, { recursive: true, force: true }); });

	it("treats a missing file as no organizations", () => {
		expect(readOrgStore()).toEqual({ version: 1, orgs: {}, links: [] });
	});

	it("saves with owner-only permissions and leaves no temporary file", () => {
		writeFileSync(path(), JSON.stringify({ version: 1, orgs: {}, links: [] }), { mode: 0o644 });
		saveOrg("kaneo", org);
		expect(statSync(path()).mode & 0o777).toBe(0o600);
		expect(readdirSync(dir)).toEqual(["neon-orgs.json"]);
		expect(readOrgStore().orgs.kaneo).toEqual(org);
	});

	it("keeps links when an organization is replaced", () => {
		saveOrg("kaneo", org);
		linkLocation({ kind: "git", path: "/repo/.git" }, "kaneo");
		saveOrg("kaneo", { ...org, token: "nt_live_rotated" });
		expect(readOrgStore().links).toEqual([{ kind: "git", path: "/repo/.git", org: "kaneo" }]);
		expect(readOrgStore().orgs.kaneo?.token).toBe("nt_live_rotated");
	});

	it("replaces a location's link and unlinks it", () => {
		saveOrg("kaneo", org);
		saveOrg("other", org);
		const location = { kind: "git", path: "/repo/.git" } as const;
		linkLocation(location, "kaneo");
		linkLocation(location, "other");
		expect(readOrgStore().links).toEqual([{ ...location, org: "other" }]);
		expect(unlinkLocation(location)).toBe(true);
		expect(unlinkLocation(location)).toBe(false);
		expect(readOrgStore().links).toEqual([]);
	});

	it("removes an organization with its links only", () => {
		saveOrg("kaneo", org);
		saveOrg("other", org);
		linkLocation({ kind: "git", path: "/a/.git" }, "kaneo");
		linkLocation({ kind: "folder", path: "/b" }, "other");
		removeOrg("kaneo");
		expect(readOrgStore()).toEqual({ version: 1, orgs: { other: org }, links: [{ kind: "folder", path: "/b", org: "other" }] });
	});

	it.each(["", "default", "Kaneo", "has space", "-lead", "__proto__"])("rejects the name %j", (name) => {
		expect(() => validateOrgName(name)).toThrow();
	});

	it("does not treat inherited object keys as organizations", () => {
		expect(() => linkLocation({ kind: "folder", path: "/b" }, "constructor")).toThrow(/not saved/);
	});

	it.each([
		"{\"orgs\": {\"kaneo\": {\"token\": \"nt_live_secret\" oops",
		"[]",
		JSON.stringify({ version: 2, orgs: {}, links: [] }),
		JSON.stringify({ version: 1, orgs: { kaneo: { token: "nt_live_secret" } }, links: [] }),
		JSON.stringify({ version: 1, orgs: { kaneo: { token: "!echo nt_live_secret", baseUrl: "https://x.example" } }, links: [] }),
		JSON.stringify({ version: 1, orgs: {}, links: [{ kind: "git", path: "relative", org: "kaneo" }] }),
	])("rejects malformed content without showing it: %#", (content) => {
		writeFileSync(path(), content);
		let message = "";
		try { readOrgStore(); } catch (error) { message = (error as Error).message; }
		expect(message).toContain("neon-orgs.json");
		expect(message).not.toContain("nt_live_secret");
		expect(() => saveOrg("other", org)).toThrow();
		expect(readFileSync(path(), "utf8")).toBe(content);
	});

	it("writes nothing for an invalid organization", () => {
		expect(() => saveOrg("kaneo", { ...org, token: "$SECRET" })).toThrow();
		expect(() => saveOrg("kaneo", { ...org, baseUrl: "ftp://x" })).toThrow();
		expect(existsSync(path())).toBe(false);
	});
});
