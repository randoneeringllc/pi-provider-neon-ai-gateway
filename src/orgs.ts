import { existsSync } from "node:fs";
import { dirname } from "node:path";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { NEON_API_BASE_URL, normalizeNeonBaseUrl, resolveNeonManagementKey } from "./config.js";
import { readAuthFile, validateGatewayToken, validateManagementKey, writeAuthFile } from "./auth.js";
import {
	getOrg, linkLocation, readOrgStore, removeOrg, saveOrg, unlinkLocation, validateOrgName, type Location, type OrgStore,
} from "./org-store.js";
import { publishOrgStatus, selectOrg, type OrgSelection } from "./org-router.js";
import { findLink, locate } from "./repo-location.js";

const PROVIDER_ID = "neon";

export interface Organization {
	id: string;
	name: string;
	plan?: string;
}

export interface Organization {
	id: string;
	name: string;
	plan?: string;
}

export interface ActiveOrg {
	orgId: string;
	orgDisplay: string;
	wasAutoDiscovered: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseOrganizations(value: unknown): Organization[] {
	if (!isRecord(value) || !Array.isArray(value.organizations)) return [];
	return value.organizations.flatMap((entry): Organization[] => {
		if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.name !== "string") return [];
		return [{ id: entry.id, name: entry.name, plan: typeof entry.plan === "string" ? entry.plan : undefined }];
	});
}

async function managementApiFetch(path: string, apiKey: string): Promise<Response> {
	const response = await fetch(`${NEON_API_BASE_URL}${path}`, {
		headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
	});
	if (!response.ok) {
		let detail = "";
		try {
			const body: unknown = await response.clone().json();
			if (isRecord(body) && typeof body.message === "string") detail = `: ${body.message}`;
		} catch { /* preserve status when body is not JSON */ }
		throw new Error(`Neon management API returned status ${response.status}${detail}`);
	}
	return response;
}

export async function listOrganizations(apiKey: string): Promise<Organization[]> {
	const response = await managementApiFetch("/users/me/organizations", apiKey);
	return parseOrganizations(await response.json());
}

export async function setActiveOrg(orgId: string): Promise<void> {
	const file = readAuthFile();
	const stored = file[PROVIDER_ID];
	if (!stored || typeof stored !== "object") throw new Error("No Neon credential is configured");
	const credential = stored as Record<string, unknown>;
	credential.orgId = orgId;
	file[PROVIDER_ID] = credential;
	await writeAuthFile(file);
}

export async function resolveActiveOrg(options: {
	storedOrgId?: string;
	apiKey: string;
}): Promise<ActiveOrg> {
	if (options.storedOrgId) {
		return { orgId: options.storedOrgId, orgDisplay: options.storedOrgId, wasAutoDiscovered: false };
	}
	const organizations = await listOrganizations(options.apiKey);
	const first = organizations[0];
	if (!first) throw new Error("Neon management API returned no organizations for this key");
	await setActiveOrg(first.id);
	return {
		orgId: first.id,
		orgDisplay: `${first.name} (${first.id})`,
		wasAutoDiscovered: true,
	};
}

function formatOrg(org: Organization, index: number, activeId?: string): string {
	const marker = org.id === activeId ? "*" : " ";
	const plan = org.plan ? ` [${org.plan}]` : "";
	return `${marker} ${index + 1}. ${org.name} (${org.id})${plan}`;
}

function readStoredCredential(): { managementKey: string | undefined; orgId: string | undefined } {
	const file = readAuthFile();
	const stored = file[PROVIDER_ID];
	if (!stored || typeof stored !== "object") return { managementKey: undefined, orgId: undefined };
	const obj = stored as Record<string, unknown>;
	return {
		managementKey: typeof obj.managementKey === "string" ? obj.managementKey : undefined,
		orgId: typeof obj.orgId === "string" ? obj.orgId : undefined,
	};
}

const USAGE = "Usage: /neon-org [list | use <id|name> | add <name> | link <name> | unlink | remove <name>]";
const DEFAULT_ONLY_NOTE = "This changes billing reports for your default login only. Requests keep its gateway token and credits.";

function describeLinks(store: OrgStore, name: string): string[] {
	return store.links.filter((link) => link.org === name).map((link) =>
		`    ${describeLocation(link)}${existsSync(link.path) ? "" : " (missing; this link no longer applies)"}`);
}

function describeLocation(location: Location): string {
	return location.kind === "git" ? dirname(location.path) : `${location.path} and its subfolders`;
}

function formatSavedOrgs(): string[] {
	const store = readOrgStore();
	const names = Object.keys(store.orgs).sort();
	if (names.length === 0) return [];
	return ["Saved organizations:", ...names.flatMap((name) => {
		const org = store.orgs[name]!;
		return [
			`  ${name}${org.orgId ? ` (${org.orgId})` : ""}${org.managementKey ? "" : " (no management key)"}`,
			...describeLinks(store, name),
		];
	})];
}

export function formatSelection(selection: OrgSelection, defaultOrgId?: string): string {
	if (selection.kind === "error") return `Neon organization error: ${selection.message}`;
	if (selection.kind === "linked") {
		return `Active Neon organization: ${selection.name}${selection.org.orgId ? ` (${selection.org.orgId})` : ""}, linked at ${describeLocation(selection.link)}`;
	}
	return defaultOrgId
		? `Active Neon organization: ${defaultOrgId} (default login; no link applies here)`
		: "Using your default Neon login (no link applies here). No active org is saved for its billing reports. Run /neon-org list to see options.";
}

async function addOrg(name: string, ctx: ExtensionCommandContext): Promise<void> {
	validateOrgName(name);
	const saved = getOrg(readOrgStore(), name);
	if (saved && !await ctx.ui.confirm(
		`Update '${name}'?`, "Leave a field blank to keep its saved value. Its links stay in place.",
	)) {
		ctx.ui.notify(`Kept the saved credentials for '${name}'.`, "info");
		return;
	}
	const cancelled = (): void => ctx.ui.notify(`Cancelled. Nothing was changed for '${name}'.`, "warning");
	const keep = saved ? " (blank keeps the saved one)" : "";
	const tokenInput = await ctx.ui.input(`Enter the AI Gateway token for '${name}'${keep}`);
	if (tokenInput === undefined) return cancelled();
	const token = tokenInput.trim() || saved?.token;
	if (!token) return cancelled();
	validateGatewayToken(token);
	const baseUrlInput = await ctx.ui.input(`Enter the AI Gateway URL for '${name}'${keep}`, saved?.baseUrl ?? "https://br-example-api.ai.c-2.us-east-2.aws.neon.tech");
	if (baseUrlInput === undefined) return cancelled();
	const baseUrlValue = baseUrlInput.trim() || saved?.baseUrl;
	if (!baseUrlValue) return cancelled();
	const baseUrl = normalizeNeonBaseUrl(baseUrlValue);
	const managementKeyInput = await ctx.ui.input(`Management API key for '${name}' (${saved?.managementKey ? "blank keeps the saved one" : "optional, enables billing commands"}; format: napi_...)`);
	if (managementKeyInput === undefined) return cancelled();
	const managementKey = managementKeyInput.trim() || saved?.managementKey;
	let orgId: string | undefined;
	if (managementKey) {
		validateManagementKey(managementKey);
		const organizations = await listOrganizations(managementKey);
		if (organizations.length === 0) throw new Error("That management key cannot access any organization. Nothing was changed.");
		const options = organizations.map((org) => `${org.name} (${org.id})`);
		const choice = await ctx.ui.select(`Which organization owns the '${name}' gateway token?`, options);
		if (choice === undefined) return cancelled();
		orgId = organizations[options.indexOf(choice)]!.id;
	}
	saveOrg(name, { token, baseUrl, ...(managementKey ? { managementKey } : {}), ...(orgId ? { orgId } : {}) });
	ctx.ui.notify([
		`Saved Neon organization '${name}'${orgId ? ` (${orgId})` : ""}.`,
		...(managementKey ? [] : ["Billing commands are unavailable for it without a management key."]),
		`Run /neon-org link ${name} in a repository to use its credits there.`,
	].join("\n"), "info");
}

async function removeSavedOrg(name: string, ctx: ExtensionCommandContext): Promise<void> {
	const store = readOrgStore();
	requireSavedOrg(store, name);
	const links = describeLinks(store, name);
	const confirmed = await ctx.ui.confirm(`Remove '${name}'?`, [
		"This deletes its saved credentials from this machine.",
		...(links.length ? ["These locations will use your default login and its credits:", ...links] : []),
	].join("\n"));
	if (!confirmed) {
		ctx.ui.notify(`Kept '${name}'. Nothing changed.`, "info");
		return;
	}
	removeOrg(name);
	ctx.ui.notify(`Removed '${name}' and ${links.length} link${links.length === 1 ? "" : "s"}. Its token still works until you revoke it in Neon.`, "info");
}

function requireSavedOrg(store: OrgStore, name: string): void {
	if (getOrg(store, name)) return;
	const names = Object.keys(store.orgs).sort();
	throw new Error(`Neon organization '${name}' is not saved. ${names.length ? `Saved: ${names.join(", ")}.` : `Run /neon-org add ${name} first.`}`);
}

async function changeSavedOrgs(subcommand: string, name: string, ctx: ExtensionCommandContext): Promise<void> {
	const cwd = ctx.cwd ?? process.cwd();
	if (subcommand === "unlink") {
		const link = findLink(readOrgStore().links, cwd);
		if (!link || !unlinkLocation(link)) {
			ctx.ui.notify("No Neon organization is linked here.", "info");
			return;
		}
		ctx.ui.notify(`Unlinked ${describeLocation(link)}. It uses your default Neon login from the next prompt.`, "info");
	} else if (!name) {
		ctx.ui.notify(USAGE, "warning");
		return;
	} else if (subcommand === "add") {
		await addOrg(name, ctx);
	} else if (subcommand === "remove") {
		await removeSavedOrg(name, ctx);
	} else {
		requireSavedOrg(readOrgStore(), name);
		const location = locate(cwd);
		linkLocation(location, name);
		ctx.ui.notify(`Linked ${describeLocation(location)} to '${name}'. Requests here use its credits from the next prompt.`, "info");
	}
	publishOrgStatus(ctx.ui, selectOrg(cwd));
}

export function registerNeonOrgCommand(pi: ExtensionAPI): void {
	pi.registerCommand("neon-org", {
		description: "Show, save, or link Neon organizations, or switch the default login's billing organization",
		handler: async (args, ctx) => {
			const command = args.trim();
			const [subcommand = "", ...rest] = command.split(/\s+/u);
			if (["add", "link", "unlink", "remove"].includes(subcommand)) {
				try {
					await changeSavedOrgs(subcommand, rest.join(" "), ctx);
				} catch (error) {
					ctx.ui.notify((error as Error).message, "error");
				}
				return;
			}

			const stored = readStoredCredential();
			const managementKey = resolveNeonManagementKey({
				processEnv: process.env as Record<string, string | undefined>,
				storedManagementKey: stored.managementKey,
			});
			let saved: string[] = [];
			const selection = selectOrg(ctx.cwd ?? process.cwd());
			try { saved = formatSavedOrgs(); } catch { /* selectOrg reports the same store error. */ }

			if (!command) {
				ctx.ui.notify([formatSelection(selection, stored.orgId), ...saved].join("\n"), selection.kind === "error" ? "error" : "info");
				return;
			}
			if (subcommand === "list" && !managementKey && saved.length > 0) {
				ctx.ui.notify([...saved, "Your default login has no management key, so its organizations are not listed."].join("\n"), "info");
				return;
			}
			if (!managementKey) {
				ctx.ui.notify("Neon organization unavailable: no management key configured. Re-run /neon-login or export NEON_API_KEY.", "warning");
				return;
			}

			try {
				const organizations = await listOrganizations(managementKey);
				if (subcommand === "list") {
					if (organizations.length === 0) {
						ctx.ui.notify("No Neon organizations found for this management key.", "warning");
						return;
					}
					ctx.ui.notify([
						...(saved.length ? [...saved, "Default login's organizations:"] : []),
						...organizations.map((org, index) => formatOrg(org, index, stored.orgId)),
					].join("\n"), "info");
					return;
				}
				if (subcommand === "use") {
					const query = rest.join(" ").trim().toLowerCase();
					if (!query) {
						ctx.ui.notify("Usage: /neon-org use <id|name>", "warning");
						return;
					}
					const matches = organizations.filter((org) => org.id.toLowerCase() === query || org.name.toLowerCase() === query);
					if (matches.length === 0) {
						const hint = getOrg(readOrgStore(), query) ? ` To use its credits in this repository, run /neon-org link ${query}.` : "";
						ctx.ui.notify(`No Neon organization matched '${rest.join(" ")}'.${hint}`, "warning");
						return;
					}
					if (matches.length > 1) {
						ctx.ui.notify(`Multiple Neon organizations matched '${rest.join(" ")}'. Use the exact organization id.`, "warning");
						return;
					}
					await setActiveOrg(matches[0]!.id);
					ctx.ui.notify(`Active Neon organization set to ${matches[0]!.name} (${matches[0]!.id}).\n${DEFAULT_ONLY_NOTE}`, "info");
					return;
				}
				ctx.ui.notify(USAGE, "warning");
			} catch (error) {
				ctx.ui.notify(`Neon organization unavailable: ${(error as Error).message}`, "warning");
			}
		},
	});
}
