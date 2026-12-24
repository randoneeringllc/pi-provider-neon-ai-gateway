import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readBillingContext } from "./account.js";
import { validateGatewayToken } from "./auth.js";
import { NEON_API_BASE_URL, NEON_AI_GATEWAY_TOKEN_ENV, resolveNeonBaseUrl } from "./config.js";
import { readNeonDecisionCredential } from "./decision-tool.js";
import { selectOrg, withGatewayCredential, type GatewayCredential, type OrgSelection } from "./org-router.js";
import { listOrganizations } from "./orgs.js";

const METRICS = {
	ai_gateway_input_tokens: "input",
	ai_gateway_output_tokens: "output",
	ai_gateway_total_tokens: "total",
	ai_gateway_cached_input_tokens: "cached input",
	ai_gateway_cache_creation_tokens: "cache creation",
	ai_gateway_reasoning_tokens: "reasoning",
} as const;
const MAX_PAGES = 20;
const number = new Intl.NumberFormat("en-US");

type Metric = keyof typeof METRICS;
type Totals = Map<Metric, number>;

function record(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function rows(value: unknown): Record<string, unknown>[] {
	if (!Array.isArray(value)) throw new Error("Neon returned an invalid list.");
	return value.map(record);
}

async function getJson(url: string, key: string, label: string): Promise<unknown> {
	let response: Response;
	try {
		response = await fetch(url, {
			headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
			redirect: "error",
			signal: AbortSignal.timeout(10_000),
		});
	} catch {
		throw new Error(`${label} request failed. Check your connection and try again.`);
	}
	if (!response.ok) {
		await response.body?.cancel().catch(() => undefined);
		if (label === "Neon usage" && response.status === 403) {
			throw new Error("Neon usage returned HTTP 403. Consumption history requires an eligible paid plan and management access.");
		}
		throw new Error(`${label} request failed (HTTP ${response.status}). Check your credentials and access.`);
	}
	try {
		return await response.json() as unknown;
	} catch {
		throw new Error(`${label} returned an unreadable response.`);
	}
}

export function formatLiveNeonModels(selection: OrgSelection = selectOrg(process.cwd())): Promise<string> {
	return withGatewayCredential(selection, readNeonDecisionCredential, formatModelsFor);
}

async function formatModelsFor(credential: GatewayCredential | undefined): Promise<string> {
	const token = credential?.key?.trim() || credential?.env?.[NEON_AI_GATEWAY_TOKEN_ENV]?.trim() || process.env[NEON_AI_GATEWAY_TOKEN_ENV]?.trim();
	const base = resolveNeonBaseUrl({ credentialEnv: credential?.env, processEnv: process.env });
	if (!token || !base) throw new Error("Live model discovery needs a gateway token and URL. Run /neon-login or set both gateway environment variables.");
	validateGatewayToken(token);
	const response = record(await getJson(`${base}/models`, token, "Neon live models"));
	if (response.object !== "list") throw new Error("Neon live models returned an invalid response.");
	const models = [...new Set(rows(response.data).flatMap(({ enabled, id }) => {
		if (typeof id !== "string" || !id.trim() || typeof enabled !== "boolean") {
			throw new Error("Neon live models returned an invalid model entry.");
		}
		return enabled ? [id] : [];
	}))].sort();
	return [
		`Enabled models on this Neon Gateway (${models.length}):`,
		...(models.length ? models.map((id) => `  ${id}`) : ["  No enabled models returned."]),
		"The live list does not change the Pi model picker.",
	].join("\n");
}

function sumPeriods(totals: Totals, value: unknown): void {
	for (const period of rows(value)) {
		for (const timeframe of rows(period.consumption)) {
			for (const row of rows(timeframe.metrics)) {
				const name = row.metric_name;
				if (typeof name !== "string" || !Object.hasOwn(METRICS, name)) continue;
				const metric = name as Metric;
				const count = row.value;
				if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
					throw new Error("Neon usage returned an invalid token count.");
				}
				const total = (totals.get(metric) ?? 0) + count;
				if (!Number.isSafeInteger(total)) throw new Error("Neon usage token count exceeded safe precision.");
				totals.set(metric, total);
			}
		}
	}
}

export async function formatNeonUsage(apiKey: string, orgId: string, projectId?: string, orgDisplay = orgId): Promise<string> {
	const kind = projectId ? "branches" : "projects";
	const end = new Date();
	end.setUTCHours(0, 0, 0, 0);
	const start = new Date(end);
	start.setUTCDate(start.getUTCDate() - 7);
	const url = new URL(`${NEON_API_BASE_URL}/consumption_history/v2/${kind}`);
	url.search = new URLSearchParams({
		org_id: orgId, from: start.toISOString(), to: end.toISOString(), granularity: "daily",
		metrics: Object.keys(METRICS).join(","), limit: "100",
		...(projectId ? { project_ids: projectId } : {}),
	}).toString();
	const results = new Map<string, Totals>();
	const cursors = new Set<string>();
	for (let page = 1; page <= MAX_PAGES; page++) {
		const response = record(await getJson(url.href, apiKey, "Neon usage"));
		for (const row of rows(response[kind])) {
			const id = projectId ? row.branch_id : row.project_id;
			if (typeof id !== "string" || !id.trim()) throw new Error("Neon usage returned a row without an ID.");
			if (results.has(id)) throw new Error("Neon usage returned a duplicate row.");
			const totals: Totals = new Map();
			sumPeriods(totals, row.periods);
			results.set(id, totals);
		}
		const cursor = record(response.pagination).cursor;
		if (typeof cursor !== "string" || !cursor) break;
		if (cursors.has(cursor)) throw new Error("Neon usage returned a repeated cursor; no partial totals shown.");
		if (page === MAX_PAGES) throw new Error("Neon usage exceeded 20 pages; no partial totals shown. Try a specific project ID.");
		cursors.add(cursor);
		url.searchParams.set("cursor", cursor);
	}
	const lines = [
		`Neon Gateway usage by ${projectId ? "branch" : "project"}: ${start.toISOString().slice(0, 10)} to ${end.toISOString().slice(0, 10)} (exclusive, UTC)`,
		projectId ? `Org: ${orgDisplay} | Project: ${projectId}` : `Org: ${orgDisplay}`,
	];
	for (const [id, totals] of [...results].sort(([a], [b]) => a.localeCompare(b))) {
		const values = Object.entries(METRICS).flatMap(([metric, label]) => {
			const total = totals.get(metric as Metric);
			return total === undefined ? [] : [`${label} ${number.format(total)}`];
		});
		lines.push(`  ${id}: ${values.length ? values.join(" | ") : "no Gateway usage reported"}`);
	}
	if (!results.size) lines.push(`  No ${kind} reported.`);
	lines.push("Neon-reported token counts, not dollar spend. Recent usage may be delayed.");
	return lines.join("\n");
}

export function registerNeonUsageCommand(pi: ExtensionAPI): void {
	pi.registerCommand("neon-usage", {
		description: "Show Neon Gateway token usage for the last seven complete UTC days; pass a project ID for branch totals",
		handler: async (args, ctx) => {
			const projectId = args.trim() || undefined;
			if (projectId && !/^[a-z0-9][a-z0-9-]*$/iu.test(projectId)) {
				ctx.ui.notify("Usage: /neon-usage [project-id]", "warning");
				return;
			}
			try {
				const billing = await readBillingContext(ctx.cwd);
				if (billing.problem) throw new Error(billing.problem);
				const key = billing.managementKey;
				if (!key) throw new Error("Neon usage needs a management key. Run /neon-login or set NEON_API_KEY.");
				const orgId = billing.orgId ?? (await listOrganizations(key))[0]?.id;
				if (!orgId) throw new Error("Neon returned no organization for this management key.");
				ctx.ui.notify(await formatNeonUsage(key, orgId, projectId, billing.orgDisplay), "info");
			} catch (error) {
				ctx.ui.notify(error instanceof Error ? error.message : "Neon usage lookup failed.", "warning");
			}
		},
	});
}
