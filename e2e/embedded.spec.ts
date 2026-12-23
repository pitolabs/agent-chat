import { expect, type Page, test } from "@playwright/test";

// The chat embedded in a host page with its own tokens and no Tailwind preflight (/prefixed/), over a backend that only
// chats: no history, no server-side stop, no thread list.

const CHAT = "**/api/minimal/chat";
const ANSWER = "Entendi o que você pediu. Posso fazer isso agora, é só confirmar.";
const NOTE = { name: "nota.txt", mimeType: "text/plain", buffer: Buffer.from("conteúdo da nota") };

const composer = (page: Page) => page.getByRole("textbox", { name: "Mensagem" });
const sendButton = (page: Page) => page.getByRole("button", { name: "Enviar mensagem" });
const bubbles = (page: Page) => page.locator("[data-slot=bubble-content]");

async function send(page: Page, text: string) {
	await composer(page).fill(text);
	await sendButton(page).click();
}

async function attach(page: Page) {
	await page.locator("input[type=file][multiple]").setInputFiles(NOTE);
	await expect(page.getByRole("button", { name: `Remover ${NOTE.name}` })).toBeVisible();
}

/** The parts of the message a chat request carries. */
async function sentParts(page: Page, action: () => Promise<void>) {
	const [request] = await Promise.all([page.waitForRequest(CHAT), action()]);
	return request.postDataJSON().messages.at(-1).parts;
}

/** A host token as the browser computes it, to compare with computed styles. */
function token(page: Page, name: string) {
	return page.evaluate((variable) => {
		const probe = document.createElement("span");
		probe.style.color = `var(${variable})`;
		document.body.append(probe);
		const { color } = getComputedStyle(probe);
		probe.remove();
		return color;
	}, name);
}

test.beforeEach(async ({ page }) => {
	await page.goto("/prefixed/");
	await expect(composer(page)).toBeVisible();
});

test("the host's tokens color the send button and an error", async ({ page }) => {
	await composer(page).fill("erro");
	await expect(sendButton(page)).toHaveCSS("background-color", await token(page, "--ui-primary"));
	await sendButton(page).click();
	const title = page.locator("[data-slot=alert-title]").filter({ hasText: "não conseguiu terminar a resposta" });
	await expect(title).toHaveCSS("color", await token(page, "--ui-destructive"));
});

test("the reset stays inside the chat", async ({ page }) => {
	const margin = await page
		.locator("h1")
		.filter({ hasNotText: "Como posso ajudar?" })
		.evaluate((element) => {
			const { marginTop, fontSize } = getComputedStyle(element);
			return Number.parseFloat(marginTop) / Number.parseFloat(fontSize);
		});
	// The browser's own h1 margin.
	expect(margin).toBeCloseTo(0.67);
	await expect(page.locator("p").filter({ hasText: "Faltam 6 mensagens nesta conversa" })).toHaveCSS("margin", "0px");
});

test("stopping a turn keeps its bubble and says who interrupted it", async ({ page }) => {
	await send(page, "trabalhando");
	await expect(page.getByText("Em andamento")).toBeAttached();
	await page.getByRole("button", { name: "Parar", exact: true }).click();
	await expect(page.getByText("Interrompido por você")).toBeVisible();
	await expect(bubbles(page)).toHaveText(["trabalhando"]);
	await expect(composer(page)).toHaveValue("");
});

test("stopping pauses the queue until resumed", async ({ page }) => {
	await send(page, "trabalhando");
	await expect(page.getByText("Em andamento")).toBeAttached();
	await composer(page).fill("segunda");
	await composer(page).press("Enter");
	await page.getByRole("button", { name: "Parar", exact: true }).click();
	await expect(page.getByText("Interrompido por você")).toBeVisible();
	await expect(bubbles(page)).toHaveText(["trabalhando"]);
	await page.getByRole("button", { name: "Retomar" }).click();
	await expect(page.getByText(ANSWER)).toBeVisible();
	await expect(bubbles(page)).toHaveText(["trabalhando", "segunda"]);
});
test("Enter during an answer queues the message, which leaves by itself", async ({ page }) => {
	await send(page, "primeira");
	await composer(page).fill("segunda");
	await composer(page).press("Enter");
	await expect(page.getByText("1 mensagem na fila")).toBeVisible();
	await expect(page.getByRole("button", { name: "Copiar resposta" })).toHaveCount(2);
	await expect(bubbles(page)).toHaveText(["primeira", "segunda"]);
	await expect(page.getByText("1 mensagem na fila")).toHaveCount(0);
});

test("Ctrl+Enter during an answer interrupts it and sends", async ({ page }) => {
	await send(page, "trabalhando");
	await expect(page.getByText("Em andamento")).toBeAttached();
	await composer(page).fill("agora");
	await composer(page).press("Control+Enter");
	await expect(page.getByText(ANSWER)).toBeVisible();
	await expect(page.getByText("Interrompido por você")).toBeVisible();
	await expect(bubbles(page)).toHaveText(["trabalhando", "agora"]);
});

test("replying quotes the answer over the field, in the request and in the bubble", async ({ page }) => {
	await send(page, "primeira");
	await page.locator("[data-slot=message][data-align=start]").getByRole("button", { name: "Responder" }).click();
	await expect(page.locator("[data-slot=composer-quote]")).toContainText(ANSWER);
	await composer(page).fill("sobre isso");
	const parts = await sentParts(page, () => sendButton(page).click());
	expect(parts).toEqual([{ type: "text", text: `> ${ANSWER}\n\nsobre isso` }]);
	const bubble = bubbles(page).last();
	await expect(bubble.locator("[data-slot=quote]")).toHaveText(ANSWER);
	await expect(bubble).toContainText("sobre isso");
	await expect(page.locator("[data-slot=composer-quote]")).toHaveCount(0);
});

test("the sixth message ends the conversation and the host continues it", async ({ page }) => {
	for (let turn = 1; turn <= 6; turn++) {
		await send(page, `mensagem ${turn}`);
		await expect(page.getByRole("button", { name: "Copiar resposta" })).toHaveCount(turn);
	}
	await expect(composer(page)).toHaveCount(0);
	await page.getByRole("button", { name: "Continuar em nova conversa" }).click();
	await expect(page.getByText("Conversa continuada")).toBeVisible();
});

test("retrying after an error sends the same text again", async ({ page }) => {
	await send(page, "erro");
	const retry = page.getByRole("button", { name: "Tentar de novo" });
	await expect(retry).toBeVisible();
	const parts = await sentParts(page, () => retry.click());
	expect(parts).toEqual([{ type: "text", text: "erro" }]);
	await expect(bubbles(page)).toHaveText(["erro"]);
});

test("retrying a refused suggestion never sends or clears the composer's text and file", async ({ page }) => {
	await attach(page);
	await composer(page).fill("rascunho privado");
	await page.route(CHAT, (route) => route.fulfill({ status: 503 }), { times: 1 });
	await page.locator('[data-suggestion="summary"]').click();
	const parts = await sentParts(page, () => page.getByRole("button", { name: "Tentar de novo" }).click());
	expect(parts).toEqual([{ type: "text", text: "Resuma este mês" }]);
	await expect(page.getByText(ANSWER)).toBeVisible();
	await expect(composer(page)).toHaveValue("rascunho privado");
	await expect(page.getByRole("button", { name: `Remover ${NOTE.name}` })).toBeVisible();
});

test("a text file is sent as text, with times, the host's extras and its link target", async ({ page }) => {
	await attach(page);
	await composer(page).fill("link");
	const parts = await sentParts(page, () => sendButton(page).click());
	expect(parts).toEqual([
		{ type: "text", text: `Anexo: ${NOTE.name}\n${NOTE.buffer.toString()}` },
		{ type: "text", text: "link" },
	]);
	await expect(page.getByRole("link", { name: "site" })).toHaveAttribute("target", "_blank");
	await expect(page.getByText("Avaliar resposta")).toBeVisible();
	await expect(page.locator("[data-slot=message] time")).toHaveCount(2);
	// The file is a chip, not words in the bubble.
	await expect(page.locator("[data-slot=message][data-align=end] [data-slot=attachment]")).toContainText(NOTE.name);
	await expect(bubbles(page)).toHaveText(["link"]);
});

test("a busy agent gives the text and the file back, with no bubble", async ({ page }) => {
	await attach(page);
	await send(page, "ocupado");
	await expect(page.getByText(/está atendendo .+ agora/)).toBeVisible();
	await expect(composer(page)).toHaveValue("ocupado");
	await expect(page.getByRole("button", { name: `Remover ${NOTE.name}` })).toBeVisible();
	await expect(bubbles(page)).toHaveCount(0);
});
