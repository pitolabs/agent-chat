import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { Chat } from "@ai-sdk/react";
import { createUIMessageStream, createUIMessageStreamResponse, type FileUIPart, type UIMessage } from "ai";
import { httpBackend, questionContinuation } from "../src/http-backend.ts";
import type { ChatFailure, HttpBackendOptions } from "../src/types.ts";

interface Received {
	method: string;
	path: string;
	type: string | null;
	body: string;
	questions?: string;
}
const received: Received[] = [];
let reply: (request: Received) => Response;

const server = Bun.serve({
	port: 0,
	async fetch(request) {
		const { pathname, search } = new URL(request.url);
		const seen = {
			method: request.method,
			path: pathname + search,
			type: request.headers.get("content-type"),
			body: await request.text(),
			questions: request.headers.get("x-agent-questions") ?? undefined,
		};
		received.push(seen);
		return reply(seen);
	},
});
afterAll(() => server.stop(true));
beforeEach(() => {
	received.length = 0;
});

const base = `http://localhost:${server.port}/api`;
const file: FileUIPart = {
	type: "file",
	mediaType: "application/pdf",
	filename: "recibo.pdf",
	url: "data:application/pdf;base64,JVBERg==",
};

function turn(headers?: Record<string, string>) {
	return createUIMessageStreamResponse({
		headers,
		stream: createUIMessageStream({
			execute({ writer }) {
				writer.write({ type: "start" });
				writer.write({ type: "text-start", id: "t" });
				writer.write({ type: "text-delta", id: "t", delta: "certo" });
				writer.write({ type: "text-end", id: "t" });
				writer.write({ type: "finish" });
			},
		}),
	});
}

/** The AI SDK's own chat state over the backend's transport: what useChat sends and reads. */
function conversation(options: Partial<HttpBackendOptions> = {}) {
	const backend = httpBackend({ base, ...options });
	const admitted: (string | null)[] = [];
	const chat = new Chat<UIMessage>({ id: "conversa-1", transport: backend.transport((run) => admitted.push(run)) });
	return { backend, chat, admitted };
}
const sent = (index: number) => JSON.parse(received[index].body);

describe("POST chat", () => {
	test("sends the conversation id, only the new message and, on the first one, a title", async () => {
		reply = () => turn();
		const { chat } = conversation();
		await chat.sendMessage({ parts: [file, { type: "text", text: "  guarde \n\n este  recibo " }] });

		expect(chat.error).toBeUndefined();
		expect(received[0]).toMatchObject({ method: "POST", path: "/api/chat", type: "application/json" });
		// The server's schema is strict: an extra key anywhere is a refused turn.
		expect(sent(0)).toStrictEqual({
			id: "conversa-1",
			messages: [
				{
					id: chat.messages[0].id,
					role: "user",
					parts: [file, { type: "text", text: "  guarde \n\n este  recibo " }],
				},
			],
			title: "guarde este recibo",
		});
		expect(chat.messages[1].parts).toContainEqual(expect.objectContaining({ type: "text", text: "certo" }));

		await chat.sendMessage({ parts: [{ type: "text", text: "e agora?" }] });
		expect(sent(1)).toStrictEqual({
			id: "conversa-1",
			messages: [{ id: chat.messages[2].id, role: "user", parts: [{ type: "text", text: "e agora?" }] }],
		});
	});

	test("the default title is cut at 60 characters without splitting one", async () => {
		reply = () => turn();
		await conversation().chat.sendMessage({ parts: [{ type: "text", text: "😀".repeat(70) }] });
		expect(sent(0).title).toBe("😀".repeat(60));
	});

	test("a first message with files only still has a title", async () => {
		reply = () => turn();
		await conversation().chat.sendMessage({ parts: [file] });
		expect(sent(0).title).toBe("Arquivos enviados");
	});

	test("the host's titleOf names the conversation", async () => {
		reply = () => turn();
		const { chat } = conversation({ titleOf: (text) => text.toUpperCase() });
		await chat.sendMessage({ parts: [{ type: "text", text: "olá" }] });
		expect(sent(0).title).toBe("OLÁ");
	});

	test.each([
		["x-agent-chat-run", undefined, { "x-agent-chat-run": "run-7" }, "run-7"],
		["the host's header", "x-host-run", { "x-host-run": "run-8" }, "run-8"],
		["no header", undefined, undefined, null],
	])("an accepted turn is admitted with the run id: %s", async (_, runHeader, headers, run) => {
		reply = () => turn(headers);
		const { chat, admitted } = conversation({ runHeader });
		await chat.sendMessage({ parts: [{ type: "text", text: "oi" }] });
		expect(admitted).toEqual([run]);
	});

	test.each(["Failed to fetch", "network error", "Load failed", "Error in input stream"])(
		"a dropped connection is a network failure: %s",
		(message) => {
			expect(httpBackend({ base }).failure(new TypeError(message))).toEqual({ kind: "failed", network: true });
		},
	);

	test("an error that is not a dropped connection is not a network failure", () => {
		const { failure } = httpBackend({ base });
		expect(failure(new TypeError("x is undefined"))).toEqual({ kind: "failed" });
		expect(failure(new Error("Load failed"))).toEqual({ kind: "failed" });
	});

	const refusals: [number, string, ChatFailure][] = [
		[409, '{"by":"Ana"}', { kind: "busy", by: "Ana" }],
		[409, "<html>conflict</html>", { kind: "busy" }],
		[413, "", { kind: "too_large" }],
		[503, "", { kind: "unavailable" }],
		[500, "", { kind: "failed" }],
	];
	test.each(refusals)("a %i answer %j is not admitted and says why", async (status, body, failure) => {
		reply = () => new Response(body, { status });
		const { backend, chat, admitted } = conversation();
		await chat.sendMessage({ parts: [{ type: "text", text: "oi" }] });
		expect(admitted).toEqual([]);
		if (!chat.error) throw new Error("the refusal did not reach the chat");
		expect(backend.failure(chat.error)).toEqual(failure);
	});
});

describe("questions", () => {
	const call = { runId: "run-1", toolCallId: "call-1" };

	/** A conversation whose last turn was the agent's, as one waiting on a question is. */
	async function waiting(options: Partial<HttpBackendOptions>) {
		reply = () => turn();
		const { chat } = conversation(options);
		await chat.sendMessage({ parts: [{ type: "text", text: "me entreviste" }] });
		return chat;
	}

	test.each([
		["chosen options and a written one", { answer: { selected: ["Azul"], text: "Verde" } }],
		["a written answer", { answer: { text: "Verde" } }],
		["a form's answers, one left blank", { answers: [{ selected: ["Azul"] }, null, { text: "Verde" }] }],
		["a skip", { skip: true }],
	])("a continuation posts only the conversation, the call and %s", async (_, action) => {
		const chat = await waiting({ questions: true });
		await chat.sendMessage(undefined, { body: { ...call, ...action } });

		expect(chat.error).toBeUndefined();
		expect(sent(1)).toStrictEqual({ id: "conversa-1", ...call, ...action });
		expect(received.map(({ questions }) => questions)).toEqual(["1", "1"]);
	});

	test("fields outside the contract never reach the server", async () => {
		const chat = await waiting({ questions: true });
		const extra = { id: "outra", messages: [], title: "x", requestContext: { role: "admin" } };
		await chat.sendMessage(undefined, {
			body: { ...call, ...extra, skip: false, answer: { selected: ["Azul"], approved: true } },
		});
		await chat.sendMessage(undefined, { body: { ...call, ...extra, skip: true, answer: { text: "Verde" } } });
		await chat.sendMessage(undefined, {
			body: { ...call, ...extra, answers: [{ text: "Verde", approved: true }, null] },
		});

		expect(sent(1)).toStrictEqual({ id: "conversa-1", ...call, answer: { selected: ["Azul"] } });
		expect(sent(2)).toStrictEqual({ id: "conversa-1", ...call, skip: true });
		expect(sent(3)).toStrictEqual({ id: "conversa-1", ...call, answers: [{ text: "Verde" }, null] });
	});

	test("a client without questions does not announce the capability", async () => {
		await waiting({});
		expect(received[0].questions).toBeUndefined();
	});

	test("a body without a run ID is not a continuation", () => {
		expect(questionContinuation(undefined)).toBeUndefined();
		expect(questionContinuation({ toolCallId: "call-1", skip: true })).toBeUndefined();
	});
});

describe("threads", () => {
	const backend = httpBackend({ base });

	test("lists conversations and reads one's history", async () => {
		const list = { threads: [{ id: "a", title: "A", updatedAt: "2026-01-02T03:04:05Z" }], running: null };
		reply = () => Response.json(list);
		expect(await backend.threads()).toEqual(list);
		const history = { messages: [], running: true, run: "run-1" };
		reply = () => Response.json(history);
		expect(await backend.history("a/b", new AbortController().signal)).toEqual(history);
		expect(received.map(({ method, path }) => `${method} ${path}`)).toEqual([
			"GET /api/threads",
			"GET /api/threads/a%2Fb/messages",
		]);
	});

	test("an error answer rejects instead of passing for data", async () => {
		reply = () => Response.json({ error: "down" }, { status: 503 });
		await expect(backend.threads()).rejects.toThrow("503");
	});

	test("stop names the run and says whether it was still the one running", async () => {
		reply = () => Response.json({ stopped: true });
		expect(await backend.stop("a", "run-1")).toBe(true);
		expect(received[0]).toEqual({
			method: "POST",
			path: "/api/threads/a/stop",
			type: "application/json",
			body: '{"run":"run-1"}',
		});
		reply = () => Response.json({ stopped: false });
		expect(await backend.stop("a", "run-1")).toBe(false);
	});

	test("remove tells a busy conversation apart from a failure", async () => {
		reply = () => new Response(null, { status: 204 });
		expect(await backend.remove("a")).toBe("deleted");
		expect(received[0]).toMatchObject({ method: "DELETE", path: "/api/threads/a" });
		reply = () => new Response(null, { status: 409 });
		expect(await backend.remove("a")).toBe("busy");
		reply = () => new Response(null, { status: 500 });
		await expect(backend.remove("a")).rejects.toThrow("500");
	});
});

describe("transcribe", () => {
	const audio = new Blob(["som"], { type: "audio/webm" });
	const transcribe = (from = base) => httpBackend({ base: from }).transcribe(audio, new AbortController().signal);

	test("posts the recording as the body and returns its text", async () => {
		reply = () => Response.json({ text: "bom dia" });
		expect(await transcribe()).toEqual({ text: "bom dia" });
		expect(received).toEqual([{ method: "POST", path: "/api/transcribe", type: "audio/webm", body: "som" }]);
	});

	test("returns the server's error code, or unavailable when it gives none", async () => {
		reply = () => Response.json({ error: "unreadable" }, { status: 422 });
		expect(await transcribe()).toEqual({ error: "unreadable" });
		reply = () => Response.json({}, { status: 502 });
		expect(await transcribe()).toEqual({ error: "unavailable" });
	});

	test("a network failure rejects, so the caller can try again", async () => {
		await expect(transcribe("http://localhost:1/api")).rejects.toThrow();
	});
});
