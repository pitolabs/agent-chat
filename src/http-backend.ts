import { APICallError, DefaultChatTransport, type UIMessage } from "ai";
import type { ChatBackend, HttpBackendOptions } from "./types.ts";

function title(text: string) {
	return Array.from(text.replace(/\s+/g, " ").trim()).slice(0, 60).join("") || "Arquivos enviados";
}

/** What a POST carries, besides the conversation id, to answer or skip a question; undefined without a run ID. */
export function questionContinuation(body: Record<string, unknown> | undefined) {
	if (typeof body?.runId !== "string") return undefined;
	const { runId, toolCallId, skip } = body;
	if (skip === true) return { runId, toolCallId, skip };
	const reply = (value: unknown) => {
		const { selected, text } = (value ?? {}) as Record<string, unknown>;
		return { selected, text };
	};
	if (Array.isArray(body.answers))
		return { runId, toolCallId, answers: body.answers.map((answer) => (answer === null ? null : reply(answer))) };
	return { runId, toolCallId, answer: reply(body.answer) };
}

/** The browser lost the connection, before or during the answer (the AI SDK's own test for `isDisconnect`). */
function isDisconnect(error: Error) {
	if (!(error instanceof TypeError)) return false;
	const message = error.message.toLowerCase();
	return (
		message.includes("fetch") ||
		message.includes("network") ||
		message === "load failed" ||
		message === "error in input stream"
	);
}

/** Fails a stream that went quiet past the server's heartbeats: a phone can leave a dead connection open for minutes. */
function alive(response: Response, ms = 40_000) {
	if (!response.body) return response;
	let timer: ReturnType<typeof setTimeout>;
	const watch = (controller: TransformStreamDefaultController<Uint8Array>) => {
		clearTimeout(timer);
		timer = setTimeout(() => controller.error(new TypeError("network error")), ms);
	};
	const body = response.body.pipeThrough(
		new TransformStream<Uint8Array, Uint8Array>({
			start: watch,
			transform(chunk, controller) {
				watch(controller);
				controller.enqueue(chunk);
			},
			flush: () => clearTimeout(timer),
		}),
	);
	return new Response(body, { status: response.status, headers: response.headers });
}

export function httpBackend({
	base,
	fetch: request = (path, init) => fetch(path, { ...init, cache: "no-store" }),
	runHeader = "x-agent-chat-run",
	titleOf = title,
	questions,
	resume = false,
}: HttpBackendOptions): Required<ChatBackend> {
	const threadPath = (id: string) => `${base}/threads/${encodeURIComponent(id)}`;
	async function json(path: string, init?: RequestInit) {
		const response = await request(path, init);
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		return response.json();
	}
	return {
		resume,
		transport: (admitted) =>
			new DefaultChatTransport<UIMessage>({
				api: `${base}/chat`,
				headers: questions ? { "x-agent-questions": "1" } : undefined,
				fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
					const response = await request(String(input), init);
					if (!response.ok || response.status === 204) return response;
					admitted(response.headers.get(runHeader));
					return resume ? alive(response) : response;
				}) as typeof fetch,
				prepareReconnectToStreamRequest: ({ id, body }) => ({
					api: `${threadPath(id)}/stream?run=${encodeURIComponent(String(body?.run))}`,
				}),
				prepareSendMessagesRequest: ({ messages, id, body }) => {
					const continuation = questions ? questionContinuation(body) : undefined;
					if (continuation) return { body: { id, ...continuation } };
					return {
						body: {
							id,
							messages: messages.slice(-1),
							...(messages.length === 1
								? {
										title: titleOf(
											messages[0].parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" "),
										),
									}
								: {}),
						},
					};
				},
			}),
		failure(error) {
			if (APICallError.isInstance(error)) {
				if (error.statusCode === 409) {
					try {
						const body = JSON.parse(error.responseBody ?? "{}");
						if (typeof body.by === "string") return { kind: "busy", by: body.by };
					} catch {
						/* A proxy can return a non-JSON error. */
					}
					return { kind: "busy" };
				}
				if (error.statusCode === 413) return { kind: "too_large" };
				if (error.statusCode === 503) return { kind: "unavailable" };
			}
			return isDisconnect(error) ? { kind: "failed", network: true } : { kind: "failed" };
		},
		threads: () => json(`${base}/threads`),
		history: (thread, signal) => json(`${threadPath(thread)}/messages`, { signal }),
		async stop(thread, run) {
			const answer = await json(`${threadPath(thread)}/stop`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ run }),
			});
			return answer.stopped === true;
		},
		async update(thread, change) {
			const response = await request(threadPath(thread), {
				method: "PATCH",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(change),
			});
			if (response.status === 409) return "busy";
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			return "updated";
		},
		async remove(thread) {
			const response = await request(threadPath(thread), { method: "DELETE" });
			if (response.status === 409) return "busy";
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			return "deleted";
		},
		async transcribe(audio, signal) {
			const response = await request(`${base}/transcribe`, {
				method: "POST",
				headers: { "content-type": audio.type },
				body: audio,
				signal,
			});
			const body: { text?: unknown; error?: string } = await response.json();
			return response.ok && typeof body.text === "string"
				? { text: body.text }
				: { error: body.error ?? "unavailable" };
		},
		warmTranscriber() {
			void fetch(`${base}/transcribe?warm=1`, { method: "POST", cache: "no-store" }).catch(() => {});
		},
	};
}
