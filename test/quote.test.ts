import { describe, expect, test } from "bun:test";
import { QUOTE_MAX, quoteOf, splitQuote, withQuote } from "../src/quote.ts";

describe("quotes (Responder, Citar)", () => {
	test("a quoted message splits back into its quote and its text", () => {
		expect(splitQuote(withQuote("o trecho", "minha pergunta"))).toEqual({ quote: "o trecho", body: "minha pergunta" });
		expect(splitQuote("> a\n> b\n\nc\nd")).toEqual({ quote: "a b", body: "c\nd" });
		expect(splitQuote("sem citação")).toEqual({ body: "sem citação" });
		expect(withQuote(undefined, "só o texto")).toBe("só o texto");
	});
	test("a quote is one line, cut with an ellipsis past QUOTE_MAX", () => {
		expect(quoteOf("  uma\n\nlinha  ")).toBe("uma linha");
		const long = quoteOf("x".repeat(QUOTE_MAX + 50));
		expect(long.length).toBe(QUOTE_MAX);
		expect(long.endsWith("…")).toBe(true);
	});
});
