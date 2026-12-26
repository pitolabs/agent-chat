"use client";
import { Check, ChevronDown, Copy } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useAgentChat } from "./config.tsx";
import { cn } from "./lib/utils.ts";
import { Button } from "./ui/button.tsx";

/** Height of a folded message, in rem: 12 lines. */
const FOLD = 18;

/** A ```message block: a message someone will send, shown as it will be copied. Folded when long, it never scrolls. */
export function MessageDraft({ text }: { text: string }) {
	const { labels, notify } = useAgentChat();
	const id = useId();
	const card = useRef<HTMLDivElement>(null);
	const body = useRef<HTMLDivElement>(null);
	const [open, setOpen] = useState(false);
	const [long, setLong] = useState(false);
	const [copied, setCopied] = useState(false);
	const folded = long && !open;

	useEffect(() => {
		const element = body.current;
		const content = element?.firstElementChild;
		if (!element || !content) return;
		const measure = () => {
			const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
			setLong(content.getBoundingClientRect().height > FOLD * rem + 1);
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(content);
		return () => observer.disconnect();
	}, []);

	useEffect(() => {
		if (!copied) return;
		const timeout = setTimeout(() => setCopied(false), 2000);
		return () => clearTimeout(timeout);
	}, [copied]);

	return (
		<div
			ref={card}
			data-slot="message-draft"
			className="not-typeset mt-(--typeset-flow) w-full min-w-0 rounded-2xl border border-border bg-card p-4 text-card-foreground"
		>
			<p className="text-sm font-semibold">{labels.message}</p>
			<div
				ref={body}
				id={id}
				data-slot="message-draft-text"
				style={open ? undefined : { maxHeight: `${FOLD}rem` }}
				className={cn("mt-2 text-base/6", !open && "overflow-hidden", folded && "mask-b-from-[calc(100%-4rem)]")}
			>
				<div className="whitespace-pre-wrap wrap-anywhere">{text}</div>
			</div>
			<div className="mt-3 flex flex-wrap items-center gap-2">
				<Button
					type="button"
					size="sm"
					variant="outline"
					onClick={async () => {
						try {
							await navigator.clipboard.writeText(text);
							setCopied(true);
						} catch {
							notify({ kind: "error", text: labels.copyFailed });
						}
					}}
				>
					{copied ? <Check /> : <Copy />}
					{copied ? labels.copied : labels.copyMessage}
				</Button>
				{long && (
					<Button
						type="button"
						size="sm"
						variant="ghost"
						aria-expanded={open}
						aria-controls={id}
						onClick={() => {
							setOpen(!open);
							// Folding from the end of a long message would leave the reader below it.
							if (open) requestAnimationFrame(() => card.current?.scrollIntoView({ block: "nearest" }));
						}}
					>
						<ChevronDown className={cn(open && "rotate-180")} />
						{open ? labels.showLess : labels.showMore}
					</Button>
				)}
			</div>
		</div>
	);
}
