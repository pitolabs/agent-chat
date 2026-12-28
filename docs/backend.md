# HTTP backend

This is the contract for `httpBackend({ base })` in the [quick start](../README.md); see [types](../src/types.ts) for custom backends. Paths below are relative to `base`, without a trailing slash. Supply `fetch` for login handling; the default sets `cache: "no-store"`. Authenticate every route and authorize every thread server-side.

## Send a turn

`POST /chat` accepts JSON with the conversation `id`, only the newest user message in `messages`, and `title` only on the first message:

```json
{"id":"thread-1","messages":[{"id":"message-1","role":"user","parts":[{"type":"text","text":"Hello"}]}],"title":"Hello"}
```

The default title collapses whitespace, keeps the first 60 characters and falls back to `Arquivos enviados` for files alone. Override `titleOf` to customize it. File parts precede the text and carry `type: "file"`, `filename`, `mediaType` and a data URL in `url`. Default limits: five PDF, JPEG, PNG or WebP files, 10 MiB each, 20 MiB combined. Enforce your own limits on the server. Enabling timestamps adds `metadata.createdAt` (ISO string); leave it off for strict message schemas.

Return the AI SDK UI message stream with HTTP 200. This **accepts** the turn, before the first chunk. A custom transport must call `admitted(run)` here. Return the run ID in `x-agent-chat-run` (override `runHeader`); use `null` for transports without remote stop. A refusal before admission restores the draft. HTTP 409 with `{"by":"Operator"}` means busy, 413 means too large, 503 means unavailable. Other failures use the generic error label.

## Questions

The agent can stop to ask one question, or several in one form, answered with clickable options or free text, or skipped. This is off by default. Turn it on in both places:

```ts
const backend = httpBackend({ base: "/api", questions: true });
// Pass to <AgentChatProvider config={config}>.
const config = { agent, backend, features: { questions: true } };
```

`features.questions` shows the question card and continues the run. `httpBackend({ questions: true })` sends `X-Agent-Questions: 1` on every `POST /chat` and posts continuations in the shape below. The header only declares what the client can render: never treat it as authorization, and do not offer the question tool to a request without it.

### Stream

The question is a call to the `ask_user` tool, in the AI SDK UI message stream:

1. `tool-input-available` with `toolName: "ask_user"` and `input: { question, options?, selectionMode? }`. Each option is `{ label, description?, recommended? }`; `selectionMode` is `"single_select"` (default) or `"multi_select"`. Without `options`, the answer is free text. For a form, `input` is `{ questions: [...] }`, each item in that same shape.
2. `data-tool-call-suspended` with `id` set to the `toolCallId` and `data: { runId, toolCallId, toolName: "ask_user", suspendPayload }`, where `suspendPayload` is the same object as `input`. Then end the stream; nothing stays open while the person decides.

### Continue

The card calls `sendMessage(undefined, { body })` with `{ runId, toolCallId, answer: { selected?, text? } }`, or with `skip: true` instead of `answer`. `selected` holds option labels; `text` holds the free answer or the "Outro" field. `POST /chat` then receives exactly one of these, with no `messages` or `title`:

```json
{"id":"thread-1","runId":"run-1","toolCallId":"call-1","answer":{"selected":["Monthly"],"text":"Also in December"}}
```

```json
{"id":"thread-1","runId":"run-1","toolCallId":"call-1","skip":true}
```

A form sends `answers` instead of `answer`: one item per question, in order, `null` for one left blank (never all of them). `skip` skips the whole form.

```json
{"id":"thread-1","runId":"run-1","toolCallId":"call-1","answers":[{"selected":["Monthly"]},null,{"text":"R$ 99"}]}
```

Keep the schema strict. Check that the thread belongs to the caller and that this run and call are still waiting, validate the answer against the question you stored, and resume that run once. Answer 409 if the question is no longer pending.

The resumed stream repeats `data-tool-call-suspended` with `data.resumed: true`, then sends `tool-output-available` with `output: { answer: string | string[] }` or `{ skipped: true }`; for a form, `{ answers: (string | string[] | null)[] }`. It may ask another question, the same way, before it finishes.

### History

The chat reloads `GET /threads/{id}/messages` after every continuation and takes it as authoritative. While a question waits, return `running: false` and keep its `data-tool-call-suspended` part; once answered or skipped, return the call with its output. If the run behind a waiting question is gone, add a `data-question-expired` part with `data: { toolCallId, message? }` after the call, so the conversation is not blocked.

The card's labels are Portuguese: `Enviar resposta`, `Enviar respostas` and `Sem resposta` (a form), `Pular`, `Outro`, `Recomendada` and `Pulada` (a skipped question); the text field is named `Sua resposta`. Override them with `labels`.

With your own transport, `questionContinuation(body)` returns the allowed continuation fields, or `undefined` when `body` has no `runId`. Send the capability header yourself:

```ts
import { questionContinuation } from "@pitolabs/agent-chat";

new DefaultChatTransport({
  api: "/api/chat",
  headers: { "x-agent-questions": "1" },
  prepareSendMessagesRequest: ({ id, messages, body }) => ({
    body: { id, ...(questionContinuation(body) ?? { messages: messages.slice(-1) }) },
  }),
});
```

## Resume and stop

- `GET /threads/{id}/messages` returns `{ messages: UIMessage[], running: boolean, run: string | null }`. Load it before mounting `Chat` and pass `initial`, `running` and `initialRun`. While a restored run is active the component polls until the history is final.
- `GET /threads/{id}/stream?run={run}` is used with `httpBackend({ base, resume: true })`. While that run is active, return the same UI message stream as `POST /chat` **from its first chunk**, then follow it live, with the run ID header; otherwise return 204. The chat uses it when a running conversation is opened, when the connection drops and when the page comes back on screen, so text and tools keep appearing. Send a heartbeat comment at least every 15 seconds: after 40 seconds without a byte the client reconnects. While a run is active, `GET /threads/{id}/messages` must include the user message being answered and leave its partial answer out. A client that leaves must not cancel the run. Without `resume` the chat polls the history. A custom backend sets `resume: true` and implements `reconnectToStream` in its transport, calling `admitted(run)` when the stream is accepted.
- `POST /threads/{id}/stop` receives `{ run: string }`. Stop **only** that run and return `{ stopped: boolean }`; return false if it has already finished. A delayed request must never stop its successor. After a successful stop the client polls for the final partial response.
- When the connection drops mid-answer, the stream ends without a `finishReason`, or the page comes back on screen after the run is over, the client reads `GET /threads/{id}/messages` until `running` is false and shows the stored answer. Keep the run going after the client disconnects, store its answer before reporting `running: false`, and send `finishReason` in the `finish` chunk to spare that read.
- `failure(error)` returns `{ kind: "failed", network: true }` for a dropped connection. The server may have done what was asked, so the chat offers to refresh the conversation (`failureNetwork` and `refreshConversation` labels) and never to send again, also with `features.retry`. The refresh keeps the draft unless its turn is in the history; without `history` it reloads the page.
- Omit either `stop` or `history` from a custom backend for local cancellation only. The client aborts the stream, keeps the message and marks the interruption. The queue lives only in the mounted conversation.

## Sidebar

`GET /threads` returns `{ threads: [{ id, title, updatedAt, archived? }], running: null | { by, thread } }` with ISO dates, newest first. Include archived conversations with `archived: true`. Return `thread: null` when the viewer cannot open the running conversation.

`PATCH /threads/{id}` takes either `{"title":"New title"}` (1–80 characters after trimming) or `{"archived":true}` (`false` restores). `DELETE /threads/{id}` deletes a conversation after confirmation. Return a success status or 409 while busy for both. With a custom backend, omit `update` or `remove` to hide the corresponding actions.

`ChatShell` searches titles including archived conversations (Ctrl/⌘ K). Pass `hrefOf` and `newChatHref` for links, or `onPick` and `onNewChat` for in-place navigation. Use `brand`, `navigation` and `footer` for app-specific controls, `fallbackTitle` for the current conversation menu in the header, and `onDeleted` to leave a deleted conversation.

## Dictation

`POST /transcribe` sends an audio blob with its MIME type as `Content-Type`. Return `{ text: string }` or `{ error: string }`, including for late failures after a 200. Codes: `busy`, `unavailable`, `timeout`, `too_large`, `unreadable`. The hook retries temporary and network failures; a custom backend makes one attempt and rejects network failures. `POST /transcribe?warm=1` is a best-effort warm-up via global fetch, without audio. Keep sensitive data out of tool results: users can expand each trace.
