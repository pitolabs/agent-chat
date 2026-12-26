import { expect, test } from "bun:test";
import type { UIMessage } from "ai";
import { hasTurn, sameAnswer } from "../src/recovery.ts";

let id = 0;
const says = (role: "user" | "assistant", text: string): UIMessage => ({
	id: `m${++id}`,
	role,
	parts: [{ type: "text", text }],
});
const before = [says("user", "sim"), says("assistant", "Certo.")];

test("a turn is found by its words, not by its id", () => {
	expect(hasTurn([...before, says("user", "e agora?")], before, " e agora? ")).toBe(true);
	expect(hasTurn(before, before, "e agora?")).toBe(false);
	expect(hasTurn([], [], "")).toBe(false);
});

test("a turn is found after the conversation went on elsewhere", () => {
	const history = [...before, says("user", "e agora?"), says("assistant", "Feito."), says("user", "obrigado")];
	expect(hasTurn(history, before, "e agora?")).toBe(true);
});

test("the same answer has the same text and the same questions", () => {
	const answer = says("assistant", "Certo.");
	expect(sameAnswer(answer, says("assistant", "Certo."))).toBe(true);
	expect(sameAnswer(answer, says("assistant", "Certo"))).toBe(false);
	const asking: UIMessage = { ...answer, parts: [...answer.parts, { type: "data-tool-call-suspended", data: {} }] };
	expect(sameAnswer(asking, answer)).toBe(false);
});

test("the same words twice in a row need one more message", () => {
	expect(hasTurn(before, before, "sim")).toBe(false);
	expect(hasTurn([...before, says("user", "sim")], before, "sim")).toBe(true);
});
