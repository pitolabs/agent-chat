"use client";

import { cn } from "cn";
import { Loader2Icon } from "lucide-react";
import { useAgentChat } from "../config.tsx";

function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
	const { labels } = useAgentChat();
	return (
		<Loader2Icon
			data-slot="spinner"
			role="status"
			aria-label={labels.loading}
			className={cn("size-4 animate-spin", className)}
			{...props}
		/>
	);
}

export { Spinner };
