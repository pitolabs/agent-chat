import { useAgentChat } from "./config.tsx";
import type { Suggestion } from "./types.ts";
import { Button } from "./ui/button.tsx";

export function Suggestions({ onSelect, disabled }: { onSelect: (suggestion: Suggestion) => void; disabled: boolean }) {
	const { suggestions } = useAgentChat();
	return (
		<div className="grid w-full gap-2 sm:grid-cols-2 sm:gap-3">
			{suggestions?.map(({ id, title, detail, icon: Icon, action }) => (
				<Button
					key={id}
					variant="outline"
					disabled={disabled}
					data-suggestion={id}
					onClick={() => onSelect({ id, title, detail, icon: Icon, action })}
					className="h-auto min-h-13 w-full justify-start gap-3 whitespace-normal px-3 py-2 text-left sm:min-h-16"
				>
					{Icon && <Icon className="shrink-0 text-primary" />}
					<span className="min-w-0">
						<span data-suggestion-title="" className="block text-sm font-medium">
							{title}
						</span>
						{detail && <span className="block text-xs text-muted-foreground">{detail}</span>}
					</span>
				</Button>
			))}
		</div>
	);
}
