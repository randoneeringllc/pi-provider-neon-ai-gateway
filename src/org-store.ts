import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { validateGatewayToken, validateManagementKey } from "./auth.js";
import { normalizeNeonBaseUrl } from "./config.js";

export interface SavedOrg {
	token: string;
	baseUrl: string;
	managementKey?: string;
	orgId?: string;
}

export interface Location {
	kind: "git" | "folder";
	path: string;
}

export interface OrgLink extends Location {
	org: string;
}

export interface OrgStore {
	version: 1;
	orgs: Record<string, SavedOrg>;
	links: OrgLink[];
}

export function orgStorePath(): string {
	return join(getAgentDir(), "neon-orgs.json");
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateOrgName(name: string): void {
	if (name === "default") throw new Error("'default' is reserved for your /neon-login or environment credentials. Choose another name.");
	if (!/^[a-z0-9][a-z0-9-]*$/u.test(name)) {
		throw new Error("Organization names can contain only lowercase letters, digits, and hyphens, such as 'kaneo'.");
	}
}

function parseOrg(value: unknown): SavedOrg {
	if (!isRecord(value) || typeof value.token !== "string" || typeof value.baseUrl !== "string") throw new Error("invalid organization");
	const token = value.token.trim();
	if (!token || /\s/u.test(token)) throw new Error("Neon AI Gateway token must be a single nonempty value");
	validateGatewayToken(token);
	const org: SavedOrg = { token, baseUrl: normalizeNeonBaseUrl(value.baseUrl) };
	if (value.managementKey !== undefined) {
		if (typeof value.managementKey !== "string") throw new Error("invalid management key");
		validateManagementKey(value.managementKey);
		org.managementKey = value.managementKey;
	}
	if (value.orgId !== undefined) {
		if (typeof value.orgId !== "string") throw new Error("invalid organization id");
		org.orgId = value.orgId;
	}
	return org;
}

function parseLink(value: unknown): OrgLink {
	if (!isRecord(value) || (value.kind !== "git" && value.kind !== "folder") ||
		typeof value.path !== "string" || !isAbsolute(value.path) || typeof value.org !== "string") {
		throw new Error("invalid link");
	}
	return { kind: value.kind, path: value.path, org: value.org };
}

export function readOrgStore(): OrgStore {
	const path = orgStorePath();
	let raw: string;
	try {
		raw = readFileSync(path, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, orgs: {}, links: [] };
		throw new Error(`Cannot read ${path}. Check its permissions.`);
	}
	try {
		const value: unknown = JSON.parse(raw);
		if (!isRecord(value) || value.version !== 1 || !isRecord(value.orgs) || !Array.isArray(value.links)) throw new Error("invalid store");
		return {
			version: 1,
			orgs: Object.fromEntries(Object.entries(value.orgs).map(([name, org]) => {
				validateOrgName(name);
				return [name, parseOrg(org)];
			})),
			links: value.links.map(parseLink),
		};
	} catch {
		throw new Error(`${path} is not a valid Neon organization file. Fix it, or delete it and add your organizations again.`);
	}
}

function writeOrgStore(store: OrgStore): void {
	mkdirSync(getAgentDir(), { recursive: true });
	const target = orgStorePath();
	const temporary = `${target}.${randomUUID()}.tmp`;
	try {
		writeFileSync(temporary, `${JSON.stringify(store, null, 2)}\n`, { mode: 0o600, flag: "wx" });
		renameSync(temporary, target);
	} finally {
		try { unlinkSync(temporary); } catch { /* Rename already consumed the temporary file. */ }
	}
}

export function getOrg(store: OrgStore, name: string): SavedOrg | undefined {
	return Object.hasOwn(store.orgs, name) ? store.orgs[name] : undefined;
}

export function saveOrg(name: string, org: SavedOrg): void {
	validateOrgName(name);
	const parsed = parseOrg(org);
	const store = readOrgStore();
	store.orgs[name] = parsed;
	writeOrgStore(store);
}

export function removeOrg(name: string): void {
	const store = readOrgStore();
	delete store.orgs[name];
	store.links = store.links.filter((link) => link.org !== name);
	writeOrgStore(store);
}

function sameLocation(a: Location, b: Location): boolean {
	return a.kind === b.kind && a.path === b.path;
}

export function linkLocation(location: Location, name: string): void {
	const store = readOrgStore();
	if (!getOrg(store, name)) throw new Error(`Neon organization '${name}' is not saved.`);
	store.links = [
		...store.links.filter((link) => !sameLocation(link, location)),
		{ kind: location.kind, path: location.path, org: name },
	];
	writeOrgStore(store);
}

export function unlinkLocation(location: Location): boolean {
	const store = readOrgStore();
	const links = store.links.filter((link) => !sameLocation(link, location));
	if (links.length === store.links.length) return false;
	store.links = links;
	writeOrgStore(store);
	return true;
}
