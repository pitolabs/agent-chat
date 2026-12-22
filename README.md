<p align="center"><img src="https://raw.githubusercontent.com/pitolabs/agent-chat/main/docs/hero.svg" alt="Agent Chat: from a draft to a streamed answer" width="960"></p>
<p align="center"><a href="https://github.com/pitolabs/agent-chat/actions/workflows/ci.yml"><img src="https://github.com/pitolabs/agent-chat/actions/workflows/ci.yml/badge.svg" alt="CI"></a> <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT"></a></p>

# 👋 Welcome to Agent Chat

Give your users a React conversation where they can attach a PDF, ask *when does this contract expire?* and watch the agent look it up. The UI uses the AI SDK and shadcn/ui; you supply the backend, identity and theme.

## ✨ What you get

- 💬 **Streaming answers**: Markdown, highlighted code and tables that stack on a phone.
- 🔎 **Tool traces**: name each step and let people inspect its input and result.
- 📎 **Attachments**: drop, paste or pick a PDF or image, or supply your own conversion.
- 🎙️ **Dictation**: optional recording with local recovery after a reload.
- ↩️ **Replies**: quote a selection, queue a follow-up or interrupt the current answer.
- 🗂️ **Threads**: use the sidebar or keep your own navigation.

## 🧩 What runs where

The package runs in the browser. It needs no router, database or model key. A minimal backend provides a transport and an error mapper. Add history and stop together for turns that survive a closed tab.

## 🚀 Quick start

Build from a checkout with `bun install --frozen-lockfile && bun run build && bun pm pack`. Until the first registry release, use `bun add ./pitolabs-agent-chat-0.1.0.tgz` or `npm install ./pitolabs-agent-chat-0.1.0.tgz` in a React 19 app with `ai` 7 and `@ai-sdk/react` 4.

```tsx
"use client";
import { AgentChatProvider, Chat, httpBackend } from "@pitolabs/agent-chat";

const backend = httpBackend({ base: "/api" });
const agent = {
  name: "Assistant",
  Mark: ({ className }: { className?: string }) => <span className={className}>A</span>,
};

export function Conversation({ thread }: { thread: string }) {
  return (
    <AgentChatProvider config={{ agent, backend }}>
      <main className="flex h-dvh flex-col">
        <Chat key={thread} thread={thread} fresh />
      </main>
    </AgentChatProvider>
  );
}
```

Import `@pitolabs/agent-chat/styles.css` in your Tailwind 4 entry after `tw-animate-css` and `shadcn/tailwind.css`. Supply the shadcn color tokens and a new thread ID; your server authenticates and streams each turn.

## 📚 Learn more

| Page | What it covers |
| --- | --- |
| 🔌 [Backend](docs/backend.md) | Request bodies, admission, stop, history and transcription |
| 🧰 [Configuration](src/types.ts) | Labels, attachments, features and host callbacks |
| 🧪 [Playground](playground/main.tsx) | Full and embedded examples; run `bun run playground` and visit `/plain/` or `/prefixed/` on port 4173 |

## 🌐 Before enabling dictation

Labels default to Brazilian Portuguese; override `labels` and `locale` for your audience. Recording needs a secure context. Give each app its own `storageKey` and call `clearDictation(storageKey)` on sign-out.

## 🤝 About

Pito Labs built Agent Chat to share one conversation UI across React apps. It's MIT licensed; issues and contributions are welcome.
