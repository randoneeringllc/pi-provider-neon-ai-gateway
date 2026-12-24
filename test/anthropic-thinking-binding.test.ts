import { describe, expect, it } from "vitest";
import type { AssistantMessage, AssistantMessageEvent, FetchFunction, Message, SimpleStreamOptions } from "@earendil-works/pi-ai/compat";
import { ANTHROPIC_MODELS } from "../src/models.js";
import { streamNeonAnthropic } from "../src/stream.js";

const MISMATCH = "messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation. Remove the block, or set `thinking.block_binding.prefix_mismatch_behavior` to \"drop_block\". The `system` prompt differs from the one this block was created with.";

function errorResponse(message: string): Response {
	return Response.json({ type: "error", error: { type: "invalid_request_error", message } }, { status: 400 });
}

function textResponse(): Response {
	const events: Record<string, unknown>[] = [
		{ type: "message_start", message: { id: "msg", type: "message", role: "assistant", model: "claude", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } },
		{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
		{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ok" } },
		{ type: "content_block_stop", index: 0 },
		{ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } },
		{ type: "message_stop" },
	];
	return new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
}

type Sent = Record<string, any>;

function gateway(responses: (() => Response)[]): { fetch: FetchFunction; sent: Sent[] } {
	const sent: Sent[] = [];
	return { sent, fetch: async (input, init) => { sent.push(await new Request(input, init).json()); return (responses.shift() ?? textResponse)(); } };
}

const assistant = (id: string, signature: string, content: AssistantMessage["content"] = [{ type: "text", text: `answer ${signature}` }]): AssistantMessage => ({
	role: "assistant", api: "anthropic-messages", provider: "neon-anthropic", model: id, stopReason: "stop", timestamp: 0,
	content: [{ type: "thinking", thinking: `reasoning ${signature}`, thinkingSignature: signature }, ...content],
	usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
});
const user = (text: string): Message => ({ role: "user", content: text, timestamp: 0 });
const history = (id: string): Message[] => [user("first"), assistant(id, "sig-old"), user("second")];

async function run(id: string, fetch: FetchFunction, messages: Message[], options: SimpleStreamOptions = {}) {
	const model = ANTHROPIC_MODELS.find((entry) => entry.id === id)!;
	const events: AssistantMessageEvent[] = [];
	const stream = streamNeonAnthropic(model, { messages }, {
		apiKey: "nt_live_test", env: { NEON_AI_GATEWAY_BASE_URL: "https://gateway.example" }, maxRetries: 0, fetch, ...options,
	});
	for await (const event of stream) events.push(event);
	const error = events.find((event) => event.type === "error");
	return { events, error: error?.type === "error" ? error.error.errorMessage : undefined };
}

const signatures = (request: Sent): string[] => request.messages.flatMap((message: Sent) =>
	Array.isArray(message.content) ? message.content.filter((block: Sent) => block.type === "thinking").map((block: Sent) => block.signature) : []);
const texts = (request: Sent): string[] => request.messages.flatMap((message: Sent) =>
	message.role === "assistant" ? message.content.filter((block: Sent) => block.type === "text").map((block: Sent) => block.text) : []);

describe("Anthropic thinking prefix mismatch recovery", () => {
	it("sends normal requests unchanged", async () => {
		const { fetch, sent } = gateway([]);
		expect((await run("claude-opus-5-6", fetch, history("claude-opus-5-6"), { sessionId: "normal" })).error).toBeUndefined();
		expect(sent).toHaveLength(1);
		expect(signatures(sent[0]!)).toEqual(["sig-old"]);
		expect(sent[0]!.thinking).not.toHaveProperty("block_binding");
	});

	it("resends once without the old thinking and keeps later thinking in the session", async () => {
		const id = "claude-opus-5-6";
		const { fetch, sent } = gateway([() => errorResponse(MISMATCH)]);
		const first = await run(id, fetch, history(id), { sessionId: "recover" });
		expect(first.error).toBeUndefined();
		expect(first.events.filter((event) => event.type === "start")).toHaveLength(1);
		expect(first.events.at(-1)?.type).toBe("done");
		expect(sent.map(signatures)).toEqual([["sig-old"], []]);
		expect(texts(sent[1]!)).toEqual(["answer sig-old"]);
		await run(id, fetch, [...history(id), assistant(id, "sig-new"), user("third")], { sessionId: "recover" });
		expect(sent.map(signatures)).toEqual([["sig-old"], [], ["sig-new"]]);
		expect(texts(sent[2]!)).toEqual(["answer sig-old", "answer sig-new"]);
		await run(id, fetch, history(id), { sessionId: "other" });
		expect(signatures(sent[3]!)).toEqual(["sig-old"]);
	});

	it("removes thinking again when a later mismatch involves newer blocks", async () => {
		const id = "claude-sonnet-5-6";
		const { fetch, sent } = gateway([() => errorResponse(MISMATCH), textResponse, () => errorResponse(MISMATCH)]);
		await run(id, fetch, history(id), { sessionId: "stale" });
		const longer = [...history(id), assistant(id, "sig-new"), user("third")];
		expect((await run(id, fetch, longer, { sessionId: "stale" })).error).toBeUndefined();
		expect(sent.map(signatures)).toEqual([["sig-old"], [], ["sig-new"], []]);
	});

	it("recovers per request when pi sends no session id", async () => {
		const id = "claude-fable-5-2";
		const { fetch, sent } = gateway([() => errorResponse(MISMATCH), textResponse, () => errorResponse(MISMATCH)]);
		expect((await run(id, fetch, history(id))).error).toBeUndefined();
		expect((await run(id, fetch, history(id))).error).toBeUndefined();
		expect(sent.map(signatures)).toEqual([["sig-old"], [], ["sig-old"], []]);
	});

	it("drops an assistant message that held only thinking", async () => {
		const id = "claude-opus-5-6";
		const { fetch, sent } = gateway([() => errorResponse(MISMATCH)]);
		const messages = [user("first"), assistant(id, "only", []), user("second"), assistant(id, "sig-old"), user("third")];
		expect((await run(id, fetch, messages, { sessionId: "empty" })).error).toBeUndefined();
		expect(sent[0]!.messages).toHaveLength(5);
		expect(sent[1]!.messages.map((message: Sent) => message.role)).toEqual(["user", "user", "assistant", "user"]);
	});

	it("keeps the caller's payload changes on both attempts", async () => {
		const id = "claude-opus-5-5";
		const { fetch, sent } = gateway([() => errorResponse(MISMATCH)]);
		await run(id, fetch, history(id), { sessionId: "hook", onPayload: (payload) => ({ ...(payload as object), metadata: { user_id: "me" } }) });
		expect(sent.map((request) => request.metadata)).toEqual([{ user_id: "me" }, { user_id: "me" }]);
	});

	it("recovers Sonnet 5.5 with thinking off", async () => {
		const id = "claude-sonnet-5-5";
		const { fetch, sent } = gateway([() => errorResponse(MISMATCH)]);
		expect((await run(id, fetch, history(id), { sessionId: "between-tools" })).error).toBeUndefined();
		expect(sent.map((request) => request.thinking)).toEqual([{ type: "between_tools" }, { type: "between_tools" }]);
		expect(sent.map(signatures)).toEqual([["sig-old"], []]);
	});

	it.each([
		["another 400", [() => errorResponse("messages.1: something else is wrong")], 1, /something else/u],
		["a second mismatch", [() => errorResponse(MISMATCH), () => errorResponse(MISMATCH)], 2, /bound to a different conversation/u],
	])("passes through %s without more retries", async (_name, responses, count, expected) => {
		const id = "claude-opus-5-6";
		const { fetch, sent } = gateway(responses);
		expect((await run(id, fetch, history(id), { sessionId: `fail-${count}` })).error).toMatch(expected);
		expect(sent).toHaveLength(count);
	});
});
