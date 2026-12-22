"use client";
import { Quote } from "lucide-react";
import { type RefObject, useEffect, useState } from "react";
import { useAgentChat } from "./config.tsx";
import { Button } from "./ui/button.tsx";

/**
 * A small button just above a passage selected inside `root`; a click hands the passage to `onQuote`. Gone when the
 * selection is, or when what holds it scrolls.
 */
export function SelectionQuote({
	root,
	onQuote,
}: {
	root: RefObject<HTMLDivElement | null>;
	onQuote: (text: string) => void;
}) {
	const { labels } = useAgentChat();
	const [at, setAt] = useState<{ x: number; y: number; text: string }>();
	useEffect(() => {
		const update = () => {
			const selection = window.getSelection();
			const box = root.current;
			if (!selection || !box || selection.isCollapsed || !selection.rangeCount) return setAt(undefined);
			const range = selection.getRangeAt(0);
			if (!box.contains(range.commonAncestorContainer)) return setAt(undefined);
			const text = selection.toString().trim();
			if (!text) return setAt(undefined);
			const rect = range.getBoundingClientRect();
			setAt({ x: rect.left + rect.width / 2, y: rect.top, text });
		};
		// The selection settles after the event.
		const onUp = () => setTimeout(update, 0);
		const onChange = () => {
			if (window.getSelection()?.isCollapsed) setAt(undefined);
		};
		// Scroll does not bubble: captured, and only a scroller around or inside `root` moves the passage.
		const onScroll = ({ target }: Event) => {
			const box = root.current;
			if (box && target instanceof Node && (target.contains(box) || box.contains(target))) setAt(undefined);
		};
		const scroll = { capture: true, passive: true };
		document.addEventListener("mouseup", onUp);
		document.addEventListener("keyup", onUp);
		document.addEventListener("selectionchange", onChange);
		document.addEventListener("scroll", onScroll, scroll);
		return () => {
			document.removeEventListener("mouseup", onUp);
			document.removeEventListener("keyup", onUp);
			document.removeEventListener("selectionchange", onChange);
			document.removeEventListener("scroll", onScroll, scroll);
		};
	}, [root]);
	if (!at) return null;
	return (
		<div
			className="fixed z-50 -translate-x-1/2 -translate-y-full animate-in pb-2 fade-in"
			style={{ left: at.x, top: at.y }}
		>
			<Button
				type="button"
				size="sm"
				variant="outline"
				data-slot="quote-selection"
				className="gap-1.5 rounded-full bg-background shadow-md dark:bg-background"
				// Keeps the selection while the button is pressed.
				onMouseDown={(event) => event.preventDefault()}
				onClick={() => {
					onQuote(at.text);
					window.getSelection()?.removeAllRanges();
					setAt(undefined);
				}}
			>
				<Quote /> {labels.quoteSelection}
			</Button>
		</div>
	);
}
