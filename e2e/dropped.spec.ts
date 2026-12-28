import { expect, type Page, test } from "@playwright/test";

// The connection of a turn is lost while the server goes on with it: the answer is read from the history, and nothing
// is ever sent twice.
test.beforeEach(async ({ context }, info) => {
	await context.setExtraHTTPHeaders({ "x-playground-session": info.testId });
});
test.afterEach(async ({ request }, info) => {
	await request.delete("/api/full/session", { headers: { "x-playground-session": info.testId } });
});

const CHAT = "**/api/full/chat";
const HISTORY = "**/api/full/threads/*/messages";
const FULL = /está livre\s+nessas datas, e a resposta chegou até o fim\./;
const composer = (page: Page) => page.getByRole("textbox", { name: "Mensagem" });
const sendButton = (page: Page) => page.getByRole("button", { name: "Enviar mensagem" });
const bubbles = (page: Page) => page.locator("[data-slot=bubble-content]");
const working = (page: Page) => page.getByRole("status").filter({ hasText: "ainda está trabalhando" });
const dropped = (page: Page) => page.getByRole("alert").filter({ hasText: "pode ter concluído o pedido" });
const refresh = (page: Page) => page.getByRole("button", { name: "Atualizar conversa" });
const answer = (page: Page) => page.getByRole("region", { name: "Mensagens" });

async function send(page: Page, text: string) {
	await expect(async () => {
		await composer(page).clear();
		await composer(page).fill(text);
		await expect(sendButton(page)).toBeEnabled({ timeout: 1000 });
	}).toPass();
	await sendButton(page).click();
}

function countSent(page: Page) {
	const sent: string[] = [];
	page.on("request", (request) => {
		if (request.method() === "POST" && request.url().endsWith("/api/full/chat"))
			sent.push(request.postDataJSON().messages[0].parts.at(-1).text);
	});
	return sent;
}

for (const words of ["queda", "fim calado"])
	test(`an answer cut in the middle is completed from the history (${words})`, async ({ page }) => {
		const sent = countSent(page);
		await page.goto("/plain/?poll");
		await send(page, words);
		await expect(working(page)).toBeVisible();
		await expect(page.getByText("não conseguiu terminar")).toHaveCount(0);
		await expect(answer(page)).toContainText(FULL);
		await expect(working(page)).toHaveCount(0);
		await expect(dropped(page)).toHaveCount(0);
		await expect(composer(page)).toBeEnabled();
		expect(sent).toEqual([words]);
	});

for (const words of ["queda", "fim calado"])
	test(`an answer cut in the middle goes on live (${words})`, async ({ page }) => {
		const sent = countSent(page);
		const notices: string[] = [];
		await page.exposeFunction("noticed", (text: string) => notices.push(text));
		await page.goto("/plain/");
		await page.evaluate(() => {
			new MutationObserver(() => {
				const notice = [...document.querySelectorAll("[role=status],[role=alert]")].find((element) =>
					/ainda está trabalhando|conexão caiu/.test(element.textContent ?? ""),
				);
				if (notice) (window as unknown as { noticed(text: string): void }).noticed(notice.textContent ?? "");
			}).observe(document.body, { childList: true, subtree: true });
		});
		const followed = page.waitForResponse((response) => response.url().includes("/stream?run="));
		await send(page, words);
		expect((await followed).status()).toBe(200);
		await expect(answer(page)).toContainText(/A Unidade A está livre\s*$/);
		await expect(page.getByRole("button", { name: "Parar", exact: true })).toBeVisible();
		await expect(answer(page)).toContainText(FULL);
		await expect(answer(page).getByText("A Unidade A está")).toHaveCount(1);
		await expect(composer(page)).toBeEnabled();
		await expect(bubbles(page)).toHaveText([words]);
		expect(sent).toEqual([words]);
		expect(notices).toEqual([]);
	});

test("back in the tab, a stream that went silent is followed again while the turn runs", async ({ page }) => {
	await page.goto("/plain/");
	await send(page, "parada");
	await expect(answer(page)).toContainText("A Unidade A está");
	const followed = page.waitForResponse((response) => response.url().includes("/stream?run="));
	await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
	expect((await followed).status()).toBe(200);
	await expect(answer(page)).toContainText(FULL);
	await expect(composer(page)).toBeEnabled();
});

test("a turn that cannot be followed says it is working, and its answer comes from the history", async ({ page }) => {
	await page.route("**/api/full/threads/*/stream?*", (route) => route.fulfill({ status: 502, body: "" }));
	await page.goto("/plain/");
	await send(page, "queda");
	await expect(working(page)).toBeVisible();
	await expect(answer(page)).toContainText(FULL);
	await expect(working(page)).toHaveCount(0);
	await expect(dropped(page)).toHaveCount(0);
	await expect(composer(page)).toBeEnabled();
});

test("the history is asked again while the connection is still down", async ({ page }) => {
	await page.route(HISTORY, (route) => route.abort());
	await page.goto("/plain/");
	await send(page, "queda");
	await expect(page.getByText("A conexão caiu. Vamos tentar de novo.")).toBeVisible();
	await page.unroute(HISTORY);
	await expect(answer(page)).toContainText(FULL);
	await expect(composer(page)).toBeEnabled();
});

test("back in the tab, a stream that went silent gives way to the finished answer", async ({ page }) => {
	await page.goto("/plain/");
	await send(page, "parada");
	await expect(answer(page)).toContainText("A Unidade A está");
	await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
	await expect(answer(page)).toContainText(FULL);
	await expect(composer(page)).toBeEnabled();
	await expect(page.getByRole("button", { name: "Parar", exact: true })).toHaveCount(0);
});

test("back in the tab, a healthy stream is left alone", async ({ page }) => {
	await page.goto("/plain/");
	await send(page, "aba fechada");
	await expect(page.getByText("Abrindo o site")).toBeVisible();
	await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
	await expect(page.getByText("Pronto: a Unidade A está livre nessas datas.")).toHaveCount(1);
	await expect(composer(page)).toBeEnabled();
	await expect(working(page)).toHaveCount(0);
});

test("a request that never arrived keeps the draft after the conversation is refreshed", async ({ page }) => {
	await page.route(CHAT, (route) => route.abort());
	await page.goto("/plain/");
	await send(page, "Olá sem rede");
	await expect(dropped(page)).toBeVisible();
	await expect(page.getByRole("button", { name: "Tentar de novo" })).toHaveCount(0);
	await expect(composer(page)).toHaveValue("Olá sem rede");
	await refresh(page).click();
	await expect(dropped(page)).toHaveCount(0);
	await expect(composer(page)).toBeEnabled();
	await expect(composer(page)).toHaveValue("Olá sem rede");
	await page.unroute(CHAT);
	await sendButton(page).click();
	await expect(page.getByText("Entendi o que você pediu.")).toBeVisible();
	await expect(bubbles(page)).toHaveText(["Olá sem rede"]);
});

test("a request that arrived without the browser knowing leaves the composer on refresh", async ({ page }) => {
	await page.route(CHAT, async (route) => {
		await route.fetch();
		await route.abort();
	});
	await page.goto("/plain/");
	await send(page, "Olá que chegou");
	await expect(dropped(page)).toBeVisible();
	await refresh(page).click();
	await expect(page.getByText("Entendi o que você pediu.")).toBeVisible();
	await expect(bubbles(page)).toHaveText(["Olá que chegou"]);
	await expect(composer(page)).toHaveValue("");
	await expect(dropped(page)).toHaveCount(0);
	await expect(page).toHaveURL(/\/plain\/c\/app-[0-9a-f-]{36}$/);
});

test("a turn that left no answer keeps what is on screen and says the connection dropped", async ({ page }) => {
	await page.route(HISTORY, (route) => route.fulfill({ json: { messages: [], running: false, run: null } }));
	await page.goto("/plain/");
	await send(page, "queda");
	await expect(dropped(page)).toBeVisible();
	await expect(bubbles(page)).toHaveText(["queda"]);
	await expect(answer(page)).toContainText("A Unidade A");
	await page.unroute(HISTORY);
	await refresh(page).click();
	await expect(answer(page)).toContainText(FULL);
	await expect(dropped(page)).toHaveCount(0);
});

for (const words of ["queda devagar", "fim calado devagar"])
	test(`a queued message waits for the recovered answer and leaves once (${words})`, async ({ page }) => {
		const sent = countSent(page);
		await page.goto("/plain/?queue");
		await send(page, words);
		await expect.poll(() => sent.length).toBe(1);
		await composer(page).fill("Olá depois");
		await expect(page.getByRole("button", { name: "Parar", exact: true })).toBeVisible();
		await composer(page).press("Enter");
		await expect(composer(page)).toHaveValue("");
		await expect(page.getByText("Entendi o que você pediu.")).toBeVisible({ timeout: 30_000 });
		await expect(answer(page)).toContainText(FULL);
		await expect(bubbles(page)).toHaveText([words, "Olá depois"]);
		expect(sent).toEqual([words, "Olá depois"]);
	});

test("a real failure of the agent is still an error, without a refresh", async ({ page }) => {
	await page.goto("/plain/");
	await send(page, "erro");
	await expect(page.getByText("não conseguiu terminar a resposta")).toBeVisible();
	await expect(refresh(page)).toHaveCount(0);
	await expect(working(page)).toHaveCount(0);
});
