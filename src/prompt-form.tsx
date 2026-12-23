"use client";
import {
	ArrowUp,
	Camera,
	Check,
	FileText,
	ImageIcon,
	ListPlus,
	Mic,
	Paperclip,
	Reply,
	Square,
	Upload,
	X,
	Zap,
} from "lucide-react";
import { type FormEvent, type Ref, useEffect, useRef, useState } from "react";
import { AttachmentChip } from "./attachment-chip.tsx";
import { attachmentError } from "./attachments.ts";
import { useAgentChat } from "./config.tsx";
import { type DictationMode, useDictation } from "./hooks/use-dictation.ts";
import { dictationStore } from "./lib/dictation-store.ts";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert.tsx";
import { Button } from "./ui/button.tsx";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuShortcut,
	DropdownMenuTrigger,
} from "./ui/dropdown-menu.tsx";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "./ui/input-group.tsx";
import { Spinner } from "./ui/spinner.tsx";
import { Waveform } from "./waveform.tsx";

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
const MOD = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";

/** A file the person attached and has not sent: the File itself (kept until the server accepts the turn) and its preview. */
export interface Draft {
	file: File;
	url: string;
}

function FileDropHint({ label }: { label: string }) {
	return (
		<div className="pointer-events-none absolute inset-0 z-40 flex bg-background/80 p-3 backdrop-blur-xs motion-safe:animate-in motion-safe:fade-in sm:p-5">
			<div className="flex flex-1 flex-col items-center justify-center gap-5 rounded-3xl border-2 border-dashed border-primary/60 bg-primary/5 p-4 text-center">
				<div
					aria-hidden
					className="relative flex items-center justify-center text-primary motion-safe:animate-in motion-safe:zoom-in-75 motion-safe:duration-300"
				>
					<FileText className="absolute -left-9 size-14 -rotate-15 rounded-xl bg-card p-3 shadow-sm ring-1 ring-primary/15" />
					<ImageIcon className="absolute -right-9 size-14 rotate-15 rounded-xl bg-card p-3 shadow-sm ring-1 ring-primary/15" />
					<Upload className="relative size-16 rounded-2xl bg-primary p-4 text-primary-foreground shadow-lg motion-safe:animate-[agent-chat-float_1.8s_ease-in-out_infinite]" />
				</div>
				<p role="status" className="text-lg font-semibold tracking-tight text-balance sm:text-xl">
					{label}
				</p>
			</div>
		</div>
	);
}

export function PromptForm({
	input,
	setInput,
	drafts,
	setDrafts,
	textarea,
	picker,
	active,
	stopping,
	blocked,
	onSubmit,
	onSendNow,
	onStop,
	quote,
	onClearQuote,
}: {
	input: string;
	setInput: (value: string) => void;
	drafts: Draft[];
	setDrafts: (drafts: Draft[]) => void;
	textarea: Ref<HTMLTextAreaElement>;
	picker: Ref<HTMLInputElement>;
	/** A turn is being sent or streamed: labels.stop instead of "Enviar". */
	active: boolean;
	stopping: boolean;
	/** Nothing can be written now (reading files, a turn awaiting acceptance, the agent still working). */
	blocked: boolean;
	onSubmit: (text: string, drafts: Draft[]) => void;
	/** Present while a turn is active and messages can queue: the composer stays open and this one interrupts. */
	onSendNow?: (text: string, drafts: Draft[]) => void;
	onStop: () => void;
	/** The passage the message answers, shown over the field. */
	quote?: string;
	onClearQuote: () => void;
}) {
	const { backend, features, storageKey, labels, notify, attachments } = useAgentChat();
	const enabled = !!(features.dictation && backend.transcribe);
	const cameraTypes = attachments ? attachments.camera : undefined;
	const camera = useRef<HTMLInputElement>(null);
	const [draggingFiles, setDraggingFiles] = useState(false);
	const latest = useRef(drafts);
	latest.current = drafts;

	const disabled = blocked || (active && !onSendNow);
	const latestInput = useRef(input);
	latestInput.current = input;
	const latestDisabled = useRef(disabled);
	latestDisabled.current = disabled;
	const dictation = useDictation(
		(text: string, mode: DictationMode) => {
			const before = latestInput.current.trimEnd();
			const joined = before ? `${before} ${text}` : text;
			// Sent at once only if a message can go now; otherwise it waits in the composer like a ✓.
			if (mode === "send" && !latestDisabled.current) {
				onSubmit(joined.trim(), latest.current);
				return;
			}
			setInput(joined);
			// The cursor at the end of the dictated text, ready to correct or to send.
			requestAnimationFrame(() => {
				const field = document.querySelector<HTMLTextAreaElement>("[data-agent-chat-input]");
				field?.focus();
				field?.setSelectionRange(field.value.length, field.value.length);
			});
		},
		{ enabled, store: dictationStore(storageKey), transcribe: backend.transcribe, warm: backend.warmTranscriber },
	);
	const dictating = dictation.state !== "idle";
	useEffect(() => {
		if (!attachments) return;
		const policy = attachments;
		function add(incoming: FileList) {
			if (disabled) return;
			const next = latest.current.slice();
			let total = next.reduce((sum, item) => sum + item.file.size, 0);
			for (const file of incoming) {
				const reason = attachmentError(policy, file, next.length, total, labels);
				if (reason) {
					notify({ kind: "error", text: reason });
					if (next.length >= policy.maxFiles) break;
					continue;
				}
				next.push({ file, url: URL.createObjectURL(file) });
				total += file.size;
			}
			latest.current = next;
			setDrafts(next);
		}
		function paste(event: ClipboardEvent) {
			if (event.clipboardData?.files.length) {
				event.preventDefault();
				add(event.clipboardData.files);
			}
		}
		// Entering a child fires dragenter before the previous target's dragleave.
		let depth = 0;
		let expiry: number | undefined;
		function drag(event: DragEvent) {
			if (!event.dataTransfer?.types.includes("Files")) return;
			event.preventDefault();
			if (disabled) return;
			if (!depth) setDraggingFiles(true);
			if (event.type === "dragenter") depth++;
			// An external drag can be cancelled without a final dragleave or dragend.
			// While it is still over the window the browser keeps sending dragover.
			window.clearTimeout(expiry);
			expiry = window.setTimeout(resetDrag, 1200);
		}
		function resetDrag() {
			window.clearTimeout(expiry);
			depth = 0;
			setDraggingFiles(false);
		}
		function leave() {
			if (--depth <= 0) resetDrag();
		}
		function drop(event: DragEvent) {
			resetDrag();
			if (event.dataTransfer?.files.length) {
				event.preventDefault();
				add(event.dataTransfer.files);
			}
		}
		function change(event: Event) {
			const control = event.target as HTMLInputElement;
			if (control.files?.length) add(control.files);
			control.value = "";
		}
		const inputs = document.querySelectorAll<HTMLInputElement>("[data-agent-chat-picker]");
		for (const control of inputs) control.addEventListener("change", change);
		window.addEventListener("paste", paste);
		window.addEventListener("dragenter", drag);
		window.addEventListener("dragover", drag);
		window.addEventListener("dragleave", leave);
		window.addEventListener("dragend", resetDrag);
		window.addEventListener("blur", resetDrag);
		window.addEventListener("drop", drop);
		return () => {
			for (const control of inputs) control.removeEventListener("change", change);
			window.removeEventListener("paste", paste);
			window.removeEventListener("dragenter", drag);
			window.removeEventListener("dragover", drag);
			window.removeEventListener("dragleave", leave);
			window.removeEventListener("dragend", resetDrag);
			window.removeEventListener("blur", resetDrag);
			window.removeEventListener("drop", drop);
			resetDrag();
		};
	}, [disabled, setDrafts, attachments, labels, notify]);

	const empty = !input.trim() && !drafts.length;
	function deliver(to: (text: string, drafts: Draft[]) => void) {
		if (disabled || dictating || empty) return;
		to(input.trim(), drafts);
	}
	function submit(event: FormEvent) {
		event.preventDefault();
		deliver(onSubmit);
	}

	return (
		<form onSubmit={submit}>
			{attachments && !disabled && draggingFiles && <FileDropHint label={labels.dropFiles} />}
			{attachments && (
				<input data-agent-chat-picker hidden type="file" accept={attachments.accept} multiple ref={picker} />
			)}
			{cameraTypes && (
				<input data-agent-chat-picker hidden type="file" accept={cameraTypes} capture="environment" ref={camera} />
			)}
			{dictation.pending && !dictating && (
				<Alert className="mb-2 bg-card shadow-sm" data-testid="pending-dictation">
					<Mic />
					<AlertTitle>{labels.savedTake(clock(dictation.pending.seconds))}</AlertTitle>
					<AlertDescription>
						<p>{dictation.pending.reason ?? labels.unfinished}</p>
						<div className="mt-1 flex flex-wrap gap-2">
							<Button type="button" size="sm" variant="outline" onClick={dictation.retry}>
								{labels.transcribe}
							</Button>
							<Button type="button" size="sm" variant="ghost" onClick={dictation.discard}>
								{labels.discard}
							</Button>
						</div>
					</AlertDescription>
				</Alert>
			)}
			<InputGroup className="border-border bg-card shadow-sm">
				{quote && (
					<InputGroupAddon align="block-start" className="min-w-0">
						<div data-slot="composer-quote" className="flex w-full min-w-0 animate-in items-start gap-2 fade-in">
							<Reply className="mt-0.5 size-3.5 shrink-0 text-primary" />
							<blockquote className="line-clamp-2 min-w-0 flex-1 font-normal wrap-anywhere">{quote}</blockquote>
							<InputGroupButton
								size="icon-xs"
								aria-label={labels.removeQuote}
								title={labels.removeQuote}
								onClick={onClearQuote}
							>
								<X />
							</InputGroupButton>
						</div>
					</InputGroupAddon>
				)}
				{drafts.length > 0 && (
					<InputGroupAddon align="block-start" className="min-w-0">
						{/* Chips wrap onto more rows: at 390 px nothing in the composer scrolls sideways. */}
						<ul
							aria-label={labels.attachments}
							data-testid="draft-attachments"
							className="flex w-full min-w-0 flex-wrap gap-2"
						>
							{drafts.map((draft) => (
								<li key={draft.url} className="flex max-w-full min-w-0">
									<AttachmentChip
										filename={draft.file.name}
										mediaType={draft.file.type}
										url={draft.url}
										remove={() => {
											URL.revokeObjectURL(draft.url);
											setDrafts(latest.current.filter((item) => item !== draft));
										}}
									/>
								</li>
							))}
						</ul>
					</InputGroupAddon>
				)}
				<InputGroupTextarea
					data-agent-chat-input=""
					ref={textarea}
					aria-label={labels.message}
					placeholder={labels.placeholder}
					className="max-h-36 min-h-13 px-4 pt-3.5 text-base"
					rows={1}
					maxLength={20000}
					disabled={disabled}
					value={input}
					onChange={(event) => setInput(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
							event.preventDefault();
							if (onSendNow && (event.ctrlKey || event.metaKey)) deliver(onSendNow);
							else event.currentTarget.form?.requestSubmit();
						}
					}}
				/>
				{dictating ? (
					<InputGroupAddon align="block-end" className="gap-1" data-testid="dictation">
						<InputGroupButton
							size="icon-sm"
							aria-label={dictation.state === "transcribing" ? labels.stopTranscription : labels.cancelDictation}
							title={dictation.state === "transcribing" ? labels.stopTranscriptionTitle : labels.cancelDictation}
							onClick={dictation.cancel}
						>
							<X />
						</InputGroupButton>
						{dictation.state === "transcribing" ? (
							<span className="flex flex-1 items-center gap-2 px-1 text-sm" role="status">
								<Spinner aria-hidden className="size-4" />
								{labels.transcribing}
							</span>
						) : (
							<>
								<Waveform analyser={dictation.analyser} />
								<span className="px-1 font-mono text-xs tabular-nums">
									<span className="sr-only">{labels.recording}</span>
									{clock(dictation.seconds)}
								</span>
							</>
						)}
						<InputGroupButton
							size="icon-sm"
							variant="outline"
							className="size-9"
							aria-label={labels.finishDictation}
							title={labels.finishDictationTitle}
							disabled={dictation.state !== "recording"}
							onClick={() => dictation.finish("insert")}
						>
							<Check />
						</InputGroupButton>
						<InputGroupButton
							size="icon-sm"
							variant="default"
							className="size-9"
							aria-label={labels.sendDictation}
							title={labels.sendDictation}
							disabled={dictation.state !== "recording"}
							onClick={() => dictation.finish("send")}
						>
							<ArrowUp />
						</InputGroupButton>
					</InputGroupAddon>
				) : (
					<InputGroupAddon align="block-end" className="gap-1">
						{attachments && (
							<InputGroupButton
								size="icon-sm"
								aria-label={labels.attachFiles}
								title={labels.attachFiles}
								disabled={disabled}
								onClick={() => document.querySelector<HTMLInputElement>("[data-agent-chat-picker][multiple]")?.click()}
							>
								<Paperclip />
							</InputGroupButton>
						)}
						{cameraTypes && (
							<InputGroupButton
								size="icon-sm"
								className="hidden pointer-coarse:flex"
								aria-label={labels.takePhoto}
								title={labels.takePhoto}
								disabled={disabled}
								onClick={() => camera.current?.click()}
							>
								<Camera />
							</InputGroupButton>
						)}
						{enabled ? (
							<InputGroupButton
								size="icon-sm"
								className="ml-auto size-9"
								aria-label={labels.dictate}
								title={labels.dictate}
								disabled={disabled}
								onClick={() => void dictation.start()}
							>
								<Mic />
							</InputGroupButton>
						) : (
							<span className="ml-auto" />
						)}
						{onSendNow && !disabled && !empty && (
							<DropdownMenu>
								<DropdownMenuTrigger
									render={
										<InputGroupButton
											size="icon-sm"
											variant="default"
											data-slot="send-options"
											className="size-9"
											aria-label={labels.sendOptions}
											title={labels.sendOptions}
										/>
									}
								>
									<ArrowUp />
								</DropdownMenuTrigger>
								<DropdownMenuContent side="top" align="end" className="w-72">
									<DropdownMenuItem className="items-start" onClick={() => deliver(onSendNow)}>
										<Zap className="mt-0.5" />
										<span className="grid flex-1 gap-0.5">
											<span className="font-medium">{labels.sendNow}</span>
											<span className="text-xs text-muted-foreground">{labels.sendNowHint}</span>
										</span>
										<DropdownMenuShortcut>{MOD}+Enter</DropdownMenuShortcut>
									</DropdownMenuItem>
									<DropdownMenuItem className="items-start" onClick={() => deliver(onSubmit)}>
										<ListPlus className="mt-0.5" />
										<span className="grid flex-1 gap-0.5">
											<span className="font-medium">{labels.enqueue}</span>
											<span className="text-xs text-muted-foreground">{labels.enqueueHint}</span>
										</span>
										<DropdownMenuShortcut>Enter</DropdownMenuShortcut>
									</DropdownMenuItem>
								</DropdownMenuContent>
							</DropdownMenu>
						)}
						{active ? (
							<InputGroupButton size="sm" variant="outline" className="h-9" disabled={stopping} onClick={onStop}>
								<Square />
								{stopping ? labels.stopping : labels.stop}
							</InputGroupButton>
						) : (
							<InputGroupButton
								size="icon-sm"
								variant="default"
								type="submit"
								className="size-9"
								aria-label={labels.send}
								disabled={disabled || empty}
							>
								<ArrowUp />
							</InputGroupButton>
						)}
					</InputGroupAddon>
				)}
			</InputGroup>
		</form>
	);
}
