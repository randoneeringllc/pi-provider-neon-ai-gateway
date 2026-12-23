import { describe, expect, it } from "vitest";
import { calculateCost, type Usage } from "@earendil-works/pi-ai";
import { ANTHROPIC_MODELS, canonicalModelId, DECISION_MODELS, MODEL_CAPABILITIES, NEON_MODELS, RESPONSES_MODELS, isKnownNeonModel } from "../src/models.js";

describe("context-tier costs", () => {
	it("applies the higher tier above the input threshold including cached tokens", () => {
		const model = NEON_MODELS.find((entry) => entry.id === "gpt-5-6-terra")!;
		const usage: Usage = { input: 200_000, output: 100, cacheRead: 72_000, cacheWrite: 0, totalTokens: 272_100, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
		expect(calculateCost(model, usage).input).toBeCloseTo(0.4);
		usage.input++;
		expect(calculateCost(model, usage).input).toBeCloseTo(0.800004);
		expect(usage.cost.cacheRead).toBeCloseTo(0.0288);
	});

	it.each(["grok-4-6", "grok-4-7"])("applies the published 200k-token tier for %s", (id) => {
		const model = NEON_MODELS.find((entry) => entry.id === id)!;
		expect(model.cost).toMatchObject({ input: 2, output: 6, cacheRead: 0.5, cacheWrite: 0 });
		const usage: Usage = { input: 200_000, output: 1_000_000, cacheRead: 0, cacheWrite: 0, totalTokens: 1_200_000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
		const base = calculateCost(model, usage);
		expect(base.input).toBeCloseTo(0.4);
		expect(base.output).toBeCloseTo(6);
		usage.input++;
		const tiered = calculateCost(model, usage);
		expect(tiered.input).toBeCloseTo(0.800004);
		expect(tiered.output).toBeCloseTo(12);
	});

	it("uses Claude Sonnet 5.5's published cache-read rate on chat and Anthropic Messages", () => {
		for (const model of [NEON_MODELS, ANTHROPIC_MODELS].map((list) => list.find((entry) => entry.id === "claude-sonnet-5-5")!)) {
			expect(model.cost).toMatchObject({ input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 });
		}
	});

	it("applies Responses and Anthropic tier metadata", () => {
		const responses = RESPONSES_MODELS.find((entry) => entry.id === "gpt-5-5-pro")!;
		const anthropic = ANTHROPIC_MODELS.find((entry) => entry.id === "claude-haiku-5-5")!;
		const usage: Usage = { input: 272_001, output: 100, cacheRead: 0, cacheWrite: 0, totalTokens: 272_101, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
		expect(calculateCost(responses, usage).input).toBeCloseTo(16.32006);
		expect(calculateCost(anthropic, usage).input).toBeCloseTo(0.1360005);
	});
});

describe("NEON_MODELS", () => {
	it.each([
		["gpt-5", "gpt-5-4"],
		["gpt-5-mini", "gpt-5-4-mini"],
		["gpt-5-nano", "gpt-5-4-nano"],
	])("replaces retired %s with %s in both catalogs", (retired, replacement) => {
		for (const models of [NEON_MODELS, RESPONSES_MODELS]) {
			expect(models.some((model) => model.id === retired)).toBe(false);
			expect(models.some((model) => model.id === replacement)).toBe(true);
		}
		expect(isKnownNeonModel(`databricks-${retired}`)).toBe(false);
	});

	it("drops gemini-3-6-flash, which Neon no longer publishes", () => {
		expect(NEON_MODELS.some((model) => model.id === "gemini-3-6-flash")).toBe(false);
		expect(MODEL_CAPABILITIES["gemini-3-6-flash"]).toBeUndefined();
		expect(isKnownNeonModel("databricks-gemini-3-6-flash")).toBe(false);
		expect(NEON_MODELS.some((model) => model.id === "gemini-3-7-flash")).toBe(true);
	});

	it.each([
		{ id: "gpt-6-1-terra", name: "GPT-6.1 Terra", contextWindow: 1_050_000, maxTokens: 128_000,
			cost: { input: 1, output: 5, cacheRead: 0.05, cacheWrite: 1.25 } },
		{ id: "claude-fable-5-2", name: "Claude Fable 5.2", contextWindow: 1_000_000, maxTokens: 128_000,
			cost: { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 } },
		{ id: "gemini-4-carbon", name: "Gemini 4 Carbon", contextWindow: 1_048_576, maxTokens: 65_536,
			cost: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 0 } },
	])("registers $id with published metadata and capabilities", (expected) => {
		expect(NEON_MODELS.find((model) => model.id === expected.id)).toMatchObject({
			...expected, reasoning: true, input: ["text", "image"],
		});
		expect(MODEL_CAPABILITIES[expected.id]).toEqual({ temperature: false, toolCall: true });
		expect(isKnownNeonModel(`DATABRICKS-${expected.id.toUpperCase()}`)).toBe(true);
	});

	it("registers Kimi K3.1 Pro with its published limits, prices, and capabilities", () => {
		expect(NEON_MODELS.find((model) => model.id === "kimi-k3-1-pro")).toMatchObject({
			name: "Kimi K3.1 Pro", reasoning: true, input: ["text", "image"],
			contextWindow: 1_048_576, maxTokens: 65_536,
			cost: { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 0 },
		});
		expect(MODEL_CAPABILITIES["kimi-k3-1-pro"]).toEqual({ temperature: true, toolCall: true });
		expect(isKnownNeonModel("databricks-kimi-k3-1-pro")).toBe(true);
	});

	it("estimates Kimi K3.1 Pro usage with published token rates", () => {
		const model = NEON_MODELS.find((entry) => entry.id === "kimi-k3-1-pro")!;
		const usage: Usage = { input: 1_000_000, output: 1_000_000, cacheRead: 1_000_000, cacheWrite: 0, totalTokens: 3_000_000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
		expect(calculateCost(model, usage)).toEqual({ input: 2, output: 10, cacheRead: 0.2, cacheWrite: 0, total: 12.2 });
	});

	it("estimates Gemini 4 Carbon usage with published token rates", () => {
		const model = NEON_MODELS.find((entry) => entry.id === "gemini-4-carbon")!;
		const usage: Usage = { input: 1_000_000, output: 1_000_000, cacheRead: 1_000_000, cacheWrite: 0, totalTokens: 3_000_000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
		expect(calculateCost(model, usage)).toEqual({ input: 4, output: 20, cacheRead: 0.2, cacheWrite: 0, total: 24.2 });
	});

	it("registers Gemini 4 Argon with its published limits, prices, and sampling support", () => {
		expect(NEON_MODELS.find((model) => model.id === "gemini-4-argon")).toMatchObject({
			name: "Gemini 4 Argon", reasoning: true, input: ["text", "image"],
			contextWindow: 1_048_576, maxTokens: 65_536,
			cost: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 0 },
		});
		expect(MODEL_CAPABILITIES["gemini-4-argon"]).toEqual({ temperature: false, toolCall: true });
	});

	it.each([
		{ id: "gemini-4-neon", name: "Gemini 4 Neon", input: ["text", "image"],
			cost: { input: 3, output: 15, cacheRead: 0.15, cacheWrite: 0 } },
		{ id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", input: ["text"],
			cost: { input: 1.5, output: 7.5, cacheRead: 0.075, cacheWrite: 0 } },
	])("registers $id with published limits, prices, and capabilities", (expected) => {
		expect(NEON_MODELS.find((model) => model.id === expected.id)).toMatchObject({
			...expected, reasoning: true, contextWindow: 1_048_576, maxTokens: 65_536,
		});
		expect(MODEL_CAPABILITIES[expected.id]).toEqual({ temperature: false, toolCall: true });
		expect(isKnownNeonModel(`DATABRICKS-${expected.id.toUpperCase()}`)).toBe(true);
	});

	it.each([
		{ id: "claude-opus-5-6", name: "Claude Opus 5.6", input: ["text", "image"], contextWindow: 1_000_000, maxTokens: 128_000,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, caps: { temperature: false, toolCall: true } },
		{ id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6", input: ["text", "image"], contextWindow: 1_000_000, maxTokens: 128_000,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, caps: { temperature: false, toolCall: true } },
		{ id: "deepseek-v4-1-flash-1017", name: "DeepSeek V4.1 Flash (1017)", input: ["text", "image"], contextWindow: 1_048_576, maxTokens: 384_000,
			cost: { input: 0.3, output: 1.2, cacheRead: 0.01, cacheWrite: 0 }, caps: { temperature: true, toolCall: true } },
		{ id: "deepseek-v4-1-flash-1017-fast", name: "DeepSeek V4.1 Flash 1017 Fast", input: ["text", "image"], contextWindow: 1_048_576, maxTokens: 384_000,
			cost: { input: 0.6, output: 2.4, cacheRead: 0.014, cacheWrite: 0 }, caps: { temperature: true, toolCall: true } },
		{ id: "deepseek-v4-1-flash-1214-fast", name: "DeepSeek V4.1 Flash 1214 Fast", input: ["text", "image"], contextWindow: 1_048_576, maxTokens: 393_216,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, caps: { temperature: true, toolCall: true } },
		{ id: "gemini-helium", name: "Gemini Helium", input: ["text", "image"], contextWindow: 1_000_000, maxTokens: 8192,
			cost: { input: 1.5, output: 7.5, cacheRead: 0.075, cacheWrite: 0 }, caps: { temperature: false, toolCall: true } },
		{ id: "glm-5-4", name: "GLM 5.4", input: ["text", "image"], contextWindow: 1_048_576, maxTokens: 262_144,
			cost: { input: 1.4, output: 4.4, cacheRead: 0.26, cacheWrite: 0 }, caps: { temperature: true, toolCall: true } },
		{ id: "gpt-6-2-astra", name: "GPT-6.2 Astra", input: ["text", "image"], contextWindow: 1_050_000, maxTokens: 128_000,
			cost: { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10, tiers: [{ inputTokensAbove: 272000, input: 16, output: 60, cacheRead: 0.8, cacheWrite: 20 }] },
			caps: { temperature: false, toolCall: false } },
		{ id: "gpt-6-2-sol", name: "GPT-6.2 Sol", input: ["text", "image"], contextWindow: 1_050_000, maxTokens: 128_000,
			cost: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5, tiers: [{ inputTokensAbove: 272000, input: 4, output: 15, cacheRead: 0.2, cacheWrite: 5 }] },
			caps: { temperature: false, toolCall: false } },
		{ id: "gpt-6-3-astra", name: "GPT-6.3 Astra", input: ["text", "image"], contextWindow: 1_050_000, maxTokens: 128_000,
			cost: { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10, tiers: [{ inputTokensAbove: 272000, input: 16, output: 60, cacheRead: 0.8, cacheWrite: 20 }] },
			caps: { temperature: false, toolCall: false } },
		{ id: "kimi-k3-1-pro-fast", name: "Kimi K3.1 Pro Fast", input: ["text", "image"], contextWindow: 1_048_576, maxTokens: 65_536,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, caps: { temperature: true, toolCall: true } },
	])("registers new chat model $id with upstream limits, prices, and capabilities", ({ caps, ...expected }) => {
		expect(NEON_MODELS.find((model) => model.id === expected.id)).toMatchObject({ ...expected, reasoning: true });
		expect(MODEL_CAPABILITIES[expected.id]).toEqual(caps);
		expect(isKnownNeonModel(`databricks-${expected.id}`)).toBe(true);
	});

	it("does not expose Gemini image generators as chat models", () => {
		for (const id of ["gemini-3-pro-image", "gemini-3-1-flash-image", "gemini-nano-banana-2-1"]) {
			expect(isKnownNeonModel(id)).toBe(false);
		}
	});

	it("does not expose decision models through the chat lookup", () => {
		for (const id of ["typesafeai-jev-1-14-0", "typesafeai-jev-1-16-0", "openjev-qwen35-4b"]) {
			expect(isKnownNeonModel(id)).toBe(false);
			expect(isKnownNeonModel(`databricks-${id}`)).toBe(false);
		}
		expect(DECISION_MODELS).toEqual([
			{ id: "openjev-qwen35-4b", name: "OpenJev (Qwen 3.5 4B)", inputCost: 0.042 },
			{ id: "typesafeai-jev-1-14-0", name: "Jev 1.14", inputCost: 0.042 },
			{ id: "typesafeai-jev-1-16-0", name: "Jev 1.16", inputCost: 0.042 },
		]);
	});

	it("has at least the foundation models shipped at launch", () => {
		expect(NEON_MODELS.length).toBeGreaterThanOrEqual(20);
	});

	it("uses the openai-completions API for every model", () => {
		for (const model of NEON_MODELS) {
			expect(model.api).toBe("openai-completions");
			expect(model.provider).toBe("neon");
		}
	});

	it("exposes positive context windows and max tokens", () => {
		for (const model of NEON_MODELS) {
			expect(model.contextWindow).toBeGreaterThan(0);
			expect(model.maxTokens).toBeGreaterThan(0);
		}
	});

	it("uses non-negative cost values", () => {
		for (const model of NEON_MODELS) {
			expect(model.cost.input).toBeGreaterThanOrEqual(0);
			expect(model.cost.output).toBeGreaterThanOrEqual(0);
			expect(model.cost.cacheRead).toBeGreaterThanOrEqual(0);
			expect(model.cost.cacheWrite).toBeGreaterThanOrEqual(0);
		}
	});

	it("contains the well-known launch models", () => {
		const ids = new Set(NEON_MODELS.map((m) => m.id));
		for (const id of ["gpt-5-4", "gpt-5-4-mini", "gemini-3-7-flash", "gpt-oss-120b", "llama-4-maverick", "kimi-k3"]) {
			expect(ids.has(id), `expected ${id} to be present`).toBe(true);
		}
	});

	it("has unique model ids", () => {
		const ids = NEON_MODELS.map((m) => m.id);
		expect(new Set(ids).size).toBe(ids.length);
	});
});

describe("isKnownNeonModel", () => {
	it("returns true for known ids", () => {
		expect(isKnownNeonModel("gpt-5-4")).toBe(true);
		expect(isKnownNeonModel("databricks-gpt-5-4")).toBe(true);
	});

	it("returns false for unknown ids", () => {
		expect(isKnownNeonModel("claude-3-5-sonnet")).toBe(false);
		expect(isKnownNeonModel("")).toBe(false);
	});
});

describe("MODEL_CAPABILITIES", () => {
	it("covers every catalog model", () => {
		for (const model of NEON_MODELS) {
			const caps = MODEL_CAPABILITIES[canonicalModelId(model.id)];
			expect(caps, model.id).toBeDefined();
			expect(typeof caps?.temperature, model.id).toBe("boolean");
			expect(typeof caps?.toolCall, model.id).toBe("boolean");
		}
	});

	it("contains no embedding families", () => {
		for (const model of NEON_MODELS) {
			expect(model.id).not.toMatch(/embedding/i);
		}
	});

	it("marks the temperature-less models the upstream contract names", () => {
		for (const id of [
			"gpt-5-5",
			"gpt-5-6-luna",
			"gpt-5-6-sol",
			"gpt-5-6-terra",
			"gpt-6-astra",
			"gemini-3-7-flash",
			"claude-fable-5",
			"claude-fable-5-1",
			"claude-opus-4-7",
			"claude-opus-4-8",
			"claude-opus-5",
			"claude-opus-5-5",
			"claude-sonnet-5",
		]) {
			expect(MODEL_CAPABILITIES[id]?.temperature, id).toBe(false);
		}
	});
});

describe("shared GPT-6 Responses models", () => {
	it.each([
		{ id: "gpt-6-1-terra", off: "none", max: "xhigh" },
		{ id: "gpt-6-luna", off: "low", max: "max" },
		{ id: "gpt-6-sol", off: "low", max: "max" },
		{ id: "gpt-6-2-astra", off: "low", max: "xhigh" },
		{ id: "gpt-6-2-sol", off: "low", max: "max" },
		{ id: "gpt-6-3-astra", off: "low", max: "max" },
	])("registers $id on both endpoints with supported Responses effort", ({ id, off, max }) => {
		const chat = NEON_MODELS.find((model) => model.id === id)!;
		const responses = RESPONSES_MODELS.find((model) => model.id === id);
		expect(responses).toMatchObject({
			provider: "neon-responses", api: "openai-responses", thinkingLevelMap: { off, max },
			input: chat.input, cost: chat.cost, contextWindow: chat.contextWindow, maxTokens: chat.maxTokens,
		});
	});
});

describe("ANTHROPIC_MODELS", () => {
	it("covers documented Anthropic Messages models and live-verified Fable 5.2 and Claude 5.6", () => {
		const expected = [
			"claude-fable-5",
			"claude-fable-5-1",
			"claude-fable-5-2",
			"claude-haiku-4-5",
			"claude-haiku-5-5",
			"claude-opus-4-1",
			"claude-opus-4-5",
			"claude-opus-4-6",
			"claude-opus-4-7",
			"claude-opus-4-8",
			"claude-opus-5",
			"claude-opus-5-5",
			"claude-opus-5-6",
			"claude-sonnet-4-5",
			"claude-sonnet-4-6",
			"claude-sonnet-5",
			"claude-sonnet-5-5",
			"claude-sonnet-5-6",
		];
		expect(ANTHROPIC_MODELS.map((m) => m.id).sort()).toEqual([...expected].sort());
	});

	it("uses the anthropic-messages api and neon-anthropic provider", () => {
		for (const model of ANTHROPIC_MODELS) {
			expect(model.api).toBe("anthropic-messages");
			expect(model.provider).toBe("neon-anthropic");
		}
	});

	it("only includes ids that exist in the chat catalog", () => {
		const chatIds = new Set(NEON_MODELS.map((m) => m.id));
		for (const model of ANTHROPIC_MODELS) {
			expect(chatIds.has(model.id), model.id).toBe(true);
		}
	});

	it("preserves pricing, context, and modalities from the chat catalog", () => {
		const byId = new Map(NEON_MODELS.map((m) => [m.id, m]));
		for (const model of ANTHROPIC_MODELS) {
			const source = byId.get(model.id);
			expect(source, model.id).toBeDefined();
			expect(model.contextWindow).toBe(source?.contextWindow);
			expect(model.maxTokens).toBe(source?.maxTokens);
			expect(model.cost).toEqual(source?.cost);
			expect(model.input).toEqual(source?.input);
			expect(model.reasoning).toBe(source?.reasoning);
		}
	});
});

