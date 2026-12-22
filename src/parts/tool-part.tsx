"use client";

import { type DynamicToolUIPart, getToolName, type ToolUIPart } from "ai";
import { Download } from "lucide-react";
import { useAgentChat } from "../config.tsx";
import { safeHttpUrl } from "../lib/utils.ts";
import { StatusIcon } from "../status-icon.tsx";
import { buttonVariants } from "../ui/button.tsx";
import { CodeBlock, CodeBlockContent } from "../ui/code-block.tsx";
import {
	TraceCollapsible,
	TraceCollapsibleContent,
	TraceCollapsibleTrigger,
	TraceIcon,
	TraceLine,
	TraceTitle,
} from "../ui/trace.tsx";

export function ToolPart({ part, streaming }: { part: ToolUIPart | DynamicToolUIPart; streaming: boolean }) {
	const { labels, describeTool } = useAgentChat();
	const name = part.type === "dynamic-tool" ? part.toolName : getToolName(part);
	const output = part.state === "output-available" ? part.output : undefined;
	const result = output && typeof output === "object" ? (output as Record<string, unknown>) : undefined;
	const error = part.state === "output-error" ? part.errorText : result?.error;
	const done = part.state === "output-available" && !part.preliminary;
	const running =
		(!done && !error && !part.state.startsWith("output-") && streaming) ||
		(part.state === "output-available" && part.preliminary && streaming);
	const toolStatus = running ? "running" : done && !error ? "done" : "error";
	const status = toolStatus === "done" ? undefined : toolStatus;
	const described = describeTool?.(
		{ id: part.toolCallId, name, state: part.state, input: part.input, output, errorText: part.errorText },
		toolStatus,
	);
	const title = described?.title ?? name;
	const link = described?.link;
	const href = link && safeHttpUrl(link.href);
	const line = (
		<TraceLine status={status}>
			<TraceIcon>
				<StatusIcon status={status} />
			</TraceIcon>
			<TraceTitle title={title}>{title}</TraceTitle>
			<span className="sr-only">
				{running ? labels.toolRunning : status === "error" ? labels.toolFailed : labels.toolDone}
			</span>
		</TraceLine>
	);
	if (running) return line;
	return (
		<div className="min-w-0">
			<TraceCollapsible>
				<TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
				<TraceCollapsibleContent className="space-y-2">
					<p className="text-xs font-medium">{labels.toolInput}</p>
					<CodeBlock size="sm">
						<CodeBlockContent wrap className="max-h-48">
							{JSON.stringify(part.input, null, 2) ?? "—"}
						</CodeBlockContent>
					</CodeBlock>
					<p className="text-xs font-medium">{labels.toolOutput}</p>
					<CodeBlock size="sm">
						<CodeBlockContent wrap className="max-h-48">
							{(JSON.stringify(error ?? output, null, 2) ?? "—").slice(0, 2000)}
						</CodeBlockContent>
					</CodeBlock>
				</TraceCollapsibleContent>
			</TraceCollapsible>
			{href && (
				<a
					href={href}
					target="_blank"
					rel="noreferrer"
					className={buttonVariants({ variant: "outline", size: "sm", className: "mt-2" })}
				>
					<Download />
					{link.label}
				</a>
			)}
		</div>
	);
}
