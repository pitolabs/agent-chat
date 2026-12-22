/** The longest passage kept: a reply quotes the start of a long message. */
export const QUOTE_MAX = 600;

/** One line of text (whitespace folded), cut at QUOTE_MAX with an ellipsis. */
export function quoteOf(text: string): string {
	const t = text.replace(/\s+/g, " ").trim();
	return t.length > QUOTE_MAX ? `${t.slice(0, QUOTE_MAX - 1).trimEnd()}…` : t;
}

/** The message sent: the quote's lines, a blank line, the text. */
export function withQuote(quote: string | undefined, text: string): string {
	if (!quote) return text;
	return `> ${quote}\n\n${text}`;
}

/** A message's leading quote and the rest; no quote when it does not start with "> ". */
export function splitQuote(text: string): { quote?: string; body: string } {
	const m = /^(?:>[^\n]*(?:\n|$))+/.exec(text);
	if (!m) return { body: text };
	const quote = m[0]
		.split("\n")
		.map((l) => l.replace(/^> ?/, ""))
		.join(" ")
		.trim();
	return { quote, body: text.slice(m[0].length).trim() };
}
