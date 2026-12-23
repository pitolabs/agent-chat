import { APICallError, DefaultChatTransport, type UIMessage } from "ai";
import type { ChatBackend, HttpBackendOptions } from "./types.ts";

function title(text: string) {
	return Array.from(text.replace(/\s+/g, " ").trim()).slice(0, 60).join("") || "Arquivos enviados";
}
export function httpBackend({
	base,
	fetch: request = (path, init) => fetch(path, { ...init, cache: "no-store" }),
	runHeader = "x-agent-chat-run",
	titleOf = title,
}: HttpBackendOptions): Required<ChatBackend> {
	const threadPath = (id: string) => `${base}/threads/${encodeURIComponent(id)}`;
	async function json(path: string, init?: RequestInit) {
		const response = await request(path, init);
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		return response.json();
	}
	return {
		transport: (admitted) =>
			new DefaultChatTransport<UIMessage>({
				api: `${base}/chat`,
				fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
					const response = await request(String(input), init);
					if (response.ok) admitted(response.headers.get(runHeader));
					return response;
				}) as typeof fetch,
				prepareSendMessagesRequest: ({ messages, id }) => ({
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
				}),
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
			return { kind: "failed" };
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
