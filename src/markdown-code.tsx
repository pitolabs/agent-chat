"use client";

import type * as React from "react";
import type { ExtraProps } from "react-markdown";
import { useAgentChat } from "./config.tsx";
import { useHighlightedCode } from "./hooks/use-highlighted-code.ts";
import { MessageDraft } from "./message-draft.tsx";
import {
	CodeBlock,
	CodeBlockActions,
	CodeBlockContent,
	CodeBlockCopyButton,
	CodeBlockHeader,
	CodeBlockLine,
	CodeBlockTitle,
} from "./ui/code-block.tsx";

// Fenced code arrives as <pre><code>, so read it from the hast node.
export function MarkdownPre({ node, children, ...props }: React.ComponentProps<"pre"> & ExtraProps) {
	const element = node?.children[0];

	if (element?.type !== "element" || element.tagName !== "code") {
		return <pre {...props}>{children}</pre>;
	}

	const language = /language-([^\s,]+)/.exec(String(element.properties.className ?? ""))?.[1] ?? "";
	const code = element.children
		.map((child) => (child.type === "text" ? child.value : ""))
		.join("")
		.replace(/\n$/, "");

	if (language === "message") return <MessageDraft text={code} />;
	return <MarkdownCodeBlock code={code} language={language} />;
}

function MarkdownCodeBlock({ code, language }: { code: string; language: string }) {
	const { labels } = useAgentChat();
	const lines = useHighlightedCode(code, language);

	return (
		<CodeBlock className="not-typeset mt-(--typeset-flow)">
			<CodeBlockHeader>
				<CodeBlockTitle>{language || labels.plainTextCode}</CodeBlockTitle>
				<CodeBlockActions>
					<CodeBlockCopyButton value={code} />
				</CodeBlockActions>
			</CodeBlockHeader>
			<CodeBlockContent>
				{lines.map((line, index) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: a line has no identity beyond its position
					<CodeBlockLine key={index}>{line}</CodeBlockLine>
				))}
			</CodeBlockContent>
		</CodeBlock>
	);
}
