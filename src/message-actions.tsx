"use client";
import type { UIMessage } from "ai";
import { Check, Copy, Reply } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useAgentChat } from "./config.tsx";
import { Button } from "./ui/button.tsx";
import { MessageFooter } from "./ui/message.tsx";

/** When this tab first saw a message that came without a time (a reply streaming in). */
const firstSeen = new Map<string, number>();
const formats = new Map<string, Intl.DateTimeFormat>();

/** `metadata.createdAt`, else when this tab first showed the message. */
function timeOf(message: UIMessage): Date {
	const at = (message.metadata as { createdAt?: unknown } | undefined)?.createdAt;
	if (typeof at === "string") {
		const date = new Date(at);
		if (!Number.isNaN(date.getTime())) return date;
	}
	let seen = firstSeen.get(message.id);
	if (seen === undefined) {
		seen = Date.now();
		firstSeen.set(message.id, seen);
	}
	return new Date(seen);
}

function MessageTime({ message }: { message: UIMessage }) {
	const { locale } = useAgentChat().labels;
	let format = formats.get(locale);
	if (!format) {
		format = new Intl.DateTimeFormat(locale, {
			day: "numeric",
			month: "short",
			year: "numeric",
			hour: "2-digit",
			minute: "2-digit",
		});
		formats.set(locale, format);
	}
	const at = timeOf(message);
	return (
		<time dateTime={at.toISOString()} className="px-1 font-normal tabular-nums">
			{format.format(at)}
		</time>
	);
}

/** The line under a message: copy, reply, the host's actions and the time. */
export function MessageActions({
	message,
	text,
	copyLabel,
	onReply,
	actions,
}: {
	message: UIMessage;
	/** What "copy" writes; empty (a message with only files) hides it. */
	text: string;
	copyLabel: string;
	onReply?: () => void;
	actions?: ReactNode;
}) {
	const { labels, notify, features } = useAgentChat();
	const [copied, setCopied] = useState(false);
	const label = copied ? labels.copied : copyLabel;
	return (
		<MessageFooter className="gap-1 px-0">
			{text && (
				<Button
					variant="ghost"
					size="icon-sm"
					aria-label={label}
					title={label}
					onClick={async () => {
						try {
							await navigator.clipboard.writeText(text);
							setCopied(true);
							setTimeout(() => setCopied(false), 2000);
						} catch {
							notify({ kind: "error", text: labels.copyFailed });
						}
					}}
				>
					{copied ? <Check /> : <Copy />}
				</Button>
			)}
			{onReply && (
				<Button variant="ghost" size="icon-sm" aria-label={labels.reply} title={labels.reply} onClick={onReply}>
					<Reply />
				</Button>
			)}
			{actions}
			{features.timestamps && <MessageTime message={message} />}
		</MessageFooter>
	);
}
