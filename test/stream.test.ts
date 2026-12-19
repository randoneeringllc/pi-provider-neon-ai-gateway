import { describe, expect, it } from "vitest";
import {
	enrichRateLimitMessage,
	enrichToolLimitMessage,
	extractArrayContent,
	isArrayContentModel,
	TOOL_EFFORT_NONE_MODELS,
	transformNeonPayload,
} from "../src/stream.js";
import { canonicalModelId, MODEL_CAPABILITIES, NEON_MODELS } from "../src/models.js";

function withBase(payload: Record<string, unknown>): Record<string, unknown> {
	return { model: "test", messages: [], ...payload };
}

describe("transformNeonPayload", () => {
	it.each([
		"gemini-4-argon", "DATABRICKS-GEMINI-4-ARGON",
		"gemini-4-carbon", "DATABRICKS-GEMINI-4-CARBON",
		"gemini-4-neon", "DATABRICKS-GEMINI-4-NEON",
		"gemini-4-hydrogen", "DATABRICKS-GEMINI-4-HYDROGEN",
	])("preserves Gemini 4 tool signatures and strips unsupported sampling for %s", (id) => {
		const result = transformNeonPayload(withBase({
			frequency_penalty: 1, presence_penalty: 1, temperature: 1, top_p: 1,
			reasoning_effort: "high", stream: true, stream_options: { include_usage: true },
			messages: [{ role: "developer", content: "Use tools" }, { role: "assistant", tool_calls: [{ id: "tool-1", type: "function", function: { name: "echo", arguments: "{}" } }],
				reasoning_details: [{ type: "reasoning.encrypted", format: "neon-gemini", id: "tool-1", data: "opaque-signature" }] }],
		}), id) as Record<string, unknown>;
		expect(result.frequency_penalty).toBeUndefined();
		expect(result.presence_penalty).toBeUndefined();
		expect(result.temperature).toBeUndefined();
		expect(result.top_p).toBeUndefined();
		expect(result).not.toHaveProperty("reasoning_effort");
		expect(result.stream).toBe(true);
		expect(result.stream_options).toEqual({ include_usage: true });
		expect(result.messages).toEqual([{ role: "system", content: "Use tools" }, { role: "assistant", tool_calls: [{ id: "tool-1", type: "function", function: { name: "echo", arguments: "{}" }, thoughtSignature: "opaque-signature" }] }]);
	});

	it("returns non-record values unchanged", () => {
		expect(transformNeonPayload("hello", "gpt-5")).toBe("hello");
		expect(transformNeonPayload(null, "gpt-5")).toBe(null);
		expect(transformNeonPayload(undefined, "gpt-5")).toBe(undefined);
	});

	it("strips $schema from tool definitions", () => {
		const result = transformNeonPayload(
			withBase({
				tools: [
					{
						type: "function",
						function: {
							name: "foo",
							parameters: { $schema: "http://json-schema.org/draft-07/schema#", type: "object" },
						},
					},
				],
			}),
			"gpt-5",
		) as Record<string, unknown>;
		const tools = result.tools as Array<Record<string, unknown>>;
		const toolEntry = tools[0];
		if (!toolEntry) throw new Error("expected one tool entry");
		const params = (toolEntry.function as Record<string, unknown>).parameters as Record<string, unknown>;
		expect(params.$schema).toBeUndefined();
		expect(params.type).toBe("object");
	});

	it("strips $schema from response_format", () => {
		const result = transformNeonPayload(
			withBase({
				response_format: {
					type: "json_schema",
					json_schema: { $schema: "http://x", name: "x", schema: { type: "object" } },
				},
			}),
			"gpt-5",
		) as Record<string, unknown>;
		const responseFormat = result.response_format as Record<string, unknown>;
		const jsonSchema = responseFormat.json_schema as Record<string, unknown>;
		expect(jsonSchema.$schema).toBeUndefined();
		expect(jsonSchema.name).toBe("x");
	});

	it("removes unsupported OpenAI fields", () => {
		const result = transformNeonPayload(
			withBase({ store: true, prompt_cache_key: "x", prompt_cache_retention: "long" }),
			"gpt-5",
		) as Record<string, unknown>;
		expect(result.store).toBeUndefined();
		expect(result.prompt_cache_key).toBeUndefined();
		expect(result.prompt_cache_retention).toBeUndefined();
	});

	it("strips databricks- prefix when matching model id patterns", () => {
		expect(transformNeonPayload(withBase({}), "databricks-gpt-oss-120b")).toBeDefined();
		expect(transformNeonPayload(withBase({}), "DATABRICKS-GPT-OSS-120B")).toBeDefined();
	});

	describe("Claude family", () => {
		it("removes sampling fields for Claude 4.7+", () => {
			const result = transformNeonPayload(
				withBase({
					frequency_penalty: 0.5,
					presence_penalty: 0.5,
					seed: 42,
					reasoning_effort: "high",
					temperature: 0.7,
					top_p: 0.9,
				}),
				"claude-sonnet-4-7",
			) as Record<string, unknown>;
			expect(result.frequency_penalty).toBeUndefined();
			expect(result.presence_penalty).toBeUndefined();
			expect(result.seed).toBeUndefined();
			expect(result.reasoning_effort).toBeUndefined();
			expect(result.temperature).toBeUndefined();
			expect(result.top_p).toBeUndefined();
		});

		it("keeps sampling fields for Claude 4.0-4.6", () => {
			const result = transformNeonPayload(
				withBase({ temperature: 0.7, top_p: 0.9 }),
				"claude-sonnet-4-6",
			) as Record<string, unknown>;
			expect(result.temperature).toBe(0.7);
			expect(result.top_p).toBeUndefined();
		});

		it("removes sampling fields for Claude 3.x (regex doesn't match the legacy id shape)", () => {
			const result = transformNeonPayload(
				withBase({ temperature: 0.7, top_p: 0.9 }),
				"claude-3-5-sonnet",
			) as Record<string, unknown>;
			expect(result.temperature).toBeUndefined();
			expect(result.top_p).toBeUndefined();
		});
	});

	describe("Luna family", () => {
		it.each(["gpt-6-luna", "DATABRICKS-GPT-6-LUNA"])("uses the gateway-required tool effort for %s", (id) => {
			for (const effort of [undefined, "low", "high"]) {
				const result = transformNeonPayload(withBase({
					reasoning_effort: effort,
					tools: [{ type: "function", function: { name: "smoke_echo", parameters: {} } }],
				}), id) as Record<string, unknown>;
				expect(result.reasoning_effort).toBe("none");
			}
		});

		it("preserves GPT-6 reasoning without Luna tools", () => {
			expect((transformNeonPayload(withBase({ reasoning_effort: "high" }), "gpt-6-luna") as Record<string, unknown>).reasoning_effort).toBe("high");
			expect((transformNeonPayload(withBase({ reasoning_effort: "low", tools: [] }), "gpt-6-1-sol") as Record<string, unknown>).reasoning_effort).toBe("low");
		});

		it("forces reasoning_effort none for gpt-5-6-luna when tools are present", () => {
			const result = transformNeonPayload(
				withBase({
					reasoning_effort: "high",
					tools: [{ type: "function", function: { name: "ls", parameters: {} } }],
				}),
				"gpt-5-6-luna",
			) as Record<string, unknown>;
			expect(result.reasoning_effort).toBe("none");
			expect(result.tools).toBeDefined();
		});

		it("forces reasoning_effort none for gpt-5-6-luna with tools even when omitted", () => {
			const result = transformNeonPayload(
				withBase({
					tools: [{ type: "function", function: { name: "ls", parameters: {} } }],
				}),
				"gpt-5-6-luna",
			) as Record<string, unknown>;
			expect(result.reasoning_effort).toBe("none");
		});

		it("keeps reasoning_effort for gpt-5-6-luna without tools", () => {
			const result = transformNeonPayload(
				withBase({ reasoning_effort: "high" }),
				"gpt-5-6-luna",
			) as Record<string, unknown>;
			expect(result.reasoning_effort).toBe("high");
		});
	});

	describe("tool effort none family", () => {
		it("contains exactly the live-verified chat ids", () => {
			expect([...TOOL_EFFORT_NONE_MODELS].sort()).toEqual([
				"gpt-5-4",
				"gpt-5-4-mini",
				"gpt-5-4-nano",
				"gpt-5-5",
				"gpt-5-6-luna",
				"gpt-5-6-sol",
				"gpt-5-6-terra",
				"gpt-6-1-terra",
				"gpt-6-luna",
				"gpt-6-sol",
			].sort());
		});

		it("only contains chat catalog models", () => {
			for (const id of TOOL_EFFORT_NONE_MODELS) {
				expect(NEON_MODELS.some((model) => canonicalModelId(model.id) === id), id).toBe(true);
			}
		});

		it("forces reasoning_effort none with tools for every set member", () => {
			for (const id of TOOL_EFFORT_NONE_MODELS) {
				for (const effort of [undefined, "low", "high"]) {
					const result = transformNeonPayload(withBase({
						reasoning_effort: effort,
						tools: [{ type: "function", function: { name: "smoke_echo", parameters: {} } }],
					}), id) as Record<string, unknown>;
					expect(result.reasoning_effort, `${id} (effort ${effort ?? "omitted"})`).toBe("none");
				}
			}
		});

		it("keeps no-tool reasoning unchanged for every set member", () => {
			for (const id of TOOL_EFFORT_NONE_MODELS) {
				const result = transformNeonPayload(
					withBase({ reasoning_effort: "high" }),
					id,
				) as Record<string, unknown>;
				expect(result.reasoning_effort, id).toBe("high");
			}
		});

		it("leaves models outside the set untouched when tools are present", () => {
			for (const model of NEON_MODELS) {
				const id = canonicalModelId(model.id);
				// Claude and Gemini 4 reject reasoning_effort regardless of tools.
				if (TOOL_EFFORT_NONE_MODELS.has(id) || id.includes("claude") || id.startsWith("gemini-4-")) continue;
				const result = transformNeonPayload(withBase({
					reasoning_effort: "low",
					tools: [{ type: "function", function: { name: "ls", parameters: {} } }],
				}), id) as Record<string, unknown>;
				expect(result.reasoning_effort, id).toBe("low");
			}
		});
	});

	describe("upstream metadata layer", () => {
		it("strips temperature and top_p when upstream marks temperature unsupported", () => {
			for (const id of ["gpt-5-5", "gpt-5-6-luna", "gpt-6-astra"]) {
				const result = transformNeonPayload(
					withBase({ temperature: 0.7, top_p: 0.9 }),
					id,
				) as Record<string, unknown>;
				expect(result.temperature, id).toBeUndefined();
				expect(result.top_p, id).toBeUndefined();
			}
		});

		it("keeps temperature when upstream allows it", () => {
			const result = transformNeonPayload(
				withBase({ temperature: 0.7 }),
				"gemini-3-1-flash-lite",
			) as Record<string, unknown>;
			expect(result.temperature).toBe(0.7);
		});

		it("covers every catalog id with capability metadata", () => {
			for (const model of NEON_MODELS) {
				expect(MODEL_CAPABILITIES[canonicalModelId(model.id)], model.id).toBeDefined();
			}
		});
	});

	describe("Gemini family", () => {
		it.each(["none", "low", "high"])("omits Gemini 4 effort %s because the chat gateway rejects the field", (effort) => {
			const input = withBase({ reasoning_effort: effort, tools: [{ type: "function", function: { name: "echo", parameters: {} } }] });
			expect(transformNeonPayload(input, "gemini-4-argon")).not.toHaveProperty("reasoning_effort");
			expect(transformNeonPayload(input, "gemini-3-8-flash")).toHaveProperty("reasoning_effort", effort);
			expect(input.reasoning_effort).toBe(effort);
		});

		it("omits the streaming usage option rejected by Gemini without disabling streaming", () => {
			const original = withBase({ stream: true, stream_options: { include_usage: true } });
			for (const id of ["gemini-3-1-pro", "gemini-3-8-flash", "DATABRICKS-GEMINI-3-8-FLASH"]) {
				const result = transformNeonPayload(original, id) as Record<string, unknown>;
				expect(result.stream_options, id).toBeUndefined();
				expect(result.stream, id).toBe(true);
			}
			expect(original.stream_options).toEqual({ include_usage: true });
			expect((transformNeonPayload(original, "gpt-6-sol") as Record<string, unknown>).stream_options).toEqual({ include_usage: true });
		});

		it("restores each Gemini message's own signature without mutating history or other metadata", () => {
			const messages = ["first-signature", "second-signature"].map((signature) => ({
				role: "assistant",
				tool_calls: [{ id: "repeated-id", type: "function", function: { name: "echo", arguments: "{}" } }],
				reasoning_details: [
					{ type: "reasoning.encrypted", id: "repeated-id", format: "neon-gemini", data: signature },
					{ type: "reasoning.text", text: "unrelated metadata" },
				],
			}));
			const original = withBase({ messages });
			const snapshot = JSON.stringify(original);
			const result = transformNeonPayload(original, "gemini-3-8-flash") as Record<string, unknown>;
			const replayed = result.messages as Record<string, unknown>[];
			expect((replayed[0]?.tool_calls as Record<string, unknown>[])[0]?.thoughtSignature).toBe("first-signature");
			expect((replayed[1]?.tool_calls as Record<string, unknown>[])[0]?.thoughtSignature).toBe("second-signature");
			expect(replayed[0]?.reasoning_details).toEqual([{ type: "reasoning.text", text: "unrelated metadata" }]);
			expect(JSON.stringify(original)).toBe(snapshot);
			expect(transformNeonPayload(original, "gpt-6-sol")).toEqual(original);
		});

		it("removes all sampling params for gemini-3-6-flash", () => {
			const result = transformNeonPayload(
				withBase({
					frequency_penalty: 0.5,
					presence_penalty: 0.5,
					temperature: 0.7,
					top_p: 0.9,
				}),
				"gemini-3-6-flash",
			) as Record<string, unknown>;
			expect(result.frequency_penalty).toBeUndefined();
			expect(result.presence_penalty).toBeUndefined();
			expect(result.temperature).toBeUndefined();
			expect(result.top_p).toBeUndefined();
		});

		it("removes only penalty params for gemini-3-5-flash-lite", () => {
			const result = transformNeonPayload(
				withBase({
					frequency_penalty: 0.5,
					presence_penalty: 0.5,
					temperature: 0.7,
					top_p: 0.9,
				}),
				"gemini-3-5-flash-lite",
			) as Record<string, unknown>;
			expect(result.frequency_penalty).toBeUndefined();
			expect(result.presence_penalty).toBeUndefined();
			expect(result.temperature).toBe(0.7);
			expect(result.top_p).toBe(0.9);
		});

		it("removes penalties for the gemini-3-7 and gemini-3-8 flash variants", () => {
			for (const id of ["gemini-3-7-flash", "gemini-3-8-flash"]) {
				const result = transformNeonPayload(
					withBase({ frequency_penalty: 0.5, presence_penalty: 0.5 }),
					id,
				) as Record<string, unknown>;
				expect(result.frequency_penalty, id).toBeUndefined();
				expect(result.presence_penalty, id).toBeUndefined();
			}
		});

		it("covers every gemini-3 chat model in the catalog", () => {
			for (const model of NEON_MODELS) {
				if (!/^gemini-3-/u.test(model.id)) continue;
				const result = transformNeonPayload(
					withBase({ frequency_penalty: 0.5, presence_penalty: 0.5 }),
					model.id,
				) as Record<string, unknown>;
				expect(result.frequency_penalty, model.id).toBeUndefined();
				expect(result.presence_penalty, model.id).toBeUndefined();
			}
		});
	});

	describe("GPT-OSS family", () => {
		it("renames max_completion_tokens to max_tokens for the gpt-oss upstream", () => {
			const result = transformNeonPayload(
				withBase({ max_completion_tokens: 512 }),
				"gpt-oss-120b",
			) as Record<string, unknown>;
			expect(result.max_completion_tokens).toBeUndefined();
			expect(result.max_tokens).toBe(512);
		});

		it("leaves max_tokens alone when max_completion_tokens is absent", () => {
			const result = transformNeonPayload(
				withBase({ max_tokens: 256 }),
				"gpt-oss-20b",
			) as Record<string, unknown>;
			expect(result.max_tokens).toBe(256);
			expect(transformNeonPayload(withBase({}), "gpt-oss-20b")).not.toHaveProperty("max_tokens");
		});

		it("does not mutate the input payload when renaming", () => {
			const original = withBase({ max_completion_tokens: 512 });
			const snapshot = JSON.stringify(original);
			transformNeonPayload(original, "gpt-oss-120b");
			expect(JSON.stringify(original)).toBe(snapshot);
		});

		it("keeps max_completion_tokens for gpt-5-4-mini", () => {
			const result = transformNeonPayload(
				withBase({ max_completion_tokens: 512 }),
				"gpt-5-4-mini",
			) as Record<string, unknown>;
			expect(result.max_completion_tokens).toBe(512);
			expect(result.max_tokens).toBeUndefined();
		});

		it("removes sampling, seed, and stop", () => {
			const result = transformNeonPayload(
				withBase({
					frequency_penalty: 0.5,
					presence_penalty: 0.5,
					seed: 42,
					stop: ["foo"],
				}),
				"gpt-oss-120b",
			) as Record<string, unknown>;
			expect(result.frequency_penalty).toBeUndefined();
			expect(result.presence_penalty).toBeUndefined();
			expect(result.seed).toBeUndefined();
			expect(result.stop).toBeUndefined();
		});
	});

	describe("Llama family", () => {
		it("removes penalties and seed", () => {
			const result = transformNeonPayload(
				withBase({ frequency_penalty: 0.5, presence_penalty: 0.5, seed: 42 }),
				"llama-4-maverick",
			) as Record<string, unknown>;
			expect(result.frequency_penalty).toBeUndefined();
			expect(result.presence_penalty).toBeUndefined();
			expect(result.seed).toBeUndefined();
		});
	});

	describe("Qwen and Gemma family", () => {
		it("removes penalties and seed for qwen", () => {
			const result = transformNeonPayload(
				withBase({ frequency_penalty: 0.5, presence_penalty: 0.5, seed: 42 }),
				"qwen3-next-80b-a3b-instruct",
			) as Record<string, unknown>;
			expect(result.frequency_penalty).toBeUndefined();
			expect(result.presence_penalty).toBeUndefined();
			expect(result.seed).toBeUndefined();
		});

		it("removes penalties and seed for gemma", () => {
			const result = transformNeonPayload(
				withBase({ frequency_penalty: 0.5, presence_penalty: 0.5, seed: 42 }),
				"gemma-3-12b",
			) as Record<string, unknown>;
			expect(result.frequency_penalty).toBeUndefined();
			expect(result.presence_penalty).toBeUndefined();
			expect(result.seed).toBeUndefined();
		});
	});

	describe("GLM, Inkling, Kimi family", () => {
		it("removes penalties for glm", () => {
			const result = transformNeonPayload(
				withBase({ frequency_penalty: 0.5, presence_penalty: 0.5 }),
				"glm-5-2",
			) as Record<string, unknown>;
			expect(result.frequency_penalty).toBeUndefined();
			expect(result.presence_penalty).toBeUndefined();
		});

		it("removes penalties for inkling", () => {
			const result = transformNeonPayload(
				withBase({ frequency_penalty: 0.5, presence_penalty: 0.5 }),
				"inkling",
			) as Record<string, unknown>;
			expect(result.frequency_penalty).toBeUndefined();
			expect(result.presence_penalty).toBeUndefined();
		});

		it("removes penalties for kimi", () => {
			const result = transformNeonPayload(
				withBase({ frequency_penalty: 0.5, presence_penalty: 0.5 }),
				"kimi-k3",
			) as Record<string, unknown>;
			expect(result.frequency_penalty).toBeUndefined();
			expect(result.presence_penalty).toBeUndefined();
		});
	});

	describe("max_completion_tokens rename", () => {
		const maxBody = (model: string) =>
			transformNeonPayload(withBase({ max_completion_tokens: 512 }), model) as Record<string, unknown>;

		it.each([
			"llama-4-maverick",
			"meta-llama-3-1-8b-instruct",
			"meta-llama-3-3-70b-instruct",
			"gemma-3-12b",
			"qwen3-next-80b-a3b-instruct",
			"qwen35-122b-a10b",
		])("renames max_completion_tokens to max_tokens for %s (upstream rejects the field)", (id) => {
			const result = maxBody(id);
			expect(result.max_tokens).toBe(512);
			expect(result.max_completion_tokens).toBeUndefined();
		});

		it.each(["gpt-6-luna", "claude-sonnet-4-7", "gemini-3-6-flash"])(
			"keeps max_completion_tokens for %s (upstream accepts it)",
			(id) => {
				const result = maxBody(id);
				expect(result.max_completion_tokens).toBe(512);
				expect(result.max_tokens).toBeUndefined();
			},
		);
	});

	describe("developer role mapping", () => {
		const devMessages = () => [
			{ role: "developer", content: "You are a coding assistant." },
			{ role: "user", content: "hello" },
		];

		it.each([
			"gemini-3-6-flash",
			"gemini-4-argon",
			"DATABRICKS-GEMINI-4-ARGON",
			"gemma-3-12b",
			"qwen35-122b-a10b",
		])("maps developer to system for %s (upstream rejects developer)", (id) => {
			const result = transformNeonPayload(withBase({ messages: devMessages() }), id) as {
				messages: { role: string }[];
			};
			expect(result.messages[0]?.role).toBe("system");
			expect(result.messages[1]?.role).toBe("user");
		});

		it.each(["gpt-6-luna", "claude-sonnet-4-7", "qwen3-next-80b-a3b-instruct"])(
			"keeps the developer role for %s (upstream accepts it)",
			(id) => {
				const result = transformNeonPayload(withBase({ messages: devMessages() }), id) as {
					messages: { role: string }[];
				};
				expect(result.messages[0]?.role).toBe("developer");
			},
		);

		it("leaves user and assistant roles untouched for mapping models", () => {
			const messages = [
				{ role: "user", content: "hi" },
				{ role: "assistant", content: "hello" },
			];
			const result = transformNeonPayload(withBase({ messages }), "gemini-3-6-flash") as {
				messages: { role: string }[];
			};
			expect(result.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
		});

		it("does not mutate the input messages", () => {
			const original = devMessages();
			const snapshot = JSON.stringify(original);
			transformNeonPayload(withBase({ messages: original }), "gemini-3-6-flash");
			expect(JSON.stringify(original)).toBe(snapshot);
		});
	});

	it("does not mutate the input payload", () => {
		const original = withBase({ temperature: 0.7, frequency_penalty: 0.5 });
		const snapshot = JSON.stringify(original);
		transformNeonPayload(original, "claude-sonnet-4-7");
		expect(JSON.stringify(original)).toBe(snapshot);
	});
});

describe("enrichRateLimitMessage", () => {
	const body = (code = "REQUEST_LIMIT_EXCEEDED") => ({
		error: {
			message: "ai gateway daily token limit exceeded",
			type: code,
			code,
		},
	});

	it("appends a positive Retry-After delay for account quota errors", () => {
		const result = enrichRateLimitMessage(body(), "47") as { error: { message: string } };
		expect(result.error.message).toBe("ai gateway daily token limit exceeded; retry after 47s");
	});

	it("leaves account quota errors unchanged without Retry-After", () => {
		const original = body();
		const result = enrichRateLimitMessage(original, null);
		expect(result).toBe(original);
	});

	it("leaves account quota errors unchanged for malformed Retry-After", () => {
		const original = body();
		expect(enrichRateLimitMessage(original, "not-a-number")).toBe(original);
		expect(enrichRateLimitMessage(original, "0")).toBe(original);
	});

	it("leaves unrelated 429 errors unchanged", () => {
		const original = body("UPSTREAM_RATE_LIMIT");
		expect(enrichRateLimitMessage(original, "47")).toBe(original);
	});

	it("leaves non-error and non-quota bodies unchanged", () => {
		const original = { message: "server error" };
		expect(enrichRateLimitMessage(original, "47")).toBe(original);
		expect(enrichRateLimitMessage({ error: "server error" }, "47")).toEqual({ error: "server error" });
	});
});

describe("enrichToolLimitMessage", () => {
	const toolLimitBody = (length: number) => ({
		error: {
			message: `ai gateway upstream model rejected the request: Invalid 'tools': array too long. Expected an array with maximum length 128, but got an array with length ${length} instead.`,
			type: "BAD_REQUEST",
			code: "BAD_REQUEST",
		},
	});

	it("appends the tool-limit remedy to the upstream 128-tool rejection", () => {
		const result = enrichToolLimitMessage(toolLimitBody(154)) as { error: { message: string } };
		expect(result.error.message).toContain("array too long. Expected an array with maximum length 128");
		expect(result.error.message).toContain("154");
		expect(result.error.message).toContain("128 tools");
		expect(result.error.message.toLowerCase()).toContain("disable mcp servers");
		expect(result.error.message.toLowerCase()).toContain("non-openai");
	});

	it("does not enrich twice when the remedy is already present", () => {
		const once = enrichToolLimitMessage(toolLimitBody(129)) as { error: { message: string } };
		const twice = enrichToolLimitMessage(once) as { error: { message: string } };
		expect(twice).toBe(once);
		expect(once.error.message).toMatch(/array too long[^;]*;/);
		expect(once.error.message.split("; ").length).toBe(2);
	});

	it("leaves unrelated BAD_REQUEST errors unchanged", () => {
		const original = {
			error: {
				message: "ai gateway upstream model rejected the request: Invalid 'temperature': field not allowed",
				type: "BAD_REQUEST",
				code: "BAD_REQUEST",
			},
		};
		expect(enrichToolLimitMessage(original)).toBe(original);
	});

	it("leaves non-error bodies and non-string messages unchanged", () => {
		const original = { message: "bad request" };
		expect(enrichToolLimitMessage(original)).toBe(original);
		expect(enrichToolLimitMessage({ error: "bad request" })).toEqual({ error: "bad request" });
		expect(enrichToolLimitMessage({ error: { message: 42 } })).toEqual({ error: { message: 42 } });
	});
});

describe("extractArrayContent", () => {
	it("returns undefined for non-array content", () => {
		expect(extractArrayContent("plain string")).toBeUndefined();
		expect(extractArrayContent({ type: "text", text: "nope" })).toBeUndefined();
		expect(extractArrayContent(null)).toBeUndefined();
		expect(extractArrayContent(undefined)).toBeUndefined();
	});

	it("flattens a text-only Anthropic-style block", () => {
		expect(
			extractArrayContent([{ type: "text", text: "hello" }]),
		).toEqual({ text: "hello", reasoning: "" });
	});

	it("flattens a reasoning-only block when max_tokens cuts off text", () => {
		expect(
			extractArrayContent([{ type: "reasoning", text: "let me think" }]),
		).toEqual({ text: "", reasoning: "let me think" });
	});

	it("flattens a mixed text and reasoning block in upstream order", () => {
		const blocks = [
			{ type: "reasoning", text: "step one" },
			{ type: "text", text: "answer " },
			{ type: "reasoning", text: "step two" },
			{ type: "text", text: "continues" },
		];
		expect(extractArrayContent(blocks)).toEqual({ text: "answer continues", reasoning: "step one\nstep two" });
	});

	it("skips blocks without a string text field", () => {
		expect(
			extractArrayContent([
				{ type: "text" },
				{ type: "text", text: 42 },
				{ type: "text", text: "kept" },
			]),
		).toEqual({ text: "kept", reasoning: "" });
	});

	it("skips unknown block types without dropping the rest", () => {
		expect(
			extractArrayContent([
				{ type: "tool_use", id: "x" },
				{ type: "text", text: "answer" },
			]),
		).toEqual({ text: "answer", reasoning: "" });
	});

	it("joins gpt-oss harmony summary and content arrays as reasoning", () => {
		const blocks = [
			{ type: "reasoning", text: "top", summary: [{ text: "sum1" }, { text: "sum2" }] },
			{ type: "reasoning", text: "more", content: [{ text: "deep" }] },
			{ type: "text", text: "final" },
		];
		expect(extractArrayContent(blocks)).toEqual({
			text: "final",
			reasoning: "top\nsum1\nsum2\nmore\ndeep",
		});
	});
});

describe("isArrayContentModel", () => {
	it("matches the gpt-oss family by prefix", () => {
		expect(isArrayContentModel("gpt-oss-120b")).toBe(true);
		expect(isArrayContentModel("gpt-oss-20b")).toBe(true);
	});

	it("matches claude-opus-5-5 explicitly", () => {
		expect(isArrayContentModel("claude-opus-5-5")).toBe(true);
	});

	it("leaves other Claude models on the string path", () => {
		expect(isArrayContentModel("claude-opus-5")).toBe(false);
		expect(isArrayContentModel("claude-opus-4-8")).toBe(false);
		expect(isArrayContentModel("claude-sonnet-4-6")).toBe(false);
		expect(isArrayContentModel("claude-fable-5-1")).toBe(false);
	});

	it("returns false for non-array-content models", () => {
		expect(isArrayContentModel("gpt-5")).toBe(false);
		expect(isArrayContentModel("gemini-3-6-flash")).toBe(false);
		expect(isArrayContentModel("llama-4-maverick")).toBe(false);
	});
});
