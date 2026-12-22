"use client";
import type { TextUIPart } from "ai";
import { type ComponentProps, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useAgentChat } from "../config.tsx";
import { rehypeStackableTables } from "../lib/markdown-tables.ts";
import { MarkdownPre } from "../markdown-code.tsx";

/**
 * Cells wrap to fit and a table with many columns turns into cards where it cannot fit (rehypeStackableTables, the CSS
 * in typeset.css; the wrapper is the query container). Only a table that still does not fit gets a scroll region, and
 * then the region is a named tab stop with a visible focus ring, so the keyboard reaches its hidden columns.
 */
function Table(props: ComponentProps<"table">) {
	const { labels } = useAgentChat();
	const region = useRef<HTMLDivElement>(null);
	const [overflowing, setOverflowing] = useState(false);
	useEffect(() => {
		const element = region.current;
		if (!element) return;
		const measure = () => setOverflowing(element.scrollWidth > element.clientWidth);
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		if (element.firstElementChild) observer.observe(element.firstElementChild);
		return () => observer.disconnect();
	}, []);
	return (
		<div
			ref={region}
			className="@container max-w-full overflow-x-auto rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&_td]:whitespace-normal [&_th]:whitespace-normal"
			{...(overflowing ? { role: "region", tabIndex: 0, "aria-label": labels.scrollableTable } : {})}
		>
			<table {...props} />
		</div>
	);
}

export function TextPart({ part }: { part: TextUIPart }) {
	const { labels, markdownComponents } = useAgentChat();
	return (
		<div className="typeset typeset-docs min-w-0">
			<ReactMarkdown
				remarkPlugins={[remarkGfm]}
				rehypePlugins={[rehypeStackableTables]}
				remarkRehypeOptions={{
					footnoteLabel: labels.footnotes,
					footnoteBackLabel: labels.footnoteBack,
				}}
				components={{ pre: MarkdownPre, table: Table, ...markdownComponents }}
			>
				{part.text}
			</ReactMarkdown>
		</div>
	);
}
