import { googleGenerativeAIApi, normalizeContext } from "@earendil-works/pi-ai/compat";
import type { Api, AssistantMessageEventStream, Context, Model, SimpleStreamOptions } from "@earendil-works/pi-ai/compat";
import { NEON_GEMINI_PROVIDER_ID, resolveNeonGeminiBaseUrl } from "./config.js";
import { NEON_MODELS } from "./models.js";
import { missingBaseUrlStream } from "./stream.js";

const GEMINI_MODEL_IDS = new Set(["gemini-4-argon", "gemini-4-carbon", "gemini-4-neon"]);
const GOOGLE_BACKEND_FLAGS = ["GOOGLE_GENAI_USE_ENTERPRISE", "GOOGLE_GENAI_USE_VERTEXAI"] as const;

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
	// The SDK uses the first defined flag to select the backend, and Pi cannot override it.
	const backendFlag = GOOGLE_BACKEND_FLAGS.find((key) => process.env[key] !== undefined);
	if (backendFlag && process.env[backendFlag]?.trim().toLowerCase() === "true") {
		return missingBaseUrlStream(model, `Unset ${backendFlag} before using neon-gemini. Neon requires the Gemini Developer API, not Vertex AI.`);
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
				const override = await options?.onPayload?.(normalized, resolvedModel);
				return override === undefined ? normalized : override;
			},
		});
}
