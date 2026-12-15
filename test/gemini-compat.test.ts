import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GEMINI_MODELS, streamNeonGemini } from "../src/gemini.js";

const baseUrl = "https://gateway.example/gemini/v1beta/";
const context = { messages: [{ role: "user" as const, content: "Reply OK", timestamp: 0 }] };

function captureRequest(): Request[] {
	const requests: Request[] = [];
	vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
		requests.push(new Request(input, init));
		const chunk = { candidates: [{ content: { role: "model", parts: [{ text: "OK" }] }, finishReason: "STOP" }] };
		return new Response(`data: ${JSON.stringify(chunk)}\n\n`, { headers: { "content-type": "text/event-stream" } });
	});
	return requests;
}

beforeEach(() => {
	vi.stubEnv("GOOGLE_GENAI_USE_ENTERPRISE", undefined);
	vi.stubEnv("GOOGLE_GENAI_USE_VERTEXAI", undefined);
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

describe("native Neon Gemini", () => {
	it("registers only the documented Gemini 4 models with native controls", () => {
		expect(GEMINI_MODELS.map((model) => model.id)).toEqual(["gemini-4-argon", "gemini-4-carbon", "gemini-4-neon"]);
	});

	it("streams through the branch native URL and uses bearer auth without forwarding the token as a Google API key", async () => {
		const requests = captureRequest();
		const model = GEMINI_MODELS.find((entry) => entry.id === "gemini-4-neon");
		if (!model) throw new Error("Gemini 4 Neon is missing from neon-gemini");
		const result = await streamNeonGemini(model, context, {
			apiKey: "fake-neon-token", env: { NEON_AI_GATEWAY_BASE_URL: baseUrl },
			temperature: 0.3, reasoning: "high",
			headers: { authorization: "Bearer wrong-token", "X-Goog-Api-Key": "wrong-key" },
		}).result();
		expect(result).toMatchObject({ stopReason: "stop", content: [{ type: "text", text: "OK" }] });
		const request = requests[0]!;
		expect(request.url).toMatch(/^https:\/\/gateway\.example\/gemini\/v1beta\/models\/gemini-4-neon:streamGenerateContent\?alt=sse$/);
		expect(request.headers.get("authorization")).toBe("Bearer fake-neon-token");
		expect(request.headers.get("x-goog-api-key")).toBe("unused");
		await expect(request.json()).resolves.toMatchObject({
			generationConfig: { temperature: 0.3, thinkingConfig: { thinkingLevel: "HIGH", includeThoughts: true } },
		});
	});

	it("rejects unresolved credentials before making a request", async () => {
		const requests = captureRequest();
		const result = await streamNeonGemini(GEMINI_MODELS[0]!, context, {
			apiKey: "$NEON_AI_GATEWAY_TOKEN", env: { NEON_AI_GATEWAY_BASE_URL: baseUrl },
		}).result();
		expect(result).toMatchObject({ stopReason: "error", errorMessage: expect.stringContaining("token not configured") });
		expect(requests).toHaveLength(0);
	});

	it.each(["GOOGLE_GENAI_USE_ENTERPRISE", "GOOGLE_GENAI_USE_VERTEXAI"])("blocks %s before routing to the wrong backend", async (flag) => {
		vi.stubEnv(flag, " TRUE ");
		const requests = captureRequest();
		const result = await streamNeonGemini(GEMINI_MODELS[0]!, context, {
			apiKey: "fake-neon-token", env: { NEON_AI_GATEWAY_BASE_URL: baseUrl },
		}).result();
		expect(result).toMatchObject({ stopReason: "error", errorMessage: expect.stringContaining(`Unset ${flag}`) });
		expect(requests).toHaveLength(0);
	});

	it("honors the SDK precedence when Enterprise mode is explicitly disabled", async () => {
		vi.stubEnv("GOOGLE_GENAI_USE_ENTERPRISE", "false");
		vi.stubEnv("GOOGLE_GENAI_USE_VERTEXAI", "true");
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const requests = captureRequest();
		const result = await streamNeonGemini(GEMINI_MODELS[0]!, context, {
			apiKey: "fake-neon-token", env: { NEON_AI_GATEWAY_BASE_URL: baseUrl },
		}).result();
		expect(result.stopReason).toBe("stop");
		expect(new URL(requests[0]!.url).pathname).toBe("/gemini/v1beta/models/gemini-4-argon:streamGenerateContent");
	});

	it("does not silently send the original payload when the hook returns null", async () => {
		const requests = captureRequest();
		const result = await streamNeonGemini(GEMINI_MODELS[0]!, context, {
			apiKey: "fake-neon-token", env: { NEON_AI_GATEWAY_BASE_URL: baseUrl }, onPayload: () => null,
		}).result();
		expect(result.stopReason).toBe("error");
		expect(requests).toHaveLength(0);
	});

	it("omits the rejected thinking budget when Pi thinking is off", async () => {
		const requests = captureRequest();
		const result = await streamNeonGemini(GEMINI_MODELS[1]!, context, {
			apiKey: "fake-neon-token", env: { NEON_AI_GATEWAY_BASE_URL: baseUrl }, maxTokens: 256,
		}).result();
		expect(result.stopReason).toBe("stop");
		expect(await requests[0]!.json()).not.toHaveProperty("generationConfig.thinkingConfig");
	});
});
