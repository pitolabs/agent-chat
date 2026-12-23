"use client";
import { isToolUIPart, type UIMessage } from "ai";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { defaultLabels, type Labels } from "./labels.ts";
import { Button } from "./ui/button.tsx";

type Choice = { label: string; description?: string; recommended?: boolean };
type Prompt = { question: string; options?: Choice[]; selectionMode?: "single_select" | "multi_select" };
type Address = { runId: string; toolCallId: string };
export type QuestionReply = Address & ({ answer: { selected?: string[]; text?: string } } | { skip: true });
export type Question = Prompt & { messageId: string; toolCallId: string } & (
		| { state: "pending"; runId: string }
		| { state: "answered"; answer: string | string[] }
		| { state: "skipped" }
		| { state: "expired"; notice?: string }
	);
type Part = UIMessage["parts"][number];
export function isQuestionTool(p: Part) {
	return p.type === "tool-ask_user" || (p.type === "dynamic-tool" && p.toolName === "ask_user");
}
function promptOf(value: unknown): Prompt | undefined {
	const p = value as Prompt | undefined;
	if (typeof p?.question !== "string") return;
	if (
		p.options !== undefined &&
		(!Array.isArray(p.options) ||
			!p.options.every(
				(o) => typeof o?.label === "string" && (o.description === undefined || typeof o.description === "string"),
			))
	)
		return;
	return p;
}
// Tool inputs are not waits. Results win over stale suspension events, even without a data-part id.
export function questionsOf(message: UIMessage): Question[] {
	if (message.role !== "assistant") return [];
	const byCall = new Map<string, Question>();
	const inputs = new Map<string, Prompt>();
	const resumed = new Set<string>();
	for (const part of message.parts) {
		if (isToolUIPart(part) && isQuestionTool(part)) {
			const input = promptOf(part.input);
			if (!input) continue;
			const { toolCallId } = part;
			inputs.set(toolCallId, input);
			const result = part.output as { answer?: unknown; skipped?: boolean } | undefined;
			const common = { ...input, toolCallId, messageId: message.id };
			if (result?.skipped === true) byCall.set(toolCallId, { ...common, state: "skipped" });
			else if (
				typeof result?.answer === "string" ||
				(Array.isArray(result?.answer) && result.answer.every((v) => typeof v === "string"))
			)
				byCall.set(toolCallId, { ...common, state: "answered", answer: result.answer });
			else if (part.state === "output-available" || part.state === "output-error")
				byCall.set(toolCallId, { ...common, state: "expired" });
		} else if (part.type === "data-tool-call-suspended") {
			const data = part.data as Address & { toolName: string; resumed?: boolean; suspendPayload?: unknown };
			if (data?.toolName !== "ask_user" || typeof data.runId !== "string" || typeof data.toolCallId !== "string")
				continue;
			const { runId, toolCallId } = data;
			const prev = byCall.get(toolCallId);
			if (data.resumed) {
				resumed.add(JSON.stringify([runId, toolCallId]));
				if (prev?.state === "pending" && prev.runId === runId) byCall.delete(toolCallId);
				continue;
			}
			const input = promptOf(data.suspendPayload);
			if (input && !prev && !resumed.has(JSON.stringify([runId, toolCallId])))
				byCall.set(toolCallId, { ...input, state: "pending", runId, toolCallId, messageId: message.id });
		} else if (part.type === "data-question-expired") {
			const data = part.data as { toolCallId: string; message?: string };
			const input = inputs.get(data?.toolCallId);
			if (input)
				byCall.set(data.toolCallId, {
					...input,
					state: "expired",
					toolCallId: data.toolCallId,
					messageId: message.id,
					notice: typeof data.message === "string" ? data.message : undefined,
				});
		}
	}
	return [...byCall.values()];
}
const defaults = defaultLabels("");
type Pending = Extract<Question, { state: "pending" }>;
const keyOf = (question: Pending) => JSON.stringify([question.runId, question.toolCallId]);
function AnswerForm({
	question: q,
	labels,
	disabled,
	onReply,
}: {
	question: Pending;
	labels: Labels;
	disabled: boolean;
	onReply: (value: QuestionReply) => void;
}) {
	const name = useId();
	const form = useRef<HTMLFormElement>(null);
	const [selected, setSelected] = useState<string[]>([]);
	const [other, setOther] = useState(!q.options?.length);
	const [input, setInput] = useState("");
	const multi = q.selectionMode === "multi_select";
	const target = { runId: q.runId, toolCallId: q.toolCallId };
	const text = other ? input.trim() : "";
	const valid = other ? !!text && !selected.includes(text) : selected.length > 0;
	useEffect(() => {
		if (!disabled) form.current?.querySelector<HTMLInputElement>("input:checked,input:not([type=hidden])")?.focus();
	}, [disabled]);
	function toggle(label: string | undefined, checked: boolean) {
		if (label === undefined) {
			setOther(checked);
			if (!multi) setSelected([]);
			return;
		}
		if (!multi) {
			setOther(false);
			setSelected([label]);
			return;
		}
		setSelected((prev) => (checked ? [...prev, label] : prev.filter((s) => s !== label)));
	}
	return (
		<form
			ref={form}
			onSubmit={(e) => {
				e.preventDefault();
				if (!disabled && valid)
					onReply({ ...target, answer: { ...(selected.length ? { selected } : {}), ...(text ? { text } : {}) } });
			}}
		>
			<fieldset className="min-w-0" disabled={disabled}>
				<legend className="w-full text-base font-semibold leading-snug">{q.question}</legend>
				{multi && <p className="mt-1 text-sm text-muted-foreground">{labels.multiple}</p>}
				<div className="mt-3 grid gap-2">
					{!!q.options?.length &&
						[...q.options, undefined].map((o, i) => (
							<label
								key={o?.label ?? i}
								className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-border px-3 py-2.5 hover:bg-muted/60 has-checked:border-primary has-checked:bg-primary/5 focus-within:ring-2 focus-within:ring-ring"
							>
								<input
									className="mt-0.5 size-4 shrink-0 accent-primary"
									name={name}
									type={multi ? "checkbox" : "radio"}
									checked={o ? selected.includes(o.label) : other}
									onChange={(e) => toggle(o?.label, e.target.checked)}
								/>
								<span className="min-w-0 text-sm">
									<span className="font-medium">{o?.label ?? labels.other}</span>
									{o?.recommended === true && (
										<span className="ml-2 inline-block text-xs font-medium text-primary">{labels.recommended}</span>
									)}
									{o?.description && (
										<span className="mt-0.5 block text-sm text-muted-foreground">{o.description}</span>
									)}
								</span>
							</label>
						))}
					{other && (
						<input
							className="min-h-11 w-full min-w-0 rounded-xl border border-input bg-background px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring"
							aria-label={labels.answer}
							placeholder={labels.answer}
							value={input}
							onChange={(e) => setInput(e.target.value)}
						/>
					)}
				</div>
				<div className="mt-3 flex flex-wrap items-center justify-end gap-2">
					<Button
						type="button"
						className="min-h-11"
						variant="ghost"
						disabled={disabled}
						onClick={() => onReply({ ...target, skip: true })}
					>
						{labels.skip}
					</Button>
					<Button className="min-h-11" type="submit" disabled={disabled || !valid}>
						{labels.sendAnswer}
					</Button>
				</div>
			</fieldset>
		</form>
	);
}
export function QuestionCard({
	question,
	disabled = false,
	onReply,
	labels = defaults,
}: {
	question: Question;
	disabled?: boolean;
	onReply?: (value: QuestionReply) => void;
	labels?: Labels;
}) {
	return (
		<div
			data-agent-chat=""
			data-slot="question"
			data-state={question.state}
			className="my-2 w-full min-w-0 rounded-2xl border border-border bg-card p-4 text-sm text-card-foreground [overflow-wrap:anywhere]"
		>
			{question.state === "pending" ? (
				onReply && (
					<AnswerForm key={keyOf(question)} question={question} labels={labels} disabled={disabled} onReply={onReply} />
				)
			) : (
				<>
					<p className="font-semibold">{question.question}</p>
					<div className="mt-1 whitespace-pre-wrap text-muted-foreground">
						{question.state === "answered"
							? [question.answer].flat().map((v) => <p key={v}>{v}</p>)
							: question.state === "skipped"
								? labels.skipped
								: (question.notice ?? labels.questionExpired)}
					</div>
				</>
			)}
		</div>
	);
}

type QuestionOptions = {
	enabled?: boolean;
	messages: UIMessage[];
	active: boolean;
	sendMessage: (message: undefined, options: { body: Record<string, unknown> }) => Promise<void>;
	setMessages: (messages: UIMessage[]) => void;
	clearError: () => void;
	reload?: (signal: AbortSignal) => Promise<{ messages: UIMessage[]; running?: boolean }>;
	labels?: Labels;
};
export type QuestionState = ReturnType<typeof useQuestions>;
/** For a keyed conversation. Keep the queue closed until the server confirms the next wait or completion. */
export function useQuestions({
	enabled = true,
	messages,
	active,
	sendMessage,
	setMessages,
	clearError,
	reload,
	labels = defaults,
}: QuestionOptions) {
	const questions = useMemo(() => (enabled ? messages.flatMap(questionsOf) : []), [messages, enabled]);
	const pending = questions.find((q): q is Pending => q.state === "pending");
	const lock = useRef<AbortController | null>(null);
	const [checking, setChecking] = useState(false);
	const [failed, setFailed] = useState(false);
	const [notice, setNotice] = useState<string>();
	useEffect(
		() => () => {
			lock.current?.abort();
		},
		[],
	);
	async function submit(reply?: QuestionReply) {
		if (lock.current || active) return;
		const controller = new AbortController();
		lock.current = controller;
		setChecking(true);
		setFailed(false);
		setNotice(undefined);
		try {
			if (reply) await sendMessage(undefined, { body: { ...reply } });
			if (!reload) return;
			let history = await reload(controller.signal);
			while (history.running && !controller.signal.aborted) {
				await new Promise((resolve) => setTimeout(resolve, 750));
				if (controller.signal.aborted) return;
				history = await reload(controller.signal);
			}
			if (controller.signal.aborted) return;
			const current = history.messages.flatMap(questionsOf).find((q) => q.state === "pending");
			if (current?.state === "pending" && pending && keyOf(current) === keyOf(pending))
				setNotice(labels.questionPending);
			setMessages(history.messages);
			clearError();
		} catch {
			if (!controller.signal.aborted) setFailed(true);
		} finally {
			lock.current = null;
			if (!controller.signal.aborted) setChecking(false);
		}
	}
	const blocked = !!pending || checking || failed;
	return {
		pending,
		blocked,
		checking,
		failed,
		notice: failed ? labels.questionRetry : notice,
		reload: () => submit(),
		cards: (id: string) =>
			questions
				.filter((q) => q.messageId === id && (q.state !== "pending" || q === pending))
				.map((q) => (
					<QuestionCard
						key={q.toolCallId}
						question={q}
						labels={labels}
						disabled={active || checking || failed}
						onReply={submit}
					/>
				)),
	};
}
