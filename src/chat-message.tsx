"use client";
import { type DynamicToolUIPart, isToolUIPart, type TextUIPart, type ToolUIPart, type UIMessage } from "ai";
import type { ReactNode } from "react";
import { AttachmentChip } from "./attachment-chip.tsx";
import { useAgentChat } from "./config.tsx";
import { cn } from "./lib/utils.ts";
import { MessageActions } from "./message-actions.tsx";
import { TextPart } from "./parts/text-part.tsx";
import { ToolPart } from "./parts/tool-part.tsx";
import { isQuestionTool } from "./questions.tsx";
import { splitQuote } from "./quote.ts";
import { Bubble, BubbleContent } from "./ui/bubble.tsx";
import { Message, MessageContent } from "./ui/message.tsx";
import { Trace } from "./ui/trace.tsx";

/** A quoted passage (quote.ts): over the person's text, and over the composer. */
export function QuoteBlock({ text, className }: { text: string; className?: string }) {
	return (
		<span
			data-slot="quote"
			className={cn(
				"line-clamp-3 border-l-2 border-primary/40 pl-2.5 text-[0.8125rem] text-muted-foreground",
				className,
			)}
		>
			{text}
		</span>
	);
}

export function ChatMessage({
	message,
	isStreaming,
	onQuote,
	questions,
}: {
	questions?: React.ReactElement[];
	message: UIMessage;
	isStreaming: boolean;
	/** With `features.quote`: "reply" under a message hands its text (without its own quote) here. */
	onQuote?: (text: string) => void;
}) {
	const { agent, attachments, features, labels, messageExtras } = useAgentChat();
	const reply = features.quote ? onQuote : undefined;
	if (message.role === "user") {
		const files: ReactNode[] = [];
		let text = "";
		message.parts.forEach((part) => {
			if (part.type === "file") files.push(<AttachmentChip key={files.length} {...part} />);
			else if (part.type === "text") {
				const filename = attachments ? attachments.textAttachmentName?.(part.text) : undefined;
				if (filename === undefined) text += part.text;
				else files.push(<AttachmentChip key={files.length} filename={filename} mediaType="text/plain" url="" />);
			}
		});
		const { quote, body } = features.quote ? splitQuote(text) : { quote: undefined, body: text };
		return (
			<Message align="end">
				<MessageContent className="items-end">
					{files.length > 0 && <div className="flex w-full flex-wrap justify-end gap-2">{files}</div>}
					{text && (
						<Bubble variant="tinted" align="end">
							<BubbleContent className="whitespace-pre-wrap px-4">
								{quote && <QuoteBlock text={quote} className={cn("whitespace-normal", body && "mb-1.5")} />}
								{body}
							</BubbleContent>
						</Bubble>
					)}
					{(features.quote || features.timestamps) && (
						<MessageActions
							message={message}
							text={text}
							copyLabel={labels.copyMessage}
							onReply={reply && body ? () => reply(body) : undefined}
						/>
					)}
				</MessageContent>
			</Message>
		);
	}
	// Consecutive tool parts share one Trace, consecutive text parts one text; a block's key is its first part's position.
	type Block =
		| { card: ReactNode }
		| { key: number; text: TextUIPart }
		| { key: number; tools: (ToolUIPart | DynamicToolUIPart)[] };
	const blocks: Block[] = [];
	message.parts.forEach((part, position) => {
		const last = blocks.at(-1);
		if (isToolUIPart(part)) {
			if (features.questions && isQuestionTool(part)) {
				const card = questions?.find((item) => item.key === part.toolCallId);
				if (card) blocks.push({ card });
				return;
			}
			if (last && "tools" in last) last.tools.push(part);
			else blocks.push({ key: position, tools: [part] });
		} else if (part.type === "text" && part.text.trim()) {
			if (last && "text" in last) last.text = { ...last.text, text: last.text.text + part.text };
			else blocks.push({ key: position, text: part });
		}
	});
	if (!blocks.length && !questions?.length) return null;
	const answer = blocks.flatMap((block) => ("text" in block ? [block.text.text] : [])).join("\n\n");
	const extras = !isStreaming && answer ? messageExtras?.(message) : undefined;
	return (
		<Message>
			<agent.Mark className="size-7 shrink-0" />
			<MessageContent>
				<p className="pt-1 text-sm font-semibold">{agent.name}</p>
				{blocks.map((block) =>
					"card" in block ? (
						block.card
					) : "tools" in block ? (
						<Trace key={block.key}>
							{block.tools.map((part) => (
								<ToolPart key={part.toolCallId} part={part} streaming={isStreaming} />
							))}
						</Trace>
					) : (
						<TextPart key={block.key} part={block.text} />
					),
				)}
				{questions?.filter((card) => !blocks.some((block) => "card" in block && block.card === card))}
				{!isStreaming && answer && (
					<>
						<MessageActions
							message={message}
							text={answer}
							copyLabel={labels.copyAnswer}
							onReply={reply && (() => reply(answer))}
							actions={extras?.actions}
						/>
						{extras?.below}
					</>
				)}
			</MessageContent>
		</Message>
	);
}
