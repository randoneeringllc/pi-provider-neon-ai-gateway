import { googleGenerativeAIApi, normalizeContext } from "@earendil-works/pi-ai/compat";
import type { Api, AssistantMessageEventStream, Context, Model, SimpleStreamOptions } from "@earendil-works/pi-ai/compat";
import { NEON_GEMINI_PROVIDER_ID, resolveNeonGeminiBaseUrl } from "./config.js";
import { NEON_MODELS } from "./models.js";
import { missingBaseUrlStream } from "./stream.js";

const GEMINI_MODEL_IDS = new Set(["gemini-4-argon", "gemini-4-carbon"]);

export const GEMINI_MODELS: Model<"google-generative-ai">[] = NEON_MODELS
	.filter((model) => GEMINI_MODEL_IDS.has(model.id))
	.map(({ id, name, baseUrl, input, reasoning, contextWindow, maxTokens, cost }) => ({
		id, name, baseUrl, input, reasoning, contextWindow, maxTokens, cost,
		api: "google-generative-ai", provider: NEON_GEMINI_PROVIDER_ID,
		thinkingLevelMap: { off: "off", minimal: "low", low: "low", medium: "medium", high: "high", xhigh: "high", max: "high" },
	}));

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function omitDisabledThinking(payload: unknown): unknown {
	if (!isRecord(payload) || !isRecord(payload.config) || !isRecord(payload.config.thinkingConfig)) return payload;
	if (payload.config.thinkingConfig.thinkingBudget !== 0) return payload;
	// Gemini 4 accepts thinking levels, not a token budget. An omitted setting uses the model default.
	const { thinkingConfig: _, ...config } = payload.config;
	return { ...payload, config };
}

export function streamNeonGemini(
	model: Model<Api>,
	context: Context,
	options?: SimpleStreamOptions,
): AssistantMessageEventStream {
	if (model.api !== "google-generative-ai") {
		throw new Error(`streamNeonGemini expects google-generative-ai, got ${model.api}`);
	}
	let baseUrl: string | undefined;
	try {
		baseUrl = resolveNeonGeminiBaseUrl({ processEnv: process.env, credentialEnv: options?.env });
	} catch (error) {
		return missingBaseUrlStream(model, (error as Error).message);
	}
	if (!baseUrl) return missingBaseUrlStream(model);
	const token = options?.apiKey?.trim();
	if (!token || /^[!$]/u.test(token)) {
		return missingBaseUrlStream(model, "Neon AI Gateway token not configured. Set NEON_AI_GATEWAY_TOKEN or run /neon-login.");
	}
	const headers = Object.fromEntries(Object.entries({ ...model.headers, ...options?.headers })
		.filter(([key]) => !["authorization", "x-goog-api-key"].includes(key.toLowerCase())));
	return googleGenerativeAIApi().streamSimple({ ...model, baseUrl, headers: undefined } as Model<"google-generative-ai">,
		normalizeContext(context), {
			...options,
			// The Google SDK requires a key, but Neon authenticates only the bearer header.
			apiKey: "unused",
			headers: { ...headers, Authorization: `Bearer ${token}` },
			onPayload: async (payload, resolvedModel) => {
				const normalized = omitDisabledThinking(payload);
				return await options?.onPayload?.(normalized, resolvedModel) ?? normalized;
			},
		});
}
