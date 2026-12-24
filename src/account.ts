/**
 * Neon management API integration: /neon-balance.
 *
 * The Neon AI Gateway token has `ai_gateway:invoke` scope only. It cannot
 * query the management API. To read the org spending limit we ask the
 * user for a separate Neon management API key (`napi_...`), stored on the
 * existing `neon` auth.json entry under `managementKey`.
 *
 * This module does three things:
 *
 *   1. Aggregate this machine's local Neon spend from session JSONL files.
 *   2. Hit the public Neon management API to resolve the org id (cached
 *      back to auth.json) and the configured spending cap.
 *   3. Render the /neon-balance notification combining the two.
 *
 * No real money data is ever sent through the gateway token path.
 */

import { opendir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import {
	isNeonProviderId,
	NEON_AI_GATEWAY_BASE_URL_ENV,
	NEON_API_BASE_URL,
	resolveNeonManagementKey,
} from "./config.js";
import { readAuthFile, writeAuthFile } from "./auth.js";
import { selectOrg } from "./org-router.js";
import { resolveActiveOrg } from "./orgs.js";

const PROVIDER_ID = "neon";
const MANAGEMENT_API_TIMEOUT_MS = 10_000;

export interface LocalSpend {
	totalCost: number;
	sessionCount: number;
	firstTimestamp: number | undefined;
}

export interface StoredNeonCredential {
	managementKey: string | undefined;
	orgId: string | undefined;
	gatewayBaseUrl: string | undefined;
}

/**
 * Walk ~/.pi/agent/sessions/ recursively and sum the `usage.cost.total` of
 * Neon provider messages and successful decision and embedding tool results.
 * Skips zero-cost messages and malformed JSONL lines.
 *
 * Exported for direct testing. Returns zeros when the sessions dir does
 * not exist (first run).
 */
export async function aggregateLocalSpend(agentDir: string, org: string | null = null): Promise<LocalSpend> {
	const root = join(agentDir, "sessions");
	const files = await collectJsonlFiles(root);
	let totalCost = 0;
	let sessionCount = 0;
	let firstTimestamp: number | undefined;
	const seenFiles = new Set<string>();

	for (const file of files) {
		seenFiles.add(file);
		let content: string;
		try {
			content = await readFile(file, "utf-8");
		} catch {
			continue;
		}
		const lines = content.split("\n");
		let fileContributed = false;
		let activeOrg: string | null = null;
		for (const line of lines) {
			const trimmed = line.trim();
			if (!trimmed) continue;
			let parsed: unknown;
			try {
				parsed = JSON.parse(trimmed);
			} catch {
				continue;
			}
			const recordedOrg = readRecordedOrg(parsed);
			if (recordedOrg !== undefined) {
				activeOrg = recordedOrg;
				continue;
			}
			if (activeOrg !== org) continue;
			const usage = extractNeonCost(parsed);
			if (usage === undefined) continue;
			totalCost += usage.cost;
			fileContributed = true;
			if (usage.timestamp !== undefined) {
				if (firstTimestamp === undefined || usage.timestamp < firstTimestamp) {
					firstTimestamp = usage.timestamp;
				}
			}
		}
		if (fileContributed) sessionCount += 1;
	}

	return { totalCost, sessionCount, firstTimestamp };
}

async function collectJsonlFiles(root: string): Promise<string[]> {
	const results: string[] = [];
	let dir;
	try {
		dir = await opendir(root);
	} catch {
		return results;
	}
	for await (const entry of dir) {
		const full = join(root, entry.name);
		if (entry.isDirectory()) {
			const nested = await collectJsonlFiles(full);
			results.push(...nested);
		} else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
			results.push(full);
		}
	}
	return results;
}

function readRecordedOrg(value: unknown): string | null | undefined {
	if (!isRecord(value) || value.type !== "custom" || value.customType !== "neon-org" || !isRecord(value.data)) return undefined;
	const { org } = value.data;
	return typeof org === "string" || org === null ? org : undefined;
}

interface NeonCostSample {
	cost: number;
	timestamp: number | undefined;
}

function extractNeonCost(value: unknown): NeonCostSample | undefined {
	if (!isRecord(value)) return undefined;
	if (value.type !== "message") return undefined;
	const message = value.message;
	if (!isRecord(message)) return undefined;
	if (message.role === "toolResult") {
		if (message.isError === true || (message.toolName !== "neon_decide" && message.toolName !== "neon_embed")) return undefined;
	} else if (!isNeonProviderId(message.provider)) {
		return undefined;
	}
	const usage = message.usage;
	if (!isRecord(usage)) return undefined;
	const cost = usage.cost;
	if (!isRecord(cost)) return undefined;
	const total = cost.total;
	if (typeof total !== "number" || !Number.isFinite(total) || total <= 0) return undefined;
	const ts = message.timestamp;
	return { cost: total, timestamp: typeof ts === "number" ? ts : undefined };
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ---------------------------------------------------------------------------
// Management API helpers
// ---------------------------------------------------------------------------

export function parseSpendingLimit(value: unknown): number | null {
	if (!isRecord(value)) return null;
	const cents = value.spending_limit_cents;
	if (cents === null || cents === undefined) return null;
	if (typeof cents !== "number" || !Number.isFinite(cents)) return null;
	return cents / 100;
}

export interface ParsedOrg {
	id: string;
	name: string;
}

export function parseUserOrganizations(value: unknown): ParsedOrg | undefined {
	if (!isRecord(value)) return undefined;
	const list = value.organizations;
	if (!Array.isArray(list)) return undefined;
	for (const entry of list) {
		if (!isRecord(entry)) continue;
		if (typeof entry.id === "string" && typeof entry.name === "string") {
			return { id: entry.id, name: entry.name };
		}
	}
	return undefined;
}

// https://neon.com/docs/ai-gateway/prepaid-credits#how-credits-and-pricing-work
export const AI_GATEWAY_MIN_BALANCE_CENTS = 200;

export interface AiGatewayCreditBalance {
	balanceCents: number;
	asOf: string;
}

export function parseAiGatewayCreditBalance(value: unknown): AiGatewayCreditBalance | null {
	if (!isRecord(value)) return null;
	const cents = value.balance_cents;
	if (typeof cents !== "number" || !Number.isFinite(cents)) return null;
	const asOf = value.as_of;
	if (typeof asOf !== "string" || asOf.length === 0) return null;
	return { balanceCents: cents, asOf };
}

function formatAsOfUtc(asOf: string): string {
	const date = new Date(asOf);
	if (Number.isNaN(date.getTime())) return asOf;
	return `${date.toISOString().slice(0, 10)} ${date.toISOString().slice(11, 16)} UTC`;
}

/**
 * Fetch the user's first organization via the public Neon management API.
 * The endpoint returns a single org when called with an org-/project-scoped
 * key, which is the common case.
 */
export async function fetchCurrentOrg(apiKey: string): Promise<ParsedOrg> {
	const response = await managementApiFetch("/users/me/organizations", apiKey);
	const parsed: unknown = await response.json();
	const org = parseUserOrganizations(parsed);
	if (!org) {
		throw new Error("Neon management API returned no usable organization for this key");
	}
	return org;
}

/**
 * Fetch the configured spending limit for an org. Returns null when no
 * cap is set (`spending_limit_cents: null`).
 */
export async function fetchSpendingLimit(orgId: string, apiKey: string): Promise<number | null> {
	const response = await managementApiFetch(`/organizations/${orgId}/billing/spending_limit`, apiKey);
	const parsed: unknown = await response.json();
	return parseSpendingLimit(parsed);
}

export async function fetchAiGatewayCreditBalance(
	orgId: string,
	apiKey: string,
): Promise<AiGatewayCreditBalance | null> {
	try {
		const response = await managementApiFetch(`/organizations/${orgId}/billing/aigw_credits/balance`, apiKey);
		if (!response.ok) return null;
		return parseAiGatewayCreditBalance(await response.json());
	} catch {
		return null;
	}
}

async function responseError(response: Response): Promise<Error> {
	let detail = "";
	try {
		const body: unknown = await response.clone().json();
		if (isRecord(body)) {
			const nested = body.error;
			if (typeof body.message === "string") detail = body.message;
			else if (typeof nested === "string") detail = nested;
			else if (isRecord(nested) && typeof nested.message === "string") detail = nested.message;
		}
	} catch {
		try {
			detail = (await response.clone().text()).trim();
		} catch {
			// Keep the status-only message.
		}
	}
	return new Error(`Neon management API returned status ${response.status}${detail ? `: ${detail}` : ""}`);
}

export async function setSpendingLimit(orgId: string, cents: number, apiKey: string): Promise<number> {
	const response = await managementApiFetch(`/organizations/${orgId}/billing/spending_limit`, apiKey, {
		method: "PUT",
		body: JSON.stringify({ spending_limit_cents: cents }),
	});
	if (!response.ok) throw await responseError(response);
	const parsed: unknown = await response.json();
	const amount = parseSpendingLimit(parsed);
	if (amount === null) throw new Error("Neon management API returned no spending limit after update");
	return amount;
}

export async function deleteSpendingLimit(orgId: string, apiKey: string): Promise<void> {
	const response = await managementApiFetch(`/organizations/${orgId}/billing/spending_limit`, apiKey, {
		method: "DELETE",
	});
	if (!response.ok) throw await responseError(response);
}

async function managementApiFetch(
	path: string,
	apiKey: string,
	init: RequestInit = {},
): Promise<Response> {

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), MANAGEMENT_API_TIMEOUT_MS);
	try {
		return await fetch(`${NEON_API_BASE_URL}${path}`, {
			...init,
			headers: {
				Authorization: `Bearer ${apiKey}`,
				Accept: "application/json",
				...(init.body ? { "Content-Type": "application/json" } : {}),
				...init.headers,
			},
			signal: controller.signal,
		});
	} finally {
		clearTimeout(timer);
	}
}

// ---------------------------------------------------------------------------
// Formatters
// ---------------------------------------------------------------------------

export function formatUsd(amount: number): string {
	return `$${amount.toFixed(2)}`;
}

function formatMonthYear(timestamp: number): string {
	const d = new Date(timestamp);
	const month = d.toLocaleString("en-US", { month: "short", year: "numeric" });
	return month;
}

// ---------------------------------------------------------------------------
// Stored credential accessors
// ---------------------------------------------------------------------------

export async function readStoredNeonCredential(): Promise<StoredNeonCredential> {
	const file = readAuthFile();
	const stored = file[PROVIDER_ID];
	if (!stored || typeof stored !== "object") {
		return { managementKey: undefined, orgId: undefined, gatewayBaseUrl: undefined };
	}
	const obj = stored as Record<string, unknown>;
	const env = obj.env;
	const gatewayBaseUrl =
		env && typeof env === "object"
			? (env as Record<string, string>)[NEON_AI_GATEWAY_BASE_URL_ENV]
			: undefined;
	return {
		managementKey: typeof obj.managementKey === "string" ? obj.managementKey : undefined,
		orgId: typeof obj.orgId === "string" ? obj.orgId : undefined,
		gatewayBaseUrl,
	};
}

export interface BillingContext {
	org: string | null;
	orgId?: string;
	orgDisplay?: string;
	managementKey?: string;
	keyCommand: string;
	keySource: string;
	problem?: string;
}

export async function readBillingContext(cwd: string | undefined): Promise<BillingContext> {
	const selection = selectOrg(cwd ?? process.cwd());
	if (selection.kind === "linked") {
		const { name, org } = selection;
		const context = { org: name, keyCommand: `/neon-org add ${name}`, keySource: `the saved organization '${name}'` };
		if (!org.managementKey || !org.orgId) {
			return { ...context, problem: `Neon billing is unavailable here: '${name}' has no management key. Run /neon-org add ${name} to add one.` };
		}
		return { ...context, managementKey: org.managementKey, orgId: org.orgId, orgDisplay: `${name} (${org.orgId})` };
	}
	const context = { org: null, keyCommand: "/neon-login", keySource: "NEON_API_KEY env" };
	if (selection.kind === "error") return { ...context, problem: selection.message };
	const stored = await readStoredNeonCredential();
	return {
		...context,
		orgId: stored.orgId,
		managementKey: resolveNeonManagementKey({ processEnv: process.env, storedManagementKey: stored.managementKey }),
		keySource: stored.managementKey ? "auth.json" : context.keySource,
	};
}

async function resolveBillingOrg(billing: BillingContext, apiKey: string): Promise<{ orgId: string; orgDisplay: string }> {
	if (billing.orgId && billing.orgDisplay) return { orgId: billing.orgId, orgDisplay: billing.orgDisplay };
	return resolveActiveOrg({ storedOrgId: billing.orgId, apiKey });
}

async function persistOrgId(orgId: string): Promise<void> {
	const file = readAuthFile();
	const stored = file[PROVIDER_ID];
	if (!stored || typeof stored !== "object") return;
	const obj = stored as Record<string, unknown>;
	obj.orgId = orgId;
	file[PROVIDER_ID] = obj;
	await writeAuthFile(file);
}

// ---------------------------------------------------------------------------
// /neon-balance command
// ---------------------------------------------------------------------------

export function registerNeonSpendingLimitCommand(pi: ExtensionAPI): void {
	pi.registerCommand("neon-spending-limit", {
		description: "Show or change the Neon organization spending cap",
		handler: async (args, ctx) => {
			const command = args.trim().toLowerCase();
			const setMatch = command.match(/^set\s+(\S+)$/);
			const isClear = command === "clear" || command === "delete" || command === "remove";
			const isShow = command === "" || command === "show";
			if (!isShow && !setMatch && !isClear) {
				ctx.ui.notify(
					"Usage: /neon-spending-limit [show | set <dollars> | clear]\nExample: set 50 for $50.00, set 49.99 for $49.99.",
					"warning",
				);
				return;
			}
			let requestedCents: number | undefined;
			if (setMatch) {
				const rawDollars = setMatch[1]!;
				// Accept whole dollars or up to 2 decimal places.
				if (!/^\d+(\.\d{1,2})?$/.test(rawDollars)) {
					ctx.ui.notify(
						"Invalid amount. Use a positive number of dollars, e.g. /neon-spending-limit set 50 for $50.00 or 49.99 for $49.99.",
						"warning",
					);
					return;
				}
				const dollars = Number.parseFloat(rawDollars);
				const cents = Math.round(dollars * 100);
				if (!Number.isSafeInteger(cents) || cents < 1) {
					ctx.ui.notify(
						"Invalid amount. Use a positive number of dollars, e.g. /neon-spending-limit set 50 for $50.00 or 49.99 for $49.99.",
						"warning",
					);
					return;
				}
				requestedCents = cents;
			}

			const billing = await readBillingContext(ctx.cwd);
			if (billing.problem) {
				ctx.ui.notify(billing.problem, "warning");
				return;
			}
			const { managementKey } = billing;

			if (!managementKey) {
				ctx.ui.notify(
					"Neon spending limit unavailable: no management key configured. Re-run /neon-login or export NEON_API_KEY.",
					"warning",
				);
				return;
			}

			try {
				const active = await resolveBillingOrg(billing, managementKey);
				const orgId = active.orgId;
				const orgDisplay = active.orgDisplay;
				if (requestedCents !== undefined) {
					try {
						const cap = await setSpendingLimit(orgId, requestedCents, managementKey);
						ctx.ui.notify(`Neon spending limit set to ${formatUsd(cap)}.\nOrg: ${orgDisplay}`, "info");
					} catch (error) {
						const message = (error as Error).message;
						if (/status (401|403)\b/.test(message)) {
							ctx.ui.notify(
								`Neon rejected the change: ${message}. The /neon-spending-limit set/clear commands require an organization admin API key. Re-run ${billing.keyCommand} with an admin napi_... key. Your current key is from ${billing.keySource}.`,
								"error",
							);
						} else {
							ctx.ui.notify(`Neon spending limit unavailable: ${message}`, "warning");
						}
					}
					return;
				}
				if (isClear) {
					try {
						await deleteSpendingLimit(orgId, managementKey);
						ctx.ui.notify(`Neon spending limit cleared.\nOrg: ${orgDisplay}`, "info");
					} catch (error) {
						const message = (error as Error).message;
						if (/status (401|403)\b/.test(message)) {
							ctx.ui.notify(
								`Neon rejected the change: ${message}. The /neon-spending-limit set/clear commands require an organization admin API key. Re-run ${billing.keyCommand} with an admin napi_... key. Your current key is from ${billing.keySource}.`,
								"error",
							);
						} else {
							ctx.ui.notify(`Neon spending limit unavailable: ${message}`, "warning");
						}
					}
					return;
				}
				const cap = await fetchSpendingLimit(orgId, managementKey);
				const limit = cap === null ? "(none configured)" : formatUsd(cap);
				ctx.ui.notify(
					`Neon spending limit: ${limit}\nOrg: ${orgDisplay}`,
					"info",
				);
			} catch (error) {
				ctx.ui.notify(`Neon spending limit unavailable: ${(error as Error).message}`, "warning");
			}
		},
	});
}

export function registerNeonAccountCommands(pi: ExtensionAPI): void {
	pi.registerCommand("neon-balance", {
		description: "Show org spending cap and this machine's local Neon spend",
		handler: async (_args, ctx) => {
			const billing = await readBillingContext(ctx.cwd);
			if (billing.problem) {
				ctx.ui.notify(billing.problem, "warning");
				return;
			}
			const { managementKey } = billing;

			if (!managementKey) {
				ctx.ui.notify(
					[
						"Neon balance unavailable: no management key configured.",
						"Re-run /neon-login and paste a Neon management API key (napi_...),",
						"or export NEON_API_KEY before starting pi.",
					].join("\n"),
					"warning",
				);
				return;
			}

			try {
				const active = await resolveBillingOrg(billing, managementKey);
				const orgId = active.orgId;
				const orgDisplay = active.orgDisplay;
				const cap = await fetchSpendingLimit(orgId, managementKey).catch(() => undefined);
				const balance = await fetchAiGatewayCreditBalance(orgId, managementKey);
				const local = await aggregateLocalSpend(getAgentDir(), billing.org);

				const lines: string[] = ["Neon account balance:"];
				const row = (label: string, value: string) =>
					`  ${label.padEnd(15, " ")}${value}`;
				lines.push(row("Org:", orgDisplay));
				lines.push(row("Spending cap:", cap === undefined ? "(unavailable)" : cap === null ? "(none configured)" : formatUsd(cap)));
				lines.push(
					row(
						"Balance:",
						balance === null
							? "(no balance)"
							: `${formatUsd(balance.balanceCents / 100)} (as of ${formatAsOfUtc(balance.asOf)})`,
					),
				);
				if (local.sessionCount === 0) {
					lines.push(row("Local spend:", "$0.00 (no completed Neon sessions on this machine)"));
				} else {
					const since = local.firstTimestamp ? formatMonthYear(local.firstTimestamp) : "unknown";
					lines.push(
						row(
							"Local spend:",
							`${formatUsd(local.totalCost)} across ${local.sessionCount} session${local.sessionCount === 1 ? "" : "s"} (since ${since})`,
						),
					);
				}
				const capHeadroom = cap == null ? undefined : Math.max(0, cap - local.totalCost);
				// Current credits already reflect metered usage, so do not subtract local spend again.
				const creditHeadroom = balance === null ? undefined : Math.max(0, (balance.balanceCents - AI_GATEWAY_MIN_BALANCE_CENTS) / 100);
				if (capHeadroom !== undefined || creditHeadroom !== undefined) {
					const headroom = Math.min(capHeadroom ?? Infinity, creditHeadroom ?? Infinity);
					lines.push(row("Headroom:", `${formatUsd(headroom)} (conservative local estimate)`));
				}
				lines.push(row("Note:", "Local spend ignores other machines and any Neon DB charges. Org-wide credit metering may be delayed."));

				ctx.ui.notify(lines.join("\n"), "info");
			} catch (error) {
				const message = (error as Error).message;
				const level = /401|403|unauthor/i.test(message) ? "error" : "warning";
				ctx.ui.notify(
					`Could not reach the Neon management API: ${message}\nIf your management key is wrong, re-run ${billing.keyCommand}.`,
					level,
				);
			}
		},
	});
}
