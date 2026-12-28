import { isToolUIPart, type UIMessage } from "ai";

export function textOf(message: UIMessage | undefined) {
	return (message?.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("") ?? "").trim();
}

/**
 * The history has the turn that said `text` after `before`, also when others followed it. By its words: a server may
 * give the message its own id.
 */
export function hasTurn(history: UIMessage[], before: UIMessage[], text: string) {
	const said = (messages: UIMessage[]) =>
		messages.filter((message) => message.role === "user" && textOf(message) === text.trim()).length;
	return said(history) > said(before);
}

/** The conversation up to the question being answered, to replay its answer onto: what is on screen when it has it. */
export function beforeAnswer(shown: UIMessage[], stored: UIMessage[]) {
	const upToQuestion = (messages: UIMessage[]) =>
		messages.slice(0, messages.map((message) => message.role).lastIndexOf("user") + 1);
	const local = upToQuestion(shown);
	const history = upToQuestion(stored);
	return history.length && textOf(local.at(-1)) !== textOf(history.at(-1)) ? history : local;
}

/** Both show the same answer, whatever their ids. */
export function sameAnswer(a: UIMessage | undefined, b: UIMessage | undefined) {
	const shown = (message: UIMessage | undefined) =>
		JSON.stringify([
			message?.role,
			textOf(message),
			message?.parts.flatMap((part) =>
				isToolUIPart(part) ? [part.state] : part.type.startsWith("data-") ? [part.type] : [],
			),
		]);
	return shown(a) === shown(b);
}
