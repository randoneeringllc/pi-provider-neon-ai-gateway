import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { AI_GATEWAY_MIN_BALANCE_CENTS, aggregateLocalSpend, fetchAiGatewayCreditBalance, fetchSpendingLimit, formatUsd, readBillingContext, readStoredNeonCredential } from "./account.js";
import { readAuthFile, writeAuthFile } from "./auth.js";
import { resolveNeonManagementKey } from "./config.js";
import { OrgRouter } from "./org-router.js";

const PROVIDER_ID = "neon";

export function readCapBlockEnabled(): boolean {
	const file = readAuthFile();
	const stored = file[PROVIDER_ID];
	return Boolean(stored && typeof stored === "object" && (stored as Record<string, unknown>).capBlockEnabled === true);
}

async function persistCapBlockEnabled(enabled: boolean): Promise<void> {
	const file = readAuthFile();
	const stored = file[PROVIDER_ID];
	const credential = stored && typeof stored === "object" ? { ...(stored as Record<string, unknown>) } : {};
	credential.capBlockEnabled = enabled;
	file[PROVIDER_ID] = credential;
	await writeAuthFile(file);
}

export function registerNeonCapBlockCommand(pi: ExtensionAPI, router: OrgRouter = new OrgRouter()): void {
	pi.registerCommand("neon-cap-block", {
		description: "Enable or disable blocking Neon requests at the local Neon cap or below $2 credit",
		handler: async (args, ctx) => {
			const command = args.trim().toLowerCase();
			if (command === "on" || command === "off") {
				const stored = await readStoredNeonCredential();
				const managementKey = (await readBillingContext(ctx.cwd)).managementKey ??
					resolveNeonManagementKey({ processEnv: process.env, storedManagementKey: stored.managementKey });
				if (!managementKey) {
					ctx.ui.notify("Neon cap blocking unavailable: no management key configured.", "warning");
					return;
				}
				await persistCapBlockEnabled(command === "on");
				if (command === "off") router.blockReason = undefined;
				ctx.ui.notify(`Neon cap blocking ${command === "on" ? "enabled" : "disabled"}.`, "info");
				return;
			}
			if (command !== "" && command !== "status") {
				ctx.ui.notify("Usage: /neon-cap-block [on | off | status]", "warning");
				return;
			}
			const enabled = readCapBlockEnabled();
			const billing = await readBillingContext(ctx.cwd);
			if (billing.problem) {
				ctx.ui.notify(`Neon cap blocking is ${enabled ? "enabled" : "disabled"}. ${billing.problem}`, "warning");
				return;
			}
			if (!billing.managementKey) {
				ctx.ui.notify(`Neon cap blocking is ${enabled ? "enabled" : "disabled"}, but no management key is configured.`, "warning");
				return;
			}
			ctx.ui.notify(`Neon cap blocking is ${enabled ? "enabled" : "disabled"}.`, "info");
		},
	});
}

export function registerNeonCapBlockGuard(pi: ExtensionAPI, router: OrgRouter): void {
	pi.on("before_agent_start", async (_event, ctx) => {
		router.blockReason = undefined;
		try {
			if (!readCapBlockEnabled()) return;
			const { org, orgId, managementKey } = await readBillingContext(ctx.cwd);
			if (!managementKey || !orgId) return;
			const [cap, balance, local] = await Promise.all([
				fetchSpendingLimit(orgId, managementKey).catch(() => null),
				fetchAiGatewayCreditBalance(orgId, managementKey),
				aggregateLocalSpend(getAgentDir(), org),
			]);
			let reason: string;
			if (balance !== null && balance.balanceCents < AI_GATEWAY_MIN_BALANCE_CENTS) {
				reason = `current prepaid balance ${formatUsd(balance.balanceCents / 100)} is below the ${formatUsd(AI_GATEWAY_MIN_BALANCE_CENTS / 100)} minimum. Add credits under Billing in the Neon Console to resume Gateway calls; a temporary retry does not replenish credits.`;
			} else if (cap !== null && local.totalCost >= cap) {
				reason = `local spend ${formatUsd(local.totalCost)} has reached the local comparison cap of ${formatUsd(cap)} on this machine. This is a local estimate, not your Neon billing total.`;
			} else {
				return;
			}
			router.blockReason = `Neon cap block${org ? ` for ${org}` : ""}: ${reason} No request was sent. Run /neon-cap-block off to disable this guard.`;
		} catch {
			// Fail open if the limit cannot be verified.
		}
	});
}
