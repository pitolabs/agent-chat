"use client";
import { ArrowRight, ListPlus, Play, X, Zap } from "lucide-react";
import { useState } from "react";
import { useAgentChat } from "./config.tsx";
import type { Draft } from "./prompt-form.tsx";
import { Button } from "./ui/button.tsx";
import { Spinner } from "./ui/spinner.tsx";

/** A message written while the agent answered, waiting its turn. */
export interface Queued {
	id: string;
	text: string;
	drafts: Draft[];
	quote?: string;
}

/** The waiting messages over the composer, the next to leave on top. */
export function QueueList({
	items,
	paused,
	onResume,
	onRemove,
	onPromote,
	blocked,
}: {
	blocked: boolean;
	items: Queued[];
	/** Nothing leaves until onResume or a message sent by hand. */
	paused: boolean;
	onResume: () => void;
	onRemove: (id: string) => void;
	onPromote: (id: string) => void;
}) {
	const { labels } = useAgentChat();
	if (!items.length) return null;
	return (
		<div
			data-slot="composer-queue"
			className="animate-in rounded-2xl border border-border bg-card p-1.5 shadow-sm fade-in"
		>
			<div className="flex items-center gap-2 px-1.5 pb-1 text-xs text-muted-foreground">
				<ListPlus className="size-3.5" />
				<span className="flex-1" role="status">
					{labels.queued(items.length)} · {paused ? labels.queuePaused : labels.queueWaiting}
				</span>
				{paused && !blocked && (
					<Button type="button" size="xs" variant="ghost" data-slot="queue-resume" onClick={onResume}>
						<Play />
						{labels.queueResume}
					</Button>
				)}
			</div>
			<ul data-slot="queue-list" className="grid max-h-40 gap-0.5 overflow-y-auto">
				{items.map((item) => (
					<li
						key={item.id}
						data-slot="queue-item"
						className="flex min-w-0 animate-in items-center gap-1 rounded-lg px-1.5 py-1 text-sm fade-in hover:bg-muted"
					>
						<span className="min-w-0 flex-1 truncate">
							{item.text || labels.queuedFilesOnly}
							{item.drafts.length > 0 && (
								<span className="text-muted-foreground"> · {labels.queuedFiles(item.drafts.length)}</span>
							)}
						</span>
						<Button
							type="button"
							size="icon-xs"
							variant="ghost"
							data-slot="queue-send-now"
							disabled={blocked}
							aria-label={labels.sendNow}
							title={labels.queuePromoteTitle}
							onClick={() => onPromote(item.id)}
						>
							<Zap />
						</Button>
						<Button
							type="button"
							size="icon-xs"
							variant="ghost"
							data-slot="queue-remove"
							aria-label={labels.queueRemove}
							title={labels.queueRemove}
							onClick={() => onRemove(item.id)}
						>
							<X />
						</Button>
					</li>
				))}
			</ul>
		</div>
	);
}

/** Takes the composer's place when the conversation reached its message limit. */
export function LimitNotice({ thread, disabled }: { thread: string; disabled: boolean }) {
	const { limit, labels } = useAgentChat();
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string>();
	if (!limit) return null;
	const { max, onContinue } = limit;

	async function proceed() {
		if (!onContinue) return;
		setPending(true);
		setError(undefined);
		try {
			await onContinue(thread);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setPending(false);
		}
	}

	return (
		<div
			data-slot="limit-notice"
			className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 shadow-sm sm:flex-row sm:items-center"
		>
			<div className="min-w-0 flex-1 text-sm">
				<p className="font-medium">{labels.limitReached(max)}</p>
				<p className="text-muted-foreground">{labels.limitHint}</p>
				{error && (
					<p role="alert" className="mt-1 text-destructive-text">
						{error}
					</p>
				)}
			</div>
			{onContinue && (
				<Button type="button" className="shrink-0" disabled={disabled || pending} onClick={proceed}>
					{pending && <Spinner />}
					{pending ? labels.limitContinuing : labels.limitContinue}
					{!pending && <ArrowRight />}
				</Button>
			)}
		</div>
	);
}
