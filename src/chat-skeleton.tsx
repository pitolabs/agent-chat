"use client";
import { useAgentChat } from "./config.tsx";
import { Skeleton } from "./ui/skeleton.tsx";

/**
 * The conversation while its history loads: the same column as Chat (message area, then the composer tray with its
 * width, padding, bottom inset and a composer of the same height), so nothing moves when the real one arrives.
 */
export function ChatSkeleton() {
	const { labels } = useAgentChat();
	return (
		<div
			data-agent-chat=""
			className="flex min-h-0 min-w-0 flex-1 flex-col font-sans text-foreground"
			role="status"
			aria-label={labels.loadingConversation}
		>
			<div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-6 sm:px-7">
				<Skeleton className="h-12 w-2/3 self-end rounded-3xl" />
				<Skeleton className="h-24 w-4/5 rounded-2xl" />
				<Skeleton className="h-12 w-1/2 self-end rounded-3xl" />
			</div>
			<div className="mx-auto flex w-full max-w-3xl shrink-0 flex-col gap-2 px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-7">
				<Skeleton className="h-[6.5rem] rounded-2xl" />
				{labels.disclaimer && <p className="invisible text-center text-xs">{labels.disclaimer}</p>}
			</div>
		</div>
	);
}
