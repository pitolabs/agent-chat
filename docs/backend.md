# HTTP backend

This is the contract for `httpBackend({ base })` in the [quick start](../README.md); see [types](../src/types.ts) for custom backends. Paths below are relative to `base`, without a trailing slash. Supply `fetch` for login handling; the default sets `cache: "no-store"`. Authenticate every route and authorize every thread server-side.

## Send a turn

`POST /chat` accepts JSON with the conversation `id`, only the newest user message in `messages`, and `title` only on the first message:

```json
{"id":"thread-1","messages":[{"id":"message-1","role":"user","parts":[{"type":"text","text":"Hello"}]}],"title":"Hello"}
```

The default title collapses whitespace, keeps the first 60 characters and falls back to `Arquivos enviados` for files alone. Override `titleOf` to customize it. File parts precede the text and carry `type: "file"`, `filename`, `mediaType` and a data URL in `url`. Default limits: five PDF, JPEG, PNG or WebP files, 10 MiB each, 20 MiB combined. Enforce your own limits on the server. Enabling timestamps adds `metadata.createdAt` (ISO string); leave it off for strict message schemas.

Return the AI SDK UI message stream with HTTP 200. This **accepts** the turn, before the first chunk. A custom transport must call `admitted(run)` here. Return the run ID in `x-agent-chat-run` (override `runHeader`); use `null` for transports without remote stop. A refusal before admission restores the draft. HTTP 409 with `{"by":"Operator"}` means busy, 413 means too large, 503 means unavailable. Other failures use the generic error label.

## Resume and stop

- `GET /threads/{id}/messages` returns `{ messages: UIMessage[], running: boolean, run: string | null }`. Load it before mounting `Chat` and pass `initial`, `running` and `initialRun`. While a restored run is active the component polls until the history is final.
- `POST /threads/{id}/stop` receives `{ run: string }`. Stop **only** that run and return `{ stopped: boolean }`; return false if it has already finished. A delayed request must never stop its successor. After a successful stop the client polls for the final partial response.
- Omit either `stop` or `history` from a custom backend for local cancellation only. The client aborts the stream, keeps the message and marks the interruption. The queue lives only in the mounted conversation.

## Sidebar

`GET /threads` returns `{ threads: [{ id, title, updatedAt, archived? }], running: null | { by, thread } }` with ISO dates, newest first. Include archived conversations with `archived: true`. Return `thread: null` when the viewer cannot open the running conversation.

`PATCH /threads/{id}` takes either `{"title":"New title"}` (1–80 characters after trimming) or `{"archived":true}` (`false` restores). `DELETE /threads/{id}` deletes a conversation after confirmation. Return a success status or 409 while busy for both. With a custom backend, omit `update` or `remove` to hide the corresponding actions.

`ChatShell` searches titles including archived conversations (Ctrl/⌘ K). Pass `hrefOf` and `newChatHref` for links, or `onPick` and `onNewChat` for in-place navigation. Use `brand`, `navigation` and `footer` for app-specific controls, `fallbackTitle` for the current conversation menu in the header, and `onDeleted` to leave a deleted conversation.

## Dictation

`POST /transcribe` sends an audio blob with its MIME type as `Content-Type`. Return `{ text: string }` or `{ error: string }`, including for late failures after a 200. Codes: `busy`, `unavailable`, `timeout`, `too_large`, `unreadable`. The hook retries temporary and network failures; a custom backend makes one attempt and rejects network failures. `POST /transcribe?warm=1` is a best-effort warm-up via global fetch, without audio. Keep sensitive data out of tool results: users can expand each trace.
