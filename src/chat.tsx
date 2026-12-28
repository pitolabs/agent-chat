"use client";
import { useChat } from "@ai-sdk/react";
import type { ChatOnFinishCallback, FileUIPart, TextUIPart, UIMessage } from "ai";
import { CircleAlert, Clock3 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { filePart } from "./attachments.ts";
import { ChatMessage } from "./chat-message.tsx";
import { useRefreshThreads } from "./chat-shell.tsx";
import { useAgentChat } from "./config.tsx";
import type { Labels } from "./labels.ts";
import { cn } from "./lib/utils.ts";
import { type Draft, PromptForm } from "./prompt-form.tsx";
import { questionsOf, useQuestions } from "./questions.tsx";
import { LimitNotice, type Queued, QueueList } from "./queue.tsx";
import { quoteOf, withQuote } from "./quote.ts";
import { beforeAnswer, hasTurn, sameAnswer, textOf } from "./recovery.ts";
import { SelectionQuote } from "./selection-quote.tsx";
import { StatusIcon } from "./status-icon.tsx";
import { Suggestions } from "./suggestions.tsx";
import type { ChatFailure, ChatProps, Suggestion } from "./types.ts";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "./ui/alert.tsx";
import { Button } from "./ui/button.tsx";
import { Empty, EmptyContent, EmptyHeader, EmptyMedia } from "./ui/empty.tsx";
import {
	MessageScroller,
	MessageScrollerButton,
	MessageScrollerContent,
	MessageScrollerItem,
	MessageScrollerProvider,
	MessageScrollerViewport,
} from "./ui/message-scroller.tsx";
import { Trace, TraceIcon, TraceLine, TraceTitle } from "./ui/trace.tsx";

function describeError(failure: ChatFailure, labels: Labels) {
	switch (failure.kind) {
		case "busy":
			return labels.failureBusy(failure.by ?? labels.otherPerson);
		case "too_large":
			return labels.failureTooLarge;
		case "unavailable":
			return labels.failureUnavailable;
		case "failed":
			return failure.network ? labels.failureNetwork : labels.failureFailed(failure.detail);
	}
}
/**
 * A turn the server has not accepted yet. When it comes from the composer, what was typed and attached comes back if
 * the server refuses; a shortcut (no `draft`) leaves the composer alone, and on a refusal only its own bubble goes.
 */
interface HeldTurn {
	draft?: { text: string; drafts: Draft[]; quote?: string };
	queued?: Queued;
}
/** The last turn sent from here, to find it in the history if the connection drops. */
interface SentTurn {
	text: string;
	before: UIMessage[];
	/** It was given back as refused, though the server may have taken it. */
	refused?: HeldTurn;
}

export function Chat({
	thread: id,
	initial,
	fresh,
	running = false,
	initialRun = null,
	onStarted,
	firstMessage,
	onTurnStart,
	onTurnEnd,
	onMessagesChange,
	notice,
	classNames,
}: ChatProps) {
	const { backend, labels, notify, agent, attachments, features, suggestions } = useAgentChat();
	const started = useRef(false);
	const { limit } = useAgentChat();
	const root = useRef<HTMLDivElement>(null);
	const [quote, setQuote] = useState<string>();
	const [queue, setQueue] = useState<Queued[]>([]);
	const [paused, setPaused] = useState(false);
	const latestQueue = useRef(queue);
	latestQueue.current = queue;
	const [retryTurn, setRetryTurn] = useState<{ text: string; refused: boolean; fromComposer: boolean }>();
	const refreshThreads = useRefreshThreads();
	const [input, setInput] = useState("");
	const [drafts, setDrafts] = useState<Draft[]>([]);
	const latestDrafts = useRef(drafts);
	latestDrafts.current = drafts;
	const [reading, setReading] = useState(false);
	const [holding, setHolding] = useState(false);
	const [stopping, setStopping] = useState(false);
	const remoteStop = !!(backend.stop && backend.history);
	const [waiting, setWaiting] = useState(remoteStop && running);
	const canFollow = remoteStop && !!backend.resume;
	// The running turn could not be followed live: say it is working, and keep trying.
	const [detached, setDetached] = useState(false);
	/** The history read just before following a run, until its stream is accepted. */
	const joining = useRef<UIMessage[] | null>(null);
	const followed = useRef(false);
	const stopped = useRef(false);
	const [stoppedId, setStoppedId] = useState<string>();
	const [pollError, setPollError] = useState(false);
	// Reading the history without saying so: "ended" after a stream that may be incomplete, "asked" by the person.
	const [checking, setChecking] = useState<"ended" | "asked">();
	// The connection dropped and the history has no answer.
	const [dropped, setDropped] = useState(false);
	const sent = useRef<SentTurn | null>(null);
	// Only a turn sent in this session is a scroll anchor: restored ones must not pull the view back.
	const [anchored, setAnchored] = useState(false);
	const held = useRef<HeldTurn | null>(null);
	const stopWanted = useRef(false);
	const admitted = useRef<(run: string | null) => void>(() => {});
	// The turn a "Parar" would stop: its run id, from the chat answer's header or from the history of a running thread.
	const [run, setRun] = useState<string | null>(initialRun);
	const runRef = useRef<string | null>(initialRun);
	const transport = useMemo(() => backend.transport((run) => admitted.current(run)), [backend]);
	const pollDelay = useRef(canFollow ? 0 : 4000);
	const textarea = useRef<HTMLTextAreaElement>(null);
	const picker = useRef<HTMLInputElement>(null);
	const {
		messages,
		sendMessage,
		setMessages,
		status,
		stop: abort,
		resumeStream,
		clearError,
		error,
	} = useChat({ id, messages: initial, transport, onFinish: finished });
	const latestMessages = useRef(messages);
	latestMessages.current = messages;
	const stopRef = useRef(stopTurn);
	const active = status === "submitted" || status === "streaming";
	const room = limit
		? limit.max - messages.reduce((n, m) => n + Number(m.role === "user"), 0) - queue.length
		: Infinity;
	const questions = useQuestions({
		enabled: !!features.questions,
		messages,
		active,
		sendMessage,
		setMessages,
		clearError,
		labels,
		reload: backend.history?.bind(backend, id),
	});
	const blocked = waiting || checking === "asked" || reading || holding || stopping || questions.blocked;
	useEffect(() => {
		if (questions.pending) setRetryTurn(undefined);
	}, [questions.pending]);
	let failure = error && !questions.blocked ? backend.failure(error) : undefined;
	if ((dropped || checking === "asked") && !questions.blocked) failure = { kind: "failed", network: true };
	const offline = failure?.kind === "failed" && failure.network;
	let lastUser: string | undefined;
	for (let i = messages.length - 1; i >= 0; i--)
		if (messages[i].role === "user") {
			lastUser = messages[i].id;
			break;
		}

	useEffect(
		() => () => {
			for (const draft of latestDrafts.current) URL.revokeObjectURL(draft.url);
			for (const item of latestQueue.current) for (const draft of item.drafts) URL.revokeObjectURL(draft.url);
			for (const draft of held.current?.draft?.drafts ?? held.current?.queued?.drafts ?? [])
				URL.revokeObjectURL(draft.url);
		},
		[],
	);

	/** The stream ended. The turn goes on in the server without it, so what is missing is read from the history. */
	function finished({
		message,
		isAbort,
		isDisconnect,
		isError,
		finishReason,
	}: Parameters<ChatOnFinishCallback<UIMessage>>[0]) {
		refreshThreads();
		if (!remoteStop || held.current || !(sent.current || followed.current) || isAbort || questions.checking) return;
		if (features.questions && questionsOf(message).some((question) => question.state === "pending")) return;
		if (isDisconnect) {
			clearError();
			pollDelay.current = 0;
			setWaiting(true);
		} else if (!isError && !finishReason && !stopping) {
			// Not proof of a cut: a server may leave the reason out.
			pollDelay.current = 0;
			setChecking("ended");
		}
	}

	/** Takes the final history; false when the turn's answer is not there. */
	function settle(stored: UIMessage[], last: boolean) {
		const turn = sent.current;
		if (!turn) {
			if (canFollow && !last && stored.at(-1)?.role !== "assistant") return false;
			setMessages(stored);
			return true;
		}
		const arrived = hasTurn(stored, turn.before, turn.text);
		const answered = arrived && stored.at(-1)?.role === "assistant";
		if (!answered && !last) return false;
		if (answered ? !sameAnswer(stored.at(-1), latestMessages.current.at(-1)) : arrived && turn.refused)
			setMessages(stored);
		if (arrived) reclaim(turn);
		// Given back and not in the history: it never arrived, and can be sent again.
		setDropped(!answered && !turn.refused);
		return true;
	}

	/** The server had taken a turn that was given back: its draft leaves the composer. */
	function reclaim(turn: SentTurn) {
		if (turn.refused) {
			const { draft, queued } = turn.refused;
			turn.refused = undefined;
			if (draft && input === draft.text) {
				for (const { url } of drafts) URL.revokeObjectURL(url);
				setInput("");
				setDrafts([]);
				setQuote(undefined);
			}
			if (queued) setQueue((items) => items.filter((item) => item.id !== queued.id));
			if (fresh && !started.current) {
				started.current = true;
				onStarted?.();
			}
		}
	}

	/** The run's stream was accepted: its answer is replayed from the beginning, in place of what is on screen. */
	function join(stored: UIMessage[]) {
		const turn = sent.current;
		if (turn && hasTurn(stored, turn.before, turn.text)) reclaim(turn);
		followed.current = true;
		setMessages(beforeAnswer(latestMessages.current, stored));
		setDetached(false);
		setPollError(false);
		setWaiting(false);
		setChecking(undefined);
	}
	const settleRef = useRef(settle);
	const checkingRef = useRef(checking);
	useEffect(() => {
		settleRef.current = settle;
		checkingRef.current = checking;
	});

	const polling = waiting || !!checking;
	const alone = waiting && (!canFollow || detached || pollError || stopped.current);
	useEffect(() => {
		const history = backend.history;
		if (!polling || !history) return;
		const controller = new AbortController();
		let next = 0;
		let missed = false;
		let asking = false;
		const poll = async () => {
			window.clearTimeout(next);
			if (asking) return;
			asking = true;
			pollDelay.current = canFollow ? 2000 : 4000;
			try {
				const result = await history(id, controller.signal);
				if (controller.signal.aborted) return;
				setPollError(false);
				if (result.running) {
					runRef.current = result.run;
					setRun(result.run);
					setWaiting(true);
					setChecking(undefined);
					if (canFollow && !stopped.current) {
						await abort();
						if (controller.signal.aborted) return;
						joining.current = result.messages;
						await resumeStream({ body: { run: result.run } });
						// Null: accepted, and the stream took over. Still here only if it dropped at once.
						if (joining.current) {
							joining.current = null;
							clearError();
							setDetached(true);
						}
					}
				} else if (settleRef.current(result.messages, missed)) {
					runRef.current = null;
					setRun(null);
					setAnchored(false);
					setDetached(false);
					setWaiting(false);
					setChecking(undefined);
					refreshThreads();
					return;
				} else {
					// The run may be over a moment before its answer is stored.
					missed = true;
					pollDelay.current = 1000;
				}
			} catch {
				if (controller.signal.aborted) return;
				if (checkingRef.current === "asked") {
					setChecking(undefined);
					setDropped(true);
					return;
				}
				setChecking(undefined);
				setWaiting(true);
				setPollError(true);
			} finally {
				asking = false;
			}
			if (!controller.signal.aborted) next = window.setTimeout(poll, pollDelay.current);
		};
		next = window.setTimeout(poll, pollDelay.current);
		const wake = () => {
			if (document.visibilityState === "visible") void poll();
		};
		document.addEventListener("visibilitychange", wake);
		window.addEventListener("online", wake);
		return () => {
			controller.abort();
			window.clearTimeout(next);
			document.removeEventListener("visibilitychange", wake);
			window.removeEventListener("online", wake);
		};
	}, [polling, id, refreshThreads, backend, canFollow, abort, resumeStream, clearError]);

	// A phone can leave the stream of a hidden page open and silent: back on screen, the history says if the turn is over,
	// and one still running is followed again.
	useEffect(() => {
		const history = backend.history;
		if (!active || !remoteStop || !history || questions.checking) return;
		const controller = new AbortController();
		let next = 0;
		let asking = false;
		const check = async (event?: Event) => {
			window.clearTimeout(next);
			if (asking || document.visibilityState !== "visible") return;
			const target = runRef.current;
			if (!held.current && target) {
				asking = true;
				const shown = latestMessages.current;
				const result = await history(id, controller.signal).catch(() => undefined);
				// Text still arriving is a healthy stream: replaying it would only make the page jump.
				if (event && canFollow) await new Promise((resolve) => window.setTimeout(resolve, 1000));
				asking = false;
				if (controller.signal.aborted) return;
				if (result && !(result.running && result.run === target)) {
					pollDelay.current = 0;
					setChecking("ended");
					void abort();
					return;
				}
				if (result && event && canFollow && !stopped.current && latestMessages.current === shown) {
					pollDelay.current = 0;
					setWaiting(true);
					return;
				}
			}
			next = window.setTimeout(check, 4000);
		};
		document.addEventListener("visibilitychange", check);
		return () => {
			controller.abort();
			window.clearTimeout(next);
			document.removeEventListener("visibilitychange", check);
		};
	}, [active, remoteStop, canFollow, questions.checking, id, backend, abort]);

	/** Reads the conversation again without a page load, which would lose the draft and its files. */
	function refresh() {
		if (!backend.history) {
			location.reload();
			return;
		}
		clearError();
		setDropped(false);
		pollDelay.current = 0;
		setChecking("asked");
	}

	// The server took the turn (HTTP 200 from /api/chat): the held draft is spent, the new conversation has its URL, and
	// a "Parar" pressed meanwhile is sent now.
	useEffect(() => {
		stopRef.current = stopTurn;
		admitted.current = (value) => {
			runRef.current = value;
			setRun(value);
			const stored = joining.current;
			joining.current = null;
			if (stored) join(stored);
			const turn = held.current;
			if (!turn) return;
			held.current = null;
			setHolding(false);
			for (const draft of turn.draft?.drafts ?? turn.queued?.drafts ?? []) URL.revokeObjectURL(draft.url);
			if (fresh && !started.current) {
				started.current = true;
				onStarted?.();
			}
			if (stopWanted.current) {
				stopWanted.current = false;
				void stopRef.current();
			}
		};
	});

	// The server refused the turn (409, 413, 503, no connection) before taking it.
	useEffect(() => {
		const turn = held.current;
		if (!turn || status !== "error") return;
		held.current = null;
		stopWanted.current = false;
		setHolding(false);
		setStopping(false);
		setRetryTurn((last) => last && { ...last, refused: true });
		if (sent.current) sent.current.refused = turn;
		if (turn.queued) {
			const queued = turn.queued;
			setQueue((items) => [queued, ...items]);
			setPaused(true);
		}
		if (turn.draft) {
			setQuote(turn.draft.quote);
			setInput(turn.draft.text);
			setDrafts(turn.draft.drafts);
		}
		setMessages((current) => (current.at(-1)?.role === "user" ? current.slice(0, -1) : current));
	}, [status, setMessages]);

	/** Sends a turn. `fromComposer`: the composer's text and files are the turn's, and are given back if it is refused. */
	async function submit(text: string, files: Draft[] = [], fromComposer = true, queued?: Queued) {
		const passage = queued?.quote ?? (fromComposer ? quote : undefined);
		const body = withQuote(text ? passage : undefined, text);
		setChecking(undefined);
		setDropped(false);
		setReading(true);
		let parts: (FileUIPart | TextUIPart)[];
		const convert = attachments ? (attachments.toPart ?? filePart) : filePart;
		try {
			parts = await Promise.all(files.map((draft) => convert(draft.file)));
		} catch {
			if (queued) {
				setPaused(true);
				setQueue((items) => [queued, ...items]);
			}
			notify({ kind: "error", text: labels.attachmentReadError });
			return;
		} finally {
			setReading(false);
		}
		held.current = fromComposer ? { draft: { text, drafts: files, quote } } : { queued };
		setPaused(false);
		setRetryTurn(queued ? undefined : { text: body, refused: false, fromComposer });
		setHolding(true);
		setAnchored(true);
		if (fromComposer) {
			setQuote(undefined);
			setInput("");
			setDrafts([]);
		}
		if (body) parts.push({ type: "text", text: body });
		followed.current = false;
		stopped.current = false;
		sent.current = { text: textOf({ id: "", role: "user", parts }), before: messages };
		onTurnStart?.();
		void sendMessage({ parts, ...(features.timestamps ? { metadata: { createdAt: new Date().toISOString() } } : {}) });
	}

	function quoteIt(text: string) {
		setQuote(quoteOf(text));
		textarea.current?.focus();
	}
	function interrupt() {
		setPaused(false);
		setDropped(false);
		clearError();
		if (active) void stopTurn();
	}
	function take(text: string, files: Draft[], now = false) {
		if (room <= 0 || blocked) return;
		if (!active) {
			void submit(text, files);
			return;
		}
		if (!features.queue) return;
		const item = { id: crypto.randomUUID(), text, drafts: files, quote };
		setInput("");
		setDrafts([]);
		setQuote(undefined);
		setQueue((items) => (now ? [item, ...items] : [...items, item]));
		if (now) interrupt();
	}
	useEffect(() => {
		if (!queue.length || active || blocked || checking || paused || error || dropped) return;
		const [next, ...rest] = queue;
		setQueue(rest);
		void submit(next.text, next.drafts, false, next);
	});
	function retry() {
		if (!retryTurn) return;
		clearError();
		if (retryTurn.refused) {
			if (retryTurn.fromComposer && (input || drafts.length)) void submit(input, drafts);
			else void submit(retryTurn.text, [], false);
			return;
		}
		let index = messages.length - 1;
		while (index >= 0 && messages[index].role !== "user") index--;
		if (index < 0) return;
		setMessages(messages.slice(0, index));
		void submit(retryTurn.text, [], false);
	}
	const firstSent = useRef(false);
	useEffect(() => {
		if (questions.blocked) firstSent.current = true;
		if (firstMessage && !firstSent.current && room > 0) {
			firstSent.current = true;
			void submit(firstMessage, [], false);
		}
	});
	const previous = useRef<UIMessage[] | undefined>(undefined);
	useEffect(() => {
		if (previous.current !== messages) {
			previous.current = messages;
			onMessagesChange?.(messages);
		}
	}, [messages, onMessagesChange]);
	const wasActive = useRef(false);
	useEffect(() => {
		if (wasActive.current && !active) onTurnEnd?.();
		wasActive.current = active;
	}, [active, onTurnEnd]);
	function suggest({ action }: Suggestion) {
		if ("attach" in action) picker.current?.click();
		else if ("send" in action) void submit(action.send, [], false);
		else {
			setInput(action.fill);
			textarea.current?.focus();
		}
	}

	/** Stops the server's run, then the browser's reading of it; "Parar" before the turn is accepted waits for that. */
	async function stopTurn() {
		if (!remoteStop) {
			const turn = held.current;
			held.current = null;
			setHolding(false);
			for (const draft of turn?.draft?.drafts ?? turn?.queued?.drafts ?? []) URL.revokeObjectURL(draft.url);
			setStoppedId(messages.at(-1)?.id);
			await abort();
			return;
		}
		setStopping(true);
		if (held.current) {
			stopWanted.current = true;
			return;
		}
		try {
			const target = runRef.current;
			if (!target) throw new Error("no run to stop");
			if (await backend.stop?.(id, target)) {
				// The run ends by itself on the server: the composer stays shut until it is no longer running.
				runRef.current = null;
				setRun(null);
				sent.current = null;
				stopped.current = true;
				pollDelay.current = 1000;
				setWaiting(true);
				abort();
			}
		} catch {
			notify({ kind: "error", text: labels.stopFailed });
		} finally {
			setStopping(false);
		}
	}

	return (
		<div
			data-agent-chat=""
			className={cn("relative flex min-h-0 min-w-0 flex-1 flex-col font-sans text-foreground", classNames?.root)}
		>
			<div ref={root} className="flex min-h-0 flex-1 flex-col">
				{/* A row of its own above the messages (never over them, never in the composer's tray). */}
				{alone && (
					<div className="mx-auto w-full max-w-3xl shrink-0 px-4 pt-3 sm:px-7">
						<Alert role="status" className="bg-card shadow-sm">
							<Clock3 />
							<AlertTitle>{labels.stillWorking}</AlertTitle>
							{pollError && <AlertDescription>{labels.pollError}</AlertDescription>}
							{run && !stopping && (
								<AlertAction>
									<Button type="button" size="sm" variant="outline" onClick={stopTurn}>
										{labels.stop}
									</Button>
								</AlertAction>
							)}
						</Alert>
					</div>
				)}
				{messages.length === 0 ? (
					<div className="flex min-h-0 flex-1 overflow-y-auto">
						<Empty className="mx-auto my-auto max-w-xl flex-none px-4 py-4 sm:py-10">
							<EmptyHeader className="max-w-full">
								<EmptyMedia className="mb-1">
									<agent.Mark className="size-12 shadow-sm sm:size-14" />
								</EmptyMedia>
								<h1 className="text-[1.65rem] font-semibold tracking-tight sm:text-4xl">{labels.emptyTitle}</h1>
								{labels.emptyDescription && (
									<p className="text-sm/relaxed text-muted-foreground">{labels.emptyDescription}</p>
								)}
							</EmptyHeader>
							{!!suggestions?.length && (
								<EmptyContent className="max-w-xl">
									<Suggestions onSelect={suggest} disabled={blocked || active} />
								</EmptyContent>
							)}
						</Empty>
					</div>
				) : (
					<MessageScrollerProvider>
						<MessageScroller className="min-h-0 flex-1">
							<MessageScrollerViewport aria-label={labels.messages}>
								<MessageScrollerContent
									className={cn("mx-auto w-full max-w-3xl gap-6 px-4 py-6 sm:px-7", classNames?.content)}
								>
									{messages.map((message) => (
										<MessageScrollerItem
											key={message.id}
											messageId={message.id}
											scrollAnchor={anchored && message.id === lastUser}
										>
											<ChatMessage
												onQuote={features.quote ? quoteIt : undefined}
												message={message}
												questions={questions.cards(message.id)}
												isStreaming={active && messages.at(-1)?.id === message.id}
											/>
											{message.id === stoppedId && (
												<p role="status" className="text-xs text-muted-foreground">
													{labels.stoppedByYou}
												</p>
											)}
										</MessageScrollerItem>
									))}
									{(status === "submitted" || (waiting && !alone)) && (
										<MessageScrollerItem messageId="thinking">
											<Trace>
												<TraceLine status="running">
													<TraceIcon>
														<StatusIcon status="running" />
													</TraceIcon>
													<TraceTitle>{labels.thinking}</TraceTitle>
												</TraceLine>
											</Trace>
										</MessageScrollerItem>
									)}
								</MessageScrollerContent>
							</MessageScrollerViewport>
							<MessageScrollerButton aria-label={labels.scrollToLast} />
						</MessageScroller>
					</MessageScrollerProvider>
				)}
			</div>
			<div
				data-testid="composer"
				className={cn(
					"mx-auto flex w-full max-w-3xl shrink-0 flex-col gap-2 px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-7",
					classNames?.tray,
				)}
			>
				{questions.notice && (
					<Alert role="alert">
						<AlertTitle>{questions.notice}</AlertTitle>
						{questions.failed && <Button onClick={questions.reload}>{labels.reload}</Button>}
					</Alert>
				)}
				{failure && (
					<Alert variant="destructive">
						<CircleAlert />
						<AlertTitle>{describeError(failure, labels)}</AlertTitle>
						{(offline || (features.retry && retryTurn?.text)) && (
							<div className="flex gap-2">
								{offline ? (
									<Button size="sm" variant="outline" disabled={checking === "asked"} onClick={refresh}>
										{labels.refreshConversation}
									</Button>
								) : (
									<Button size="sm" variant="outline" onClick={retry}>
										{labels.retry}
									</Button>
								)}
							</div>
						)}
					</Alert>
				)}
				{features.quote && <SelectionQuote root={root} onQuote={quoteIt} />}
				{queue.length > 0 && (
					<QueueList
						items={queue}
						paused={paused || !!error || dropped || questions.blocked}
						blocked={questions.blocked}
						onResume={() => {
							clearError();
							setDropped(false);
							setPaused(false);
						}}
						onRemove={(id) => {
							const item = queue.find((q) => q.id === id);
							for (const draft of item?.drafts ?? []) URL.revokeObjectURL(draft.url);
							setQueue((items) => items.filter((q) => q.id !== id));
						}}
						onPromote={(id) => {
							const item = queue.find((q) => q.id === id);
							if (!item) return;
							setQueue((items) => [item, ...items.filter((q) => q.id !== id)]);
							interrupt();
						}}
					/>
				)}
				{room <= 0 && !questions.blocked ? (
					<>
						<LimitNotice thread={id} disabled={active || blocked || !!queue.length} />
						{active && (
							<Button
								variant="outline"
								disabled={stopping}
								onClick={() => {
									setPaused(true);
									void stopTurn();
								}}
							>
								{labels.stop}
							</Button>
						)}
					</>
				) : (
					<PromptForm
						quote={quote}
						onClearQuote={() => setQuote(undefined)}
						onSendNow={
							active && features.queue && !questions.blocked ? (text, files) => take(text, files, true) : undefined
						}
						input={input}
						setInput={setInput}
						drafts={drafts}
						setDrafts={setDrafts}
						textarea={textarea}
						picker={picker}
						active={active || stopping}
						stopping={stopping}
						blocked={blocked}
						onSubmit={take}
						onStop={() => {
							if (queue.length) setPaused(true);
							void stopTurn();
						}}
					/>
				)}
				{room > 0 && room <= 10 && (
					<p className="text-center text-xs text-muted-foreground">{labels.remaining(room)}</p>
				)}
				{notice && (
					<p role="status" className="text-center text-xs text-muted-foreground">
						{notice}
					</p>
				)}
				{labels.disclaimer && <p className="text-center text-xs text-muted-foreground">{labels.disclaimer}</p>}
			</div>
		</div>
	);
}
