"use client";
import { CloudOff } from "lucide-react";
import { useAgentChat } from "./config.tsx";
import { Alert, AlertTitle } from "./ui/alert.tsx";
import { Button } from "./ui/button.tsx";

export function ChatUnavailable({ onRetry }: { onRetry: () => void }) {
	const { labels } = useAgentChat();
	return (
		<div data-agent-chat="" className="mx-auto flex w-full max-w-xl flex-1 items-center px-5 font-sans text-foreground">
			<Alert className="bg-muted/40 p-5">
				<CloudOff />
				<AlertTitle>{labels.unavailable}</AlertTitle>
				<div className="col-start-2 mt-3">
					<Button variant="outline" onClick={onRetry}>
						{labels.retry}
					</Button>
				</div>
			</Alert>
		</div>
	);
}
