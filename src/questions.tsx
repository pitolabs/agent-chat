"use client";
import { isToolUIPart, type UIMessage } from "ai";
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { defaultLabels, type Labels } from "./labels.ts";
import { Button } from "./ui/button.tsx";

type Choice = { label: string; description?: string; recommended?: boolean };
type Prompt = { question: string; options?: Choice[]; selectionMode?: "single_select" | "multi_select" };
type Address = { runId: string; toolCallId: string };
type Reply = { selected?: string[]; text?: string };
type Answer = string | string[];
/** `answers` replies to a form, in the order of its questions; null for one left blank. */
export type QuestionReply = Address & ({ answer: Reply } | { answers: (Reply | null)[] } | { skip: true });
/** One wait of the agent: a single question, or a form of several (`form`) answered together. */
export type Question = { questions: Prompt[]; form: boolean; messageId: string; toolCallId: string } & (
	| { state: "pending"; runId: string }
	| { state: "answered"; answers: (Answer | null)[] }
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
function promptsOf(value: unknown): Pick<Question, "questions" | "form"> | undefined {
	const list = (value as { questions?: unknown } | undefined)?.questions;
	if (list === undefined) {
		const prompt = promptOf(value);
		return prompt && { questions: [prompt], form: false };
	}
	if (!Array.isArray(list) || !list.length) return;
	const questions = list.map(promptOf);
	return questions.every((q) => q !== undefined) ? { questions, form: true } : undefined;
}
const isAnswer = (value: unknown): value is Answer =>
	typeof value === "string" || (Array.isArray(value) && value.every((v) => typeof v === "string"));
function answersOf(output: unknown, { questions, form }: Pick<Question, "questions" | "form">) {
	const { answer, answers } = (output ?? {}) as { answer?: unknown; answers?: unknown };
	if (!form) return isAnswer(answer) ? [answer] : undefined;
	if (!Array.isArray(answers) || answers.length !== questions.length) return;
	return answers.every((a) => a === null || isAnswer(a)) ? (answers as (Answer | null)[]) : undefined;
}
// Tool inputs are not waits. Results win over stale suspension events, even without a data-part id.
export function questionsOf(message: UIMessage): Question[] {
	if (message.role !== "assistant") return [];
	const byCall = new Map<string, Question>();
	const inputs = new Map<string, Pick<Question, "questions" | "form">>();
	const resumed = new Set<string>();
	for (const part of message.parts) {
		if (isToolUIPart(part) && isQuestionTool(part)) {
			const input = promptsOf(part.input);
			if (!input) continue;
			const { toolCallId } = part;
			inputs.set(toolCallId, input);
			const result = part.output as { skipped?: boolean } | undefined;
			const answers = answersOf(result, input);
			const common = { ...input, toolCallId, messageId: message.id };
			if (result?.skipped === true) byCall.set(toolCallId, { ...common, state: "skipped" });
			else if (answers) byCall.set(toolCallId, { ...common, state: "answered", answers });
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
			const input = promptsOf(data.suspendPayload);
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
type Draft = { selected: string[]; other: boolean; input: string };
const textOf = (draft: Draft) => (draft.other ? draft.input.trim() : "");
const isBlank = (draft: Draft, prompt: Prompt) =>
	!draft.selected.length && !textOf(draft) && (!draft.other || !prompt.options?.length);
function isValid(draft: Draft) {
	const text = textOf(draft);
	return draft.other ? !!text && !draft.selected.includes(text) : draft.selected.length > 0;
}
function replyOf(draft: Draft): Reply {
	const text = textOf(draft);
	return { ...(draft.selected.length ? { selected: draft.selected } : {}), ...(text ? { text } : {}) };
}
function PromptFields({
	prompt: { question, options, selectionMode },
	draft,
	labels,
	enterKeyHint,
	onChange,
}: {
	prompt: Prompt;
	draft: Draft;
	labels: Labels;
	enterKeyHint: "next" | "send";
	onChange: (draft: Draft) => void;
}) {
	const name = useId();
	const multi = selectionMode === "multi_select";
	const { selected, other, input } = draft;
	function toggle(label: string | undefined, checked: boolean) {
		if (label === undefined) onChange({ ...draft, other: checked, selected: multi ? selected : [] });
		else if (!multi) onChange({ ...draft, other: false, selected: [label] });
		else onChange({ ...draft, selected: checked ? [...selected, label] : selected.filter((s) => s !== label) });
	}
	return (
		<fieldset className="min-w-0">
			<legend className="w-full text-base font-semibold leading-snug">{question}</legend>
			{multi && <p className="mt-1 text-sm text-muted-foreground">{labels.multiple}</p>}
			<div className="mt-3 grid gap-2">
				{!!options?.length &&
					[...options, undefined].map((o, i) => (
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
								{o?.description && <span className="mt-0.5 block text-sm text-muted-foreground">{o.description}</span>}
							</span>
						</label>
					))}
				{other && (
					<input
						className="min-h-11 w-full min-w-0 rounded-xl border border-input bg-background px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring"
						aria-label={labels.answer}
						placeholder={labels.answer}
						enterKeyHint={enterKeyHint}
						value={input}
						onChange={(e) => onChange({ ...draft, input: e.target.value })}
					/>
				)}
			</div>
		</fieldset>
	);
}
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
	const form = useRef<HTMLFormElement>(null);
	const [drafts, setDrafts] = useState<Draft[]>(() =>
		q.questions.map(({ options }) => ({ selected: [], other: !options?.length, input: "" })),
	);
	const target = { runId: q.runId, toolCallId: q.toolCallId };
	// A form may leave questions blank, but not all of them and none half answered ("Outro" without its text).
	const valid = q.form
		? drafts.some(isValid) && drafts.every((d, i) => isValid(d) || isBlank(d, q.questions[i]))
		: drafts.every(isValid);
	useEffect(() => {
		if (!disabled) form.current?.querySelector<HTMLInputElement>("input:checked,input:not([type=hidden])")?.focus();
	}, [disabled]);
	// Enter picks the focused option, then moves on. Only a single question is sent from its field; a form, from its button.
	function enter(e: KeyboardEvent<HTMLFormElement>) {
		if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
		// A key held down must not run through the questions and press the button.
		if (e.repeat) return e.preventDefault();
		const field = e.target;
		if (!(field instanceof HTMLInputElement)) return;
		if (field.type === "checkbox" || (field.type === "radio" && !field.checked)) {
			e.preventDefault();
			field.click();
			return;
		}
		const group = field.closest("fieldset");
		if (!group) return;
		const other = field.type === "radio" && group.querySelector<HTMLInputElement>("input:not([type=radio])");
		if (!other && !q.form) return;
		e.preventDefault();
		if (other) return other.focus();
		const groups = [...e.currentTarget.querySelectorAll<HTMLFieldSetElement>("fieldset fieldset")];
		const next = groups[groups.indexOf(group) + 1];
		const target = next
			? (next.querySelector<HTMLElement>("input:checked") ?? next.querySelector<HTMLElement>("input"))
			: e.currentTarget.querySelector<HTMLElement>("button[type=submit]");
		target?.focus();
	}
	return (
		<form
			ref={form}
			onKeyDown={enter}
			onSubmit={(e) => {
				e.preventDefault();
				if (disabled || !valid) return;
				if (q.form) onReply({ ...target, answers: drafts.map((d) => (isValid(d) ? replyOf(d) : null)) });
				else onReply({ ...target, answer: replyOf(drafts[0]) });
			}}
		>
			<fieldset className="min-w-0" disabled={disabled}>
				<div className="grid gap-6">
					{q.questions.map((prompt, i) => (
						<PromptFields
							// biome-ignore lint/suspicious/noArrayIndexKey: the questions of one wait never change
							key={i}
							prompt={prompt}
							draft={drafts[i]}
							labels={labels}
							enterKeyHint={q.form ? "next" : "send"}
							onChange={(draft) => setDrafts((prev) => prev.map((d, at) => (at === i ? draft : d)))}
						/>
					))}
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
						{q.form ? labels.sendAnswers : labels.sendAnswer}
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
				<div className="grid gap-3">
					{question.questions.map((prompt, i) => {
						const answer = question.state === "answered" ? question.answers[i] : null;
						return (
							// biome-ignore lint/suspicious/noArrayIndexKey: the questions of one wait never change
							<div key={i}>
								<p className="font-semibold">{prompt.question}</p>
								{question.state === "answered" && (
									<div className="mt-1 whitespace-pre-wrap text-muted-foreground">
										{answer === null ? labels.unanswered : [answer].flat().map((v) => <p key={v}>{v}</p>)}
									</div>
								)}
							</div>
						);
					})}
					{question.state !== "answered" && (
						<p className="-mt-2 whitespace-pre-wrap text-muted-foreground">
							{question.state === "skipped" ? labels.skipped : (question.notice ?? labels.questionExpired)}
						</p>
					)}
				</div>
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
