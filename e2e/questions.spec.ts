import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// The scripted questions of playground/fake-backend.ts: "entrevista" asks a single then a multiple choice,
// "pergunta aberta" asks for free text, "formulário" asks three questions at once.

const FIRST = "Qual é o objetivo principal?";
const SECOND = "Quais áreas entram no plano?";

const composer = (page: Page) => page.getByRole("textbox", { name: "Mensagem" });
const bubbles = (page: Page) => page.locator("[data-slot=bubble-content]");
const card = (page: Page, state: "pending" | "answered" | "skipped") =>
	page.locator(`[data-slot=question][data-state=${state}]`);
const radio = (page: Page, name: string) => page.getByRole("radio", { name: new RegExp(`^${name}`) });
const checkbox = (page: Page, name: string) => page.getByRole("checkbox", { name: new RegExp(`^${name}`) });
const answerField = (page: Page) => page.getByRole("textbox", { name: "Sua resposta" });
const submit = (page: Page) => page.getByRole("button", { name: "Enviar resposta", exact: true });
const submitForm = (page: Page) => page.getByRole("button", { name: "Enviar respostas", exact: true });
const skip = (page: Page) => page.getByRole("button", { name: "Pular", exact: true });

/** Every chat POST of a page: what it sent and whether it announced support for questions. */
function chatRequests(page: Page) {
	const sent: { header: string | undefined; body: Record<string, unknown> }[] = [];
	page.on("request", (request) => {
		if (request.method() !== "POST" || !/\/api\/(full|minimal)\/chat$/.test(request.url())) return;
		sent.push({ header: request.headers()["x-agent-questions"], body: request.postDataJSON() });
	});
	return sent;
}

/** A continuation's whole body: no messages, no title. */
type Reply = { selected?: string[]; text?: string };
const continuation = (action: { answer: Reply } | { answers: (Reply | null)[] } | { skip: true }) => ({
	id: expect.stringMatching(/^app-/),
	runId: expect.any(String),
	toolCallId: expect.any(String),
	...action,
});

/** Repeated until the (hydrated) page takes the text. */
async function send(page: Page, text: string) {
	const button = page.getByRole("button", { name: "Enviar mensagem" });
	await expect(async () => {
		await composer(page).clear();
		await composer(page).fill(text);
		await expect(button).toBeEnabled({ timeout: 1000 });
	}).toPass({ timeout: 15_000 });
	await button.click();
}

async function start(page: Page, text: string) {
	await page.goto("/plain/");
	await send(page, text);
	await expect(card(page, "pending")).toBeVisible();
}

test.beforeEach(async ({ context }, info) => {
	await context.setExtraHTTPHeaders({ "x-playground-session": info.testId });
});
test.afterEach(async ({ request }, info) => {
	await request.delete("/api/full/session", { headers: { "x-playground-session": info.testId } });
});

test("a single choice, then a multiple choice with Outro, answered without new bubbles", async ({ page }) => {
	const sent = chatRequests(page);
	await start(page, "Faça uma entrevista");
	await expect(card(page, "pending")).toContainText(FIRST);
	await expect(card(page, "pending")).toContainText("Cortar despesas recorrentes sem piorar o serviço");
	// The recommendation is shown, never chosen for the person.
	await expect(radio(page, "Aumentar receita")).toHaveAccessibleName(/Recomendada/);
	await expect(radio(page, "Aumentar receita")).not.toBeChecked();
	await expect(radio(page, "Reduzir custos")).toBeEnabled();
	await expect(submit(page)).toBeDisabled();
	await expect(page.getByText("ask_user")).toHaveCount(0);

	await radio(page, "Reduzir custos").check();
	await submit(page).click();
	await expect(card(page, "pending")).toContainText(SECOND);
	await expect(card(page, "answered").getByText("Reduzir custos", { exact: true })).toBeVisible();
	await expect(checkbox(page, "Compras")).not.toBeChecked();
	await expect(submit(page)).toBeDisabled();

	await checkbox(page, "Compras").check();
	await checkbox(page, "Estoque").check();
	await checkbox(page, "Outro").check();
	// Outro without text is not an answer, even beside other choices.
	await expect(submit(page)).toBeDisabled();
	await answerField(page).fill("  Logística  ");
	await submit(page).click();

	await expect(page.getByText("Anotado: Reduzir custos · Compras, Estoque, Logística.")).toBeVisible();
	await expect(card(page, "answered")).toHaveCount(2);
	await expect(submit(page)).toHaveCount(0);
	await expect(bubbles(page)).toHaveText(["Faça uma entrevista"]);
	await expect(composer(page)).toBeEnabled();
	expect(sent.map((request) => request.header)).toEqual(["1", "1", "1"]);
	expect(sent.slice(1).map((request) => request.body)).toEqual([
		continuation({ answer: { selected: ["Reduzir custos"] } }),
		continuation({ answer: { selected: ["Compras", "Estoque"], text: "Logística" } }),
	]);

	await page.reload();
	await expect(page.getByText("Anotado: Reduzir custos · Compras, Estoque, Logística.")).toBeVisible();
	await expect(card(page, "answered")).toHaveCount(2);
	await expect(card(page, "answered").getByText("Logística", { exact: true })).toBeVisible();
	await expect(page.getByRole("radio")).toHaveCount(0);
	await expect(page.getByRole("checkbox")).toHaveCount(0);
});

test("Outro alone answers a single and a multiple choice", async ({ page }) => {
	const sent = chatRequests(page);
	await start(page, "entrevista");
	await radio(page, "Reduzir custos").check();
	await radio(page, "Outro").check();
	await expect(radio(page, "Reduzir custos")).not.toBeChecked();
	await expect(submit(page)).toBeDisabled();
	await answerField(page).fill("Abrir uma filial");
	await submit(page).click();
	await expect(card(page, "pending")).toContainText(SECOND);
	await checkbox(page, "Outro").check();
	await answerField(page).fill("Atendimento");
	await submit(page).click();

	await expect(page.getByText("Anotado: Abrir uma filial · Atendimento.")).toBeVisible();
	expect(sent.slice(1).map((request) => request.body)).toEqual([
		continuation({ answer: { text: "Abrir uma filial" } }),
		continuation({ answer: { text: "Atendimento" } }),
	]);
});

test("a form asks everything at once and is answered in one go, with blanks allowed", async ({ page }) => {
	const sent = chatRequests(page);
	await start(page, "formulário");
	await expect(card(page, "pending")).toHaveCount(1);
	await expect(card(page, "pending").getByRole("group", { name: /cadeira|comprovantes|valor/ })).toHaveCount(3);
	await expect(submitForm(page)).toBeDisabled();
	await radio(page, "1 ano").check();
	await expect(submitForm(page)).toBeEnabled();
	// "Outro" chosen and not written is half an answer.
	await checkbox(page, "Outro").check();
	await expect(submitForm(page)).toBeDisabled();
	await checkbox(page, "Outro").uncheck();
	// Enter in a field does not send a form; the button does.
	await answerField(page).fill("R$ 99,90");
	await answerField(page).press("Enter");
	await expect(card(page, "pending")).toBeVisible();
	expect(sent).toHaveLength(1);
	await submitForm(page).click();

	await expect(page.getByText("Anotado: 1 ano · sem resposta · R$ 99,90.")).toBeVisible();
	await expect(card(page, "answered")).toHaveCount(1);
	await expect(card(page, "answered")).toContainText("Sem resposta");
	expect(sent[1].body).toEqual(continuation({ answers: [{ selected: ["1 ano"] }, null, { text: "R$ 99,90" }] }));
	await page.reload();
	await expect(card(page, "answered")).toContainText("R$ 99,90");
	await expect(page.getByRole("radio")).toHaveCount(0);
});

test("a form can be skipped whole, also after a reload", async ({ page }) => {
	const sent = chatRequests(page);
	await start(page, "formulário");
	await page.reload();
	await expect(card(page, "pending")).toBeVisible();
	await skip(page).click();
	await expect(page.getByText("Anotado: sem resposta · sem resposta · sem resposta.")).toBeVisible();
	await expect(card(page, "skipped")).toHaveCount(1);
	expect(sent[1].body).toEqual(continuation({ skip: true }));
});

test("a question without options takes free text, not blanks", async ({ page }) => {
	const sent = chatRequests(page);
	await start(page, "Faça uma pergunta aberta");
	await expect(page.getByRole("radio")).toHaveCount(0);
	await expect(answerField(page)).toBeEnabled();
	await answerField(page).fill("   ");
	await expect(submit(page)).toBeDisabled();
	await answerField(page).fill("O prazo de entrega");
	await answerField(page).press("Enter");
	await expect(page.getByText("Anotado: O prazo de entrega.")).toBeVisible();
	expect(sent[1].body).toEqual(continuation({ answer: { text: "O prazo de entrega" } }));
});

test("skipping sends no answer and moves to the next question", async ({ page }) => {
	const sent = chatRequests(page);
	await start(page, "entrevista");
	// A choice made and not sent does not leave with the skip.
	await radio(page, "Reduzir custos").check();
	await skip(page).click();
	await expect(card(page, "pending")).toContainText(SECOND);
	await expect(card(page, "skipped")).toContainText("Pulada");
	await skip(page).click();

	await expect(page.getByText("Anotado: sem resposta · sem resposta.")).toBeVisible();
	await expect(card(page, "skipped")).toHaveCount(2);
	await expect(skip(page)).toHaveCount(0);
	expect(sent.slice(1).map((request) => request.body)).toEqual([
		continuation({ skip: true }),
		continuation({ skip: true }),
	]);
});

test("a pending question survives reloads, before and between answers", async ({ page }) => {
	await start(page, "entrevista");
	await expect(page).toHaveURL(/\/plain\/c\/app-[0-9a-f-]{36}$/);
	await page.reload();
	await expect(card(page, "pending")).toContainText(FIRST);
	await expect(radio(page, "Aumentar receita")).not.toBeChecked();
	await radio(page, "Reduzir custos").check();
	await submit(page).click();
	await expect(card(page, "pending")).toContainText(SECOND);

	await page.reload();
	await expect(card(page, "answered")).toContainText(FIRST);
	await expect(card(page, "pending")).toContainText(SECOND);
	await checkbox(page, "Vendas").check();
	await submit(page).click();
	await expect(page.getByText("Anotado: Reduzir custos · Vendas.")).toBeVisible();
});

test("a second tab cannot answer a question already answered; it reads the conversation again", async ({ page }) => {
	await start(page, "entrevista");
	await expect(page).toHaveURL(/\/plain\/c\/app-/);
	const other = await page.context().newPage();
	await other.goto(page.url());
	await radio(other, "Aumentar receita").check();

	await radio(page, "Reduzir custos").check();
	await submit(page).click();
	await expect(card(page, "pending")).toContainText(SECOND);

	const refused = other.waitForResponse((response) => response.url().endsWith("/api/full/chat"));
	await submit(other).click();
	expect((await refused).status()).toBe(409);
	await expect(card(other, "answered").getByText("Reduzir custos", { exact: true })).toBeVisible();
	await expect(card(other, "pending")).toContainText(SECOND);
	await checkbox(other, "Compras").check();
	await submit(other).click();
	await expect(other.getByText("Anotado: Reduzir custos · Compras.")).toBeVisible();
});

test("a lost answer is checked against the history and keeps the choice for another try", async ({ page }) => {
	const sent = chatRequests(page);
	await start(page, "entrevista");
	await radio(page, "Outro").check();
	await answerField(page).fill("Abrir uma filial");
	await page.route("**/api/full/chat", (route) => route.abort("connectionreset"), { times: 1 });
	const reread = page.waitForResponse((response) => response.url().endsWith("/messages"));
	await submit(page).click();
	expect((await reread).status()).toBe(200);

	await expect(page.getByText("A resposta não foi registrada. Tente novamente.")).toBeVisible();
	await expect(radio(page, "Outro")).toBeChecked();
	await expect(answerField(page)).toHaveValue("Abrir uma filial");
	await expect(submit(page)).toBeEnabled();
	await submit(page).click();
	await expect(card(page, "pending")).toContainText(SECOND);
	expect(sent).toHaveLength(3);
	expect(sent[2].body).toEqual(sent[1].body);
});

test("the draft, its file and the queue wait until the last question is answered", async ({ page }) => {
	const sent = chatRequests(page);
	await page.goto("/plain/?queue");
	await send(page, "entrevista devagar");
	// Written while the answer is still on its way: one message queued, another left as a draft with a file.
	await composer(page).fill("mensagem da fila");
	await composer(page).press("Enter");
	await expect(page.getByText("1 mensagem na fila")).toBeVisible();
	await composer(page).fill("rascunho");
	await page
		.locator("input[type=file][multiple]")
		.setInputFiles({ name: "plano.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF\n") });

	const kept = async () => {
		await expect(page.getByText("1 mensagem na fila")).toBeVisible();
		await expect(composer(page)).toHaveValue("rascunho");
		await expect(page.getByRole("button", { name: "Remover plano.pdf" })).toBeVisible();
		await expect(bubbles(page)).toHaveText(["entrevista devagar"]);
	};
	await expect(card(page, "pending")).toContainText(FIRST);
	await kept();
	await radio(page, "Reduzir custos").check();
	await submit(page).click();
	await expect(card(page, "pending")).toContainText(SECOND);
	await kept();
	expect(sent).toHaveLength(2);

	await checkbox(page, "Compras").check();
	await submit(page).click();
	await expect(bubbles(page)).toHaveText(["entrevista devagar", "mensagem da fila"]);
	await expect(page.getByText("Entendi o que você pediu.")).toBeVisible();
	await expect(page.getByText("1 mensagem na fila")).toHaveCount(0);
	await expect(composer(page)).toHaveValue("rascunho");
	await expect(page.getByRole("button", { name: "Remover plano.pdf" })).toBeVisible();
	expect(sent).toHaveLength(4);
});

test("both questions can be answered and skipped with the keyboard", async ({ page }) => {
	await start(page, "entrevista");
	// The question takes the focus, on its first option, without choosing it.
	await expect(radio(page, "Reduzir custos")).toBeFocused();
	await expect(radio(page, "Reduzir custos")).not.toBeChecked();
	await page.keyboard.press("Space");
	await expect(radio(page, "Reduzir custos")).toBeChecked();
	await page.keyboard.press("ArrowDown");
	await expect(radio(page, "Aumentar receita")).toBeChecked();
	await page.keyboard.press("Enter");

	await expect(checkbox(page, "Compras")).toBeFocused();
	await page.keyboard.press("Space");
	await page.keyboard.press("Tab");
	await expect(checkbox(page, "Vendas")).toBeFocused();
	await page.keyboard.press("Space");
	// Estoque, Outro, Pular.
	for (let i = 0; i < 3; i++) await page.keyboard.press("Tab");
	await expect(skip(page)).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(page.getByText("Anotado: Aumentar receita · sem resposta.")).toBeVisible();
});

test("Enter picks and moves through a form, and sends it only from the button", async ({ page }) => {
	const sent = chatRequests(page);
	await start(page, "formulário");
	await radio(page, "1 ano").check();
	await answerField(page).fill("R$ 99,90");
	const first = checkbox(page, "Recibo");
	const second = checkbox(page, "Nota fiscal");
	await first.check();
	// Every question has an answer now, and this one is still being filled in.
	await second.focus();
	await page.keyboard.press("Enter");
	await expect(second).toBeChecked();
	await radio(page, "1 ano").focus();
	await page.keyboard.press("Enter");
	await expect(first).toBeFocused();
	await answerField(page).press("Enter");
	await expect(submitForm(page)).toBeFocused();
	expect(sent).toHaveLength(1);
	await page.keyboard.press("Enter");
	await expect(card(page, "answered")).toHaveCount(1);
	expect(sent).toHaveLength(2);
	expect(sent[1].body).toEqual(
		continuation({ answers: [{ selected: ["1 ano"] }, { selected: ["Recibo", "Nota fiscal"] }, { text: "R$ 99,90" }] }),
	);
});

test("Enter on Outro opens its text, and a ticked box is not a send", async ({ page }) => {
	const sent = chatRequests(page);
	await start(page, "entrevista");
	await radio(page, "Outro").focus();
	await page.keyboard.press("Enter");
	await expect(radio(page, "Outro")).toBeChecked();
	await page.keyboard.press("Enter");
	await expect(answerField(page)).toBeFocused();
	await page.keyboard.type("Abrir uma filial");
	await page.keyboard.press("Enter");
	await expect(card(page, "pending")).toContainText(SECOND);
	await checkbox(page, "Compras").check();
	await checkbox(page, "Vendas").press("Enter");
	await expect(checkbox(page, "Vendas")).toBeChecked();
	expect(sent).toHaveLength(2);
	await submit(page).click();
	await expect(page.getByText("Anotado: Abrir uma filial · Compras, Vendas.")).toBeVisible();
});

for (const scheme of ["light", "dark"] as const) {
	test(`questions fit the screen and pass axe (${scheme})`, async ({ page }) => {
		await page.emulateMedia({ colorScheme: scheme });
		const serious = async () => {
			await page.waitForTimeout(500); // colours at rest
			const { violations } = await new AxeBuilder({ page }).analyze();
			expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
			const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
			expect(overflow).toBeLessThanOrEqual(0);
		};
		await start(page, "entrevista");
		await expect(radio(page, "Reduzir custos")).toBeEnabled();
		await serious();
		await radio(page, "Outro").check();
		await answerField(page).fill("um objetivo com um nome bem comprido ".repeat(5));
		await expect(submit(page)).toBeInViewport();
		await serious();
		await submit(page).click();
		await expect(card(page, "pending")).toContainText(SECOND);
		await expect(checkbox(page, "Compras")).toBeEnabled();
		await serious();
		await skip(page).click();
		await expect(card(page, "skipped")).toBeVisible();
		await serious();
	});
}

for (const scheme of ["light", "dark"] as const) {
	test(`a form fits the screen and passes axe (${scheme})`, async ({ page }) => {
		await page.emulateMedia({ colorScheme: scheme });
		await start(page, "formulário");
		await radio(page, "Outro").check();
		await page.waitForTimeout(500); // colours at rest
		const { violations } = await new AxeBuilder({ page }).analyze();
		expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
		const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
		expect(overflow).toBeLessThanOrEqual(0);
	});
}

test("without the feature there is no header and no question", async ({ page }) => {
	const sent = chatRequests(page);
	await page.goto("/prefixed/");
	await send(page, "entrevista");
	await expect(page.getByText("Entendi o que você pediu.")).toBeVisible();
	await expect(page.locator("[data-slot=question]")).toHaveCount(0);
	expect(sent.map((request) => request.header)).toEqual([undefined]);
});
