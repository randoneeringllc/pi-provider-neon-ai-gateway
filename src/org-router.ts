import {
	createAssistantMessageEventStream,
	type Api, type AssistantMessageEventStream, type Context, type Model, type SimpleStreamOptions,
} from "@earendil-works/pi-ai/compat";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { NEON_AI_GATEWAY_BASE_URL_ENV, NEON_AI_GATEWAY_TOKEN_ENV } from "./config.js";
import { getOrg, orgStorePath, readOrgStore, type OrgLink, type SavedOrg } from "./org-store.js";
import { findLink } from "./repo-location.js";
import { missingBaseUrlStream } from "./stream.js";

export type OrgSelection =
	| { kind: "default" }
	| { kind: "linked"; name: string; org: SavedOrg; link: OrgLink }
	| { kind: "error"; message: string };

export interface GatewayCredential {
	key?: string;
	env?: Record<string, string | undefined>;
}

type StreamFunction = (model: Model<Api>, context: Context, options?: SimpleStreamOptions) => AssistantMessageEventStream;

export function selectOrg(cwd: string): OrgSelection {
	try {
		const store = readOrgStore();
		if (store.links.length === 0) return { kind: "default" };
		let link: OrgLink | undefined;
		try {
			link = findLink(store.links, cwd);
		} catch {
			return { kind: "error", message: `Cannot tell which Neon organization ${cwd} uses. Check that the folder exists and is readable.` };
		}
		if (!link) return { kind: "default" };
		const org = getOrg(store, link.org);
		if (!org) {
			return { kind: "error", message: `This location is linked to Neon organization '${link.org}', which is not saved. Run /neon-org add ${link.org} or /neon-org unlink.` };
		}
		return { kind: "linked", name: link.org, org, link };
	} catch (error) {
		return { kind: "error", message: error instanceof Error ? error.message : `Cannot read ${orgStorePath()}.` };
	}
}

export class OrgRouter {
	#selection: OrgSelection | undefined;
	blockReason: string | undefined;

	refresh(cwd: string): OrgSelection {
		this.#selection = selectOrg(cwd);
		this.blockReason = undefined;
		return this.#selection;
	}

	current(): OrgSelection {
		return this.#selection ?? this.refresh(process.cwd());
	}

	forRequest(): OrgSelection {
		const selection = this.current();
		return selection.kind !== "error" && this.blockReason ? { kind: "error", message: this.blockReason } : selection;
	}
}

function nameError(name: string, message: string): string {
	return `${message} [Neon org: ${name}]`;
}

function nameStreamErrors(name: string, source: AssistantMessageEventStream): AssistantMessageEventStream {
	const output = createAssistantMessageEventStream();
	void (async () => {
		for await (const event of source) {
			if (event.type === "error" && event.reason === "error") {
				event.error.errorMessage = nameError(name, event.error.errorMessage ?? "Request failed.");
			}
			output.push(event);
		}
		output.end();
	})();
	return output;
}

export function routeStream(router: OrgRouter, stream: StreamFunction): StreamFunction {
	return (model, context, options) => {
		const selection = router.forRequest();
		if (selection.kind === "default") return stream(model, context, options);
		if (selection.kind === "error") return missingBaseUrlStream(model, selection.message);
		const { name, org } = selection;
		const withoutAuth = (headers: Record<string, string | null> | undefined) => Object.fromEntries(
			Object.entries(headers ?? {}).filter(([key]) => !["authorization", "x-api-key", "x-goog-api-key"].includes(key.toLowerCase())),
		);
		return nameStreamErrors(name, stream({ ...model, headers: withoutAuth(model.headers) } as Model<Api>, context, {
			...options,
			apiKey: org.token,
			env: { ...options?.env, [NEON_AI_GATEWAY_TOKEN_ENV]: org.token, [NEON_AI_GATEWAY_BASE_URL_ENV]: org.baseUrl },
			headers: { ...withoutAuth(options?.headers), Authorization: `Bearer ${org.token}` },
		}));
	};
}

export async function withGatewayCredential<T>(
	selection: OrgSelection,
	readDefault: () => GatewayCredential | undefined,
	run: (credential: GatewayCredential | undefined) => Promise<T>,
): Promise<T> {
	if (selection.kind === "error") throw new Error(selection.message);
	if (selection.kind === "default") return run(readDefault());
	try {
		return await run({
			key: selection.org.token,
			env: { [NEON_AI_GATEWAY_TOKEN_ENV]: selection.org.token, [NEON_AI_GATEWAY_BASE_URL_ENV]: selection.org.baseUrl },
		});
	} catch (error) {
		throw new Error(nameError(selection.name, error instanceof Error ? error.message : String(error)));
	}
}

export function publishOrgStatus(ui: { setStatus?: (key: string, text: string | undefined) => void }, selection: OrgSelection): void {
	ui.setStatus?.("neon-org", selection.kind === "linked" ? `neon: ${selection.name}` : selection.kind === "error" ? "neon: org error" : undefined);
}

export function registerOrgRouting(pi: ExtensionAPI, router: OrgRouter): void {
	pi.on("session_start", (_event, ctx) => { publishOrgStatus(ctx.ui, router.refresh(ctx.cwd)); });
	pi.on("before_agent_start", (_event, ctx) => {
		const selection = router.refresh(ctx.cwd);
		publishOrgStatus(ctx.ui, selection);
		if (selection.kind === "error") return;
		const org = selection.kind === "linked" ? selection.name : null;
		const recorded = [...ctx.sessionManager?.getEntries() ?? []].reverse().find((entry) => entry.type === "custom" && entry.customType === "neon-org");
		const last = recorded?.type === "custom" ? (recorded.data as { org?: string | null } | undefined)?.org ?? null : null;
		if (org !== last) pi.appendEntry("neon-org", { org });
	});
}
