import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// A stream outlives the tab. Share a backend between tabs, never across tests.
test.beforeEach(async ({ context }, info) => {
	await context.setExtraHTTPHeaders({ "x-playground-session": info.testId });
});
test.afterEach(async ({ request }, info) => {
	await request.delete("/api/full/session", { headers: { "x-playground-session": info.testId } });
});
const PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
	"base64",
);
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

const composer = (page: Page) => page.getByRole("textbox", { name: "Mensagem" });

/**
 * Types a message and sends it. The page may not be hydrated yet (React would then reset what was typed): the typing
 * is repeated until the send button, which depends on React's state, is enabled.
 */
async function send(page: Page, text: string) {
	const button = page.getByRole("button", { name: "Enviar mensagem" });
	await expect(async () => {
		// Clear first: filling the value the field already holds fires no input event, and an unhydrated page loses it.
		await composer(page).clear();
		await composer(page).fill(text);
		await expect(button).toBeEnabled({ timeout: 1000 });
	}).toPass({ timeout: 15_000 });
	await button.click();
}

type TestFile = { name: string; mimeType: string; buffer: Buffer };

/** Attaches files through the picker; like send(), repeated until the (hydrated) page has taken them. */
async function attach(page: Page, files: TestFile[]) {
	await expect(async () => {
		await page.locator("input[type=file][multiple]").setInputFiles(files);
		await expect(page.getByRole("button", { name: `Remover ${files[0].name}` })).toBeVisible({ timeout: 1000 });
	}).toPass({ timeout: 15_000 });
}

/** The conversation list: always there on a desktop, a sheet behind the header button under 768 px. */
async function openSidebar(page: Page) {
	// The toggle says whether the list is open (its state, not what is still on screen while a sheet slides away).
	// (Until it has measured the screen, the page reports the desktop's state: repeat until the list really is there.)
	const toggle = page.locator("[data-sidebar=trigger]");
	await expect(async () => {
		if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
		await expect(page.getByRole("link", { name: "Nova conversa" })).toBeVisible({ timeout: 1500 });
	}).toPass({ timeout: 15_000 });
	await expect(toggle).toHaveAttribute("aria-expanded", "true");
	await expect(
		page.locator("[data-slot=sheet-content][data-starting-style], [data-slot=sheet-content][data-ending-style]"),
	).toHaveCount(0);
	await expect(page.getByRole("link", { name: "Nova conversa" })).toBeVisible();
	return page;
}

async function noSideScroll(page: Page) {
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	expect(overflow).toBeLessThanOrEqual(0);
}

test("empty state, a streamed answer, and the thread in the list", async ({ page }, testInfo) => {
	const words = `Olá Assistente, teste de stream ${testInfo.project.name}`;
	await page.goto("/plain/");
	await expect(page.getByRole("heading", { name: "Como posso ajudar?" })).toBeVisible();
	for (const name of [
		"Registrar uma nota fiscal",
		"Cotar uma estadia",
		"O que compramos este mês?",
		"Encontrar um documento",
	]) {
		await expect(page.getByRole("button", { name })).toBeVisible();
	}
	await noSideScroll(page);

	// A suggestion fills the composer and focuses it.
	// (a click before hydration does nothing: try again until it takes)
	await expect(async () => {
		await page.getByRole("button", { name: /Cotar uma estadia/ }).click();
		await expect(composer(page)).toHaveValue("Quanto fica de DD/MM a DD/MM para 2 adultos, sem pet?", {
			timeout: 1000,
		});
	}).toPass();
	await expect(composer(page)).toBeFocused();

	await send(page, words);
	await expect(page.getByText("Entendi o que você pediu.")).toBeVisible();
	await expect(page).toHaveURL(/\/plain\/c\/app-[0-9a-f-]{36}$/);

	const list = await openSidebar(page);
	await expect(list.getByRole("link", { name: words })).toBeVisible();
	await noSideScroll(page);
});

test("rename, find an archived title without accents, restore and cancel deletion", async ({ page }) => {
	await page.goto("/plain/");
	await send(page, "Resumo da semana");
	await expect(page.getByText("Entendi o que você pediu.")).toBeVisible();
	await openSidebar(page);
	await page.getByRole("button", { name: "Opções: Resumo da semana" }).click();
	await page.getByRole("menuitem", { name: "Renomear" }).click();
	const title = page.getByRole("textbox", { name: "Renomear conversa" });
	await title.fill("   ");
	await expect(page.getByRole("button", { name: "Salvar" })).toBeDisabled();
	await title.fill("Reunião mensal");
	await title.press("Enter");
	const options = page.getByRole("button", { name: "Opções: Reunião mensal" });
	await options.click();
	await page.getByRole("menuitem", { name: "Arquivar" }).click();
	await expect(page.getByText("Arquivadas (1)")).toBeVisible();
	await page.getByRole("link", { name: "Nova conversa" }).click();
	await page.reload();
	await expect(composer(page)).toBeVisible();
	await page.keyboard.press("Control+k");
	const search = page.getByRole("searchbox", { name: "Buscar conversas" });
	await expect(search).toBeFocused();
	await search.fill("outra");
	await expect(page.getByText("Nenhuma conversa encontrada.")).toBeVisible();
	await search.fill("REUNIAO");
	await options.click();
	await page.getByRole("menuitem", { name: "Desarquivar" }).click();
	await expect(page.getByText("Arquivadas (1)")).toHaveCount(0);
	await options.click();
	await page.getByRole("menuitem", { name: "Excluir" }).click();
	await page.getByRole("button", { name: "Cancelar" }).click();
	await page.getByRole("link", { name: "Reunião mensal" }).click();
	await expect(page.getByText("Entendi o que você pediu.")).toBeVisible();
});
test("only file drags show the hint, across targets until exit or drop", async ({ page }) => {
	await page.goto("/plain/");
	const heading = page.getByRole("heading", { name: "Como posso ajudar?" });
	const hint = page.getByText("Solte os arquivos para anexar");
	const text = await page.evaluateHandle(() => {
		const data = new DataTransfer();
		data.setData("text/plain", "texto");
		return data;
	});
	await heading.dispatchEvent("dragenter", { dataTransfer: text });
	await heading.dispatchEvent("dragover", { dataTransfer: text });
	await expect(hint).toBeHidden();
	await heading.dispatchEvent("dragleave", { dataTransfer: text });

	const dataTransfer = await page.evaluateHandle(() => {
		const data = new DataTransfer();
		data.items.add(new File(["%PDF-1.4"], "recibo.pdf", { type: "application/pdf" }));
		return data;
	});
	await heading.dispatchEvent("dragenter", { dataTransfer });
	await expect(hint).toBeVisible();
	await composer(page).dispatchEvent("dragenter", { dataTransfer });
	await heading.dispatchEvent("dragleave", { dataTransfer });
	await expect(hint).toBeVisible();
	await composer(page).dispatchEvent("dragleave", { dataTransfer });
	await expect(hint).toBeHidden();
	await expect(page.getByTestId("draft-attachments")).toHaveCount(0);

	// Cancelling a drag from outside the browser can just stop the events.
	await heading.dispatchEvent("dragenter", { dataTransfer });
	await expect(hint).toBeVisible();
	await expect(hint).toBeHidden();

	await heading.dispatchEvent("dragenter", { dataTransfer });
	await heading.dispatchEvent("dragover", { dataTransfer });
	await expect(hint).toBeVisible();
	await heading.dispatchEvent("drop", { dataTransfer });
	await expect(hint).toBeHidden();
	await expect(page.getByRole("button", { name: "Remover recibo.pdf" })).toBeVisible();
});

test("a nota with a PNG and a PDF: chips, three tool lines, the confirmation; history; delete", async ({ page }) => {
	await page.goto("/plain/");
	await attach(page, [
		{ name: "nota.png", mimeType: "image/png", buffer: PNG },
		{ name: "nota.pdf", mimeType: "application/pdf", buffer: PDF },
	]);
	await expect(page.getByRole("button", { name: "Remover nota.png" })).toBeVisible();
	await expect(page.getByRole("button", { name: "Remover nota.pdf" })).toBeVisible();
	await send(page, "Registre esta nota fiscal e-2e");

	await expect(page.getByText("Vendo os arquivos recebidos")).toBeVisible();
	await expect(page.getByText(/^Arquivando o documento · documents\/notas-fiscais/)).toBeVisible();
	await expect(page.getByText("Gravando na base")).toBeVisible();
	await expect(page.getByText(/Nota registrada: Casa de Materiais/)).toBeVisible();
	await expect(page.getByText("nota.png")).toBeVisible();
	await expect(page.getByText("nota.pdf")).toBeVisible();
	await noSideScroll(page);

	// A finished line opens to its input and output, in a code block.
	await page.getByRole("button", { name: /Vendo os arquivos recebidos/ }).click();
	await expect(page.getByText("Saída", { exact: true }).first()).toBeVisible();

	// Reopen from the list: the history comes from the API (attachments by name; their bytes are not sent back).
	const list = await openSidebar(page);
	await list.getByRole("link", { name: /Registre esta nota fiscal e-2e/ }).click();
	await page.reload();
	await expect(page.getByText(/Nota registrada: Casa de Materiais/)).toBeVisible();
	await expect(page.getByText("nota.pdf")).toBeVisible();
	await expect(page.getByText("Arquivando o documento", { exact: false })).toBeVisible();

	// Delete it.
	const again = await openSidebar(page);
	await again.getByRole("button", { name: /Opções: Registre esta nota fiscal e-2e/ }).click();
	await page.getByRole("menuitem", { name: "Excluir" }).click();
	await expect(page.getByText("Esta ação não pode ser desfeita.")).toBeVisible();
	await page.getByRole("button", { name: "Excluir", exact: true }).click();
	await expect(page).toHaveURL(/\/$/);
	const after = await openSidebar(page);
	await expect(after.getByRole("link", { name: /Registre esta nota fiscal e-2e/ })).toHaveCount(0);
});

test("a long answer with a table stays inside the screen", async ({ page }) => {
	await page.goto("/plain/");
	await send(page, "Quanto fica a Unidade A de 10 a 13 de janeiro? e-2e");
	await expect(page.getByText("Abrindo o site")).toBeVisible();
	await expect(page.getByRole("table").first()).toBeVisible();
	await expect(page.getByText("Se quiser, cotamos outra data")).toBeVisible();
	await noSideScroll(page);
	await expect(composer(page)).toBeVisible();
	await expect(composer(page)).toBeInViewport();
});

test("a busy Assistente says who is being served", async ({ page }) => {
	await page.goto("/plain/");
	await send(page, "Assistente está ocupado?");
	await expect(page.getByText(/Assistente está atendendo .+ agora\. Tente de novo em instantes\./)).toBeVisible();
});

test("a busy refusal gives the draft back: text, files, no bubble, no thread URL", async ({ page }) => {
	await page.goto("/plain/");
	await attach(page, [{ name: "nota.png", mimeType: "image/png", buffer: PNG }]);
	await send(page, "Assistente está ocupado? rascunho e-2e");
	await expect(page.getByText(/Assistente está atendendo .+ agora\./)).toBeVisible();
	await expect(composer(page)).toHaveValue("Assistente está ocupado? rascunho e-2e");
	await expect(composer(page)).toBeEnabled();
	await expect(page.getByRole("button", { name: "Remover nota.png" })).toBeVisible();
	await expect(page.locator("[data-slot=bubble-content]")).toHaveCount(0);
	await expect(page.getByRole("heading", { name: "Como posso ajudar?" })).toBeVisible();
	await expect(page).toHaveURL(/\/$/);

	// The restored draft is editable, and goes through once the Assistente is free.
	await composer(page).fill("Registre esta nota fiscal depois do aviso e-2e");
	await page.getByRole("button", { name: "Enviar mensagem" }).click();
	await expect(page.getByText(/Nota registrada: Casa de Materiais/)).toBeVisible();
	await expect(page.getByText("nota.png")).toBeVisible();
	await expect(page).toHaveURL(/\/plain\/c\/app-[0-9a-f-]{36}$/);
});

test("Parar pressed before the turn is accepted still stops the server run", async ({ page }) => {
	// The request reaches the server late: for a moment the turn is only "being sent".
	await page.route("**/api/full/chat", async (route) => {
		await new Promise((resolve) => setTimeout(resolve, 1500));
		await route.continue();
	});
	const events: string[] = [];
	page.on("response", (response) => {
		if (response.url().endsWith("/api/full/chat")) events.push("accepted");
	});
	page.on("request", (request) => {
		if (request.url().endsWith("/stop")) events.push("stop");
	});
	await page.goto("/plain/");
	await send(page, "Quanto fica a Unidade A? parar cedo e-2e");
	await page.getByRole("button", { name: "Parar", exact: true }).click();
	await expect(page.getByRole("button", { name: "Parando…" })).toBeDisabled();
	await expect(composer(page)).toBeDisabled();
	const stop = await page.waitForResponse((response) =>
		/\/api\/full\/threads\/app-[0-9a-f-]{36}\/stop$/.test(response.url()),
	);
	expect(await stop.json()).toEqual({ stopped: true });
	expect(events).toEqual(["accepted", "stop"]);

	// The composer opens again only when the server run is over; then the next turn is accepted.
	await expect(composer(page)).toBeEnabled();
	await send(page, "Olá de novo e-2e");
	await expect(page.getByText("Entendi o que você pediu.")).toBeVisible();
});

test("Parar during the answer stops the run and keeps what was said", async ({ page }) => {
	await page.goto("/plain/");
	await send(page, "Quanto fica a Unidade A? parar no meio e-2e");
	await expect(page.getByText("Abrindo o site")).toBeVisible();
	const stopped = page.waitForResponse((response) => response.url().endsWith("/stop"));
	await page.getByRole("button", { name: "Parar", exact: true }).click();
	expect(await (await stopped).json()).toEqual({ stopped: true });
	await expect(composer(page)).toBeEnabled();
	await expect(page.getByText("Se quiser, cotamos outra data")).toHaveCount(0);
});

test("a new turn in a restored conversation keeps the view on the new answer", async ({ page }) => {
	await page.goto("/plain/");
	await send(page, "Quanto fica a Unidade A? âncora e-2e");
	await expect(page.getByText("Se quiser, cotamos outra data")).toBeVisible();
	await page.reload();
	await expect(page.getByText("Se quiser, cotamos outra data")).toBeVisible();
	await send(page, "Olá, e agora? âncora e-2e");
	await expect(page.getByText("Entendi o que você pediu.")).toBeInViewport();
	await expect(page.getByText("Olá, e agora? âncora e-2e").first()).toBeInViewport();
});

test("two attachments never scroll sideways in the composer", async ({ page }) => {
	await page.goto("/plain/");
	await attach(page, [
		{ name: "nota-fiscal-casa-de-materiais-1042.png", mimeType: "image/png", buffer: PNG },
		{ name: "cupom-fiscal-mercado-local-2217.pdf", mimeType: "application/pdf", buffer: PDF },
	]);
	const tray = page.getByTestId("draft-attachments");
	await expect(tray.getByRole("listitem")).toHaveCount(2);
	const width = page.viewportSize()?.width ?? 0;
	const boxes = await tray
		.getByRole("listitem")
		.evaluateAll((items) => items.map((item) => item.getBoundingClientRect()));
	const trayBox = await tray.boundingBox();
	for (const box of boxes) {
		expect(box.right).toBeLessThanOrEqual((trayBox?.x ?? 0) + (trayBox?.width ?? 0) + 1);
		expect(box.right).toBeLessThanOrEqual(width);
	}
	const scrollers = await page.getByTestId("composer").evaluate(
		(root) =>
			[root, ...root.querySelectorAll("*")].filter((node) => {
				const { overflowX } = getComputedStyle(node);
				return (overflowX === "auto" || overflowX === "scroll") && node.scrollWidth > node.clientWidth + 1;
			}).length,
	);
	expect(scrollers).toBe(0);
	await noSideScroll(page);
	await expect(composer(page)).toBeInViewport();
});

test("a shortcut leaves the draft alone, also when the server refuses it", async ({ page }) => {
	await page.goto("/plain/");
	await attach(page, [{ name: "rascunho.png", mimeType: "image/png", buffer: PNG }]);
	await composer(page).fill("rascunho da nota, ainda não enviado");

	// Refused (busy): only the shortcut's own bubble goes; the draft is as it was.
	await page.route("**/api/full/chat", (route) =>
		route.fulfill({ status: 409, contentType: "application/json", body: '{"error":"busy","by":"Equipe"}' }),
	);
	await page.getByRole("button", { name: /O que compramos este mês\?/ }).click();
	await expect(page.getByText("Assistente está atendendo Equipe agora. Tente de novo em instantes.")).toBeVisible();
	await expect(page.locator("[data-slot=bubble-content]")).toHaveCount(0);
	await expect(page.getByRole("heading", { name: "Como posso ajudar?" })).toBeVisible();
	await expect(composer(page)).toHaveValue("rascunho da nota, ainda não enviado");
	await expect(page.getByRole("button", { name: "Remover rascunho.png" })).toBeVisible();
	await expect(page).toHaveURL(/\/$/);

	// Accepted: the answer comes, the draft is still there, unsent.
	await page.unroute("**/api/full/chat");
	await page.getByRole("button", { name: /O que compramos este mês\?/ }).click();
	await expect(page.getByRole("table")).toBeVisible();
	// (the answer's last words: the next test must not meet a Assistente that is still busy)
	await expect(page.getByText("está pendente.")).toBeVisible();
	await expect(composer(page)).toHaveValue("rascunho da nota, ainda não enviado");
	await expect(page.getByRole("button", { name: "Remover rascunho.png" })).toBeVisible();
	await expect(page.getByText("rascunho.png")).toHaveCount(1);
});

test("Parar while the server holds the turn but has shown nothing still stops it", async ({ page }) => {
	await page.goto("/plain/");
	const accepted = page.waitForResponse((response) => response.url().endsWith("/api/full/chat"));
	await send(page, "Assistente está travado? e-2e");
	expect((await accepted).status()).toBe(200);
	// The stream said "start" and nothing else: no text, no tool part, the chat is still "submitted".
	await expect(page.getByText("Pensando")).toBeVisible();
	// The stop is held by the test until it releases it: "Parando…" and the shut composer last as long as it takes.
	const release = Promise.withResolvers<void>();
	await page.route("**/api/full/threads/*/stop", async (route) => {
		await release.promise;
		await route.continue();
	});
	const stopped = page.waitForResponse((response) => response.url().endsWith("/stop"));
	await page.getByRole("button", { name: "Parar", exact: true }).click();
	await expect(page.getByRole("button", { name: "Parando…" })).toBeDisabled();
	await expect(composer(page)).toBeDisabled();
	release.resolve();
	expect(await (await stopped).json()).toEqual({ stopped: true });
	await expect(composer(page)).toBeEnabled();
	await send(page, "Olá depois de parar e-2e");
	await expect(page.getByText("Entendi o que você pediu.")).toBeVisible();
});

test("a late stop never reaches the next turn: sending waits until the stop has settled", async ({ page }) => {
	await page.goto("/plain/");
	// The stop is held back until the turn it was meant for has ended on its own.
	const release = Promise.withResolvers<void>();
	await page.route("**/api/full/threads/*/stop", async (route) => {
		await release.promise;
		await route.continue();
	});
	await send(page, "Olá, vou parar tarde e-2e");
	await page.getByRole("button", { name: "Parar", exact: true }).click();
	await expect(page.getByText("Entendi o que você pediu.")).toBeVisible();
	// The answer is complete (its copy button only shows once the stream has ended): the run is over...
	await expect(page.getByRole("button", { name: "Copiar resposta" })).toBeVisible();
	// ...and the stop is still on its way: the button says so, and nothing can be sent yet.
	await expect(page.getByRole("button", { name: "Parando…" })).toBeDisabled();
	await expect(page.getByRole("button", { name: "Enviar mensagem" })).toHaveCount(0);
	await expect(composer(page)).toBeDisabled();
	const stopped = page.waitForResponse((response) => response.url().endsWith("/stop"));
	release.resolve();
	expect(await (await stopped).json()).toEqual({ stopped: false });
	await expect(composer(page)).toBeEnabled();
	// The next turn runs to its end: the late stop did not touch it.
	await send(page, "Segunda pergunta e-2e");
	await expect(page.getByText("Entendi o que você pediu.")).toHaveCount(2);
});

test("the 11-column purchases table needs no sideways scrolling", async ({ page }) => {
	await page.goto("/plain/");
	await send(page, "O que compramos este mês? tabela e-2e");
	const table = page.getByRole("table");
	await expect(table).toBeVisible();
	await expect(page.getByText("O reembolso de R$ 312,50")).toBeVisible();
	// Every column's heading is printed with its value, whatever the width.
	for (const heading of [
		"Data",
		"Fornecedor",
		"CNPJ/CPF",
		"Nota",
		"Itens",
		"Categoria",
		"Casa",
		"Total (R$)",
		"Pago por",
		"Reembolso",
		"Documento",
	]) {
		await expect(page.locator(`td[data-label="${heading}"]`).first()).toBeAttached();
	}
	await expect(page.getByText("Casa de Materiais").first()).toBeVisible();
	await expect(page.getByText("12.345.678/0001-90")).toBeVisible();
	const box = await page.evaluate(() => {
		const region = document.querySelector("table")?.parentElement as HTMLElement;
		const cells = [...document.querySelectorAll("tbody td")] as HTMLElement[];
		return {
			scrolls: region.scrollWidth > region.clientWidth + 1,
			focusable: region.tabIndex >= 0,
			stacked: getComputedStyle(document.querySelector("tbody tr") as HTMLElement).display === "block",
			cellsInside: cells.every(
				(cell) => cell.getBoundingClientRect().right <= region.getBoundingClientRect().right + 1,
			),
		};
	});
	expect(box).toEqual({ scrolls: false, focusable: false, stacked: true, cellsInside: true });
	// A value's inline Markdown stays together beside its label: one grid item per cell ("**Casa** de Materiais", a link).
	const supplier = page.locator('td[data-label="Fornecedor"]').first();
	await expect(supplier.locator("> *")).toHaveCount(1);
	await expect(supplier).toContainText("Casa de Materiais");
	await expect(supplier.locator("strong")).toHaveText("Casa");
	const items = page.locator('td[data-label="Itens"]').first();
	await expect(items.locator("> *")).toHaveCount(1);
	await expect(items.getByRole("link", { name: "catálogo" })).toHaveAttribute("href", "https://example.com/catalogo");
	const valueBox = await supplier.locator("> span").boundingBox();
	const cellBox = await supplier.boundingBox();
	expect(valueBox && cellBox && valueBox.x > cellBox.x + cellBox.width * 0.3).toBe(true);
	await noSideScroll(page);
	await expect(composer(page)).toBeInViewport();
});

test("the collapsed desktop sidebar is out of the keyboard order", async ({ page }, testInfo) => {
	test.skip(testInfo.project.name !== "desktop", "the sidebar is a sheet on a phone");
	await page.goto("/plain/");
	await send(page, "Olá, teclado e-2e");
	await expect(page.getByText("Entendi o que você pediu.")).toBeVisible();
	await page.getByRole("button", { name: "Conversas" }).click();
	await expect(page.locator("[data-slot=sidebar-container]")).toHaveAttribute("inert", "");
	await page.waitForTimeout(400);
	const focusIsVisible = () =>
		page.evaluate(() => {
			const element = document.activeElement as HTMLElement | null;
			// the browser's own chrome, and Next's dev tools badge (a shadow-DOM host, development only)
			if (!element || element === document.body || element.tagName === "NEXTJS-PORTAL") return "ok";
			const box = element.getBoundingClientRect();
			const visible =
				box.width > 0 && box.right > 0 && box.left < innerWidth && !element.closest("[data-slot=sidebar-container]");
			return visible
				? "ok"
				: `${element.tagName} ${element.getAttribute("aria-label") ?? element.textContent?.slice(0, 30)} at ${Math.round(box.left)},${Math.round(box.width)}`;
		});
	for (const key of ["Tab", "Shift+Tab"]) {
		for (let i = 0; i < 10; i++) {
			await page.keyboard.press(key);
			expect(await focusIsVisible()).toBe("ok");
		}
	}
	// Open again: its controls are reachable.
	await page.getByRole("button", { name: "Conversas" }).click();
	await expect(page.locator("[data-slot=sidebar-container]")).not.toHaveAttribute("inert", "");
	await page.getByRole("link", { name: "Nova conversa" }).focus();
	await expect(page.getByRole("link", { name: "Nova conversa" })).toBeFocused();
});

test("the composer does not move when a running conversation loads", async ({ page }, testInfo) => {
	const words = `carregando ${testInfo.project.name} e-2e`;
	// Someone (another tab) has a turn running; this tab opens that conversation, its history arriving late (the fake
	// answers the history of a thread titled "carregando" after 2.5 s).
	const other = await page.context().newPage();
	await other.goto("/plain/");
	await send(other, `Assistente está trabalhando? ${words}`);
	await expect(other.getByText("Abrindo o site")).toBeVisible();

	try {
		await page.goto("/plain/");
		await openSidebar(page);
		const link = page.getByRole("link", { name: words });
		await expect(link).toBeVisible();
		await link.click();
		const skeleton = page.getByRole("status", { name: "Carregando conversa" });
		await expect(skeleton).toBeVisible();
		const before = await skeleton.locator("> div:last-child").boundingBox();
		await expect(page.getByText("Abrindo o site")).toBeVisible();
		const after = await page.getByTestId("composer").boundingBox();
		expect(after).toEqual(before);
	} finally {
		// Let the run end (from the tab that has it) before the next test.
		await other.getByRole("button", { name: "Parar", exact: true }).click();
		await expect(composer(other)).toBeEnabled();
	}
});

test("a long URL in the expanded tool input wraps inside its pane", async ({ page }) => {
	await page.goto("/plain/");
	await send(page, "Quanto fica a Unidade A? entrada e-2e");
	await expect(page.getByText("Se quiser, cotamos outra data")).toBeVisible();
	await page.getByRole("button", { name: /Abrindo o site/ }).click();
	const pane = page.locator("[data-slot=code-block-content]").first();
	await expect(pane).toContainText("example.com/rooms/");
	const widths = await pane.evaluate((element) => ({ scroll: element.scrollWidth, client: element.clientWidth }));
	expect(widths.scroll).toBeLessThanOrEqual(widths.client);
	await noSideScroll(page);
});

test("a running notice is a row of its own: a focused transcript control is not covered", async ({
	page,
}, testInfo) => {
	const words = `coberto ${testInfo.project.name} e-2e`;
	// A conversation with a finished tool line (a control in the transcript), whose next turn is still running.
	const other = await page.context().newPage();
	await other.goto("/plain/");
	await send(other, `Quanto fica a Unidade A? ${words}`);
	await expect(other.getByText("Se quiser, cotamos outra data")).toBeVisible();
	await expect(composer(other)).toBeEnabled();
	await send(other, "Assistente está trabalhando? de novo");
	await expect(other.getByText("Abrindo o site")).toHaveCount(2);
	try {
		await page.goto("/plain/?poll");
		await openSidebar(page);
		await page.getByRole("link", { name: `Quanto fica a Unidade A? ${words}` }).click();
		await expect(page.getByText("Assistente ainda está trabalhando nesta conversa…")).toBeVisible();
		// (on a phone the conversation list is a sheet: it has closed once the link was followed)
		await expect(page.getByRole("dialog")).toHaveCount(0);
		const line = page.getByRole("button", { name: /Abrindo o site/ }).first();
		await expect(line).toBeVisible();
		await line.evaluate((element) => element.scrollIntoView({ block: "start" }));
		await line.focus({ timeout: 5000 });
		await expect(line).toBeFocused();
		// What is on top at the control's centre: the control itself or something inside it, else the thing covering it.
		const coveredBy = await line.evaluate((element) => {
			const box = element.getBoundingClientRect();
			const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
			if (top && (top === element || element.contains(top))) return null;
			return `${top?.tagName} ${top?.getAttribute("data-slot") ?? top?.className} at y=${Math.round(box.y)} h=${Math.round(box.height)}`;
		});
		expect(coveredBy).toBeNull();
	} finally {
		await other.getByRole("button", { name: "Parar", exact: true }).click();
		await expect(composer(other)).toBeEnabled();
	}
});

test("collapsing the sidebar closes an open row menu and moves focus to the toggle", async ({ page }, testInfo) => {
	test.skip(testInfo.project.name !== "desktop", "the sidebar is a sheet on a phone");
	await page.goto("/plain/");
	await send(page, "Olá, menu e-2e");
	await expect(page.getByText("Entendi o que você pediu.")).toBeVisible();
	await page.getByRole("button", { name: /Opções: Olá, menu e-2e/ }).click();
	await expect(page.getByRole("menuitem", { name: "Excluir" })).toBeVisible();
	await page.getByRole("menuitem", { name: "Excluir" }).focus();
	await page.keyboard.press("Control+b");
	await expect(page.getByRole("menuitem", { name: "Excluir" })).toHaveCount(0);
	await expect(page.getByRole("button", { name: "Conversas" })).toBeFocused();
	// Reopened: the menu is as it was.
	await page.keyboard.press("Control+b");
	await expect(page.getByRole("link", { name: "Nova conversa" })).toBeVisible();
});

test("a stop held back across leaving and reopening the conversation never reaches the next turn", async ({
	page,
}, testInfo) => {
	const words = `Olá, parar e voltar ${testInfo.project.name} e-2e`;
	await page.goto("/plain/");
	const release = Promise.withResolvers<void>();
	await page.route("**/api/full/threads/*/stop", async (route) => {
		await release.promise;
		await route.continue();
	});
	await send(page, words);
	await page.getByRole("button", { name: "Parar", exact: true }).click();
	await expect(page.getByRole("button", { name: "Copiar resposta" })).toBeVisible();
	// Leave the conversation (its Chat is gone, the stop is still on its way) and come back.
	await openSidebar(page);
	await page.getByRole("link", { name: "Nova conversa" }).click();
	await expect(page.getByRole("heading", { name: "Como posso ajudar?" })).toBeVisible();
	await openSidebar(page);
	await page.getByRole("link", { name: words }).click();
	await expect(page.getByRole("button", { name: "Copiar resposta" })).toBeVisible();
	await send(page, "Quanto fica a Unidade A? depois da volta e-2e");
	await expect(page.getByText("Abrindo o site").last()).toBeVisible();
	// The old stop arrives now, while the new turn runs: it names the old run, so it stops nothing.
	const stopped = page.waitForResponse((response) => response.url().endsWith("/stop"));
	release.resolve();
	expect(await (await stopped).json()).toEqual({ stopped: false });
	await expect(page.getByText("Se quiser, cotamos outra data")).toBeVisible();
});

test("a tab closed mid-turn: the reopened conversation shows the answer without sending again", async ({
	page,
}, testInfo) => {
	const words = `aba fechada ${testInfo.project.name} e-2e`;
	const first = await page.context().newPage();
	await first.goto("/plain/");
	await send(first, words);
	await expect(first.getByText("Abrindo o site")).toBeVisible();
	await first.close();

	let sent = 0;
	page.on("request", (request) => {
		if (request.method() === "POST" && new URL(request.url()).pathname === "/api/full/chat") sent++;
	});
	await page.goto("/plain/");
	await openSidebar(page);
	await page.getByRole("link", { name: words }).click();
	// Live at once: the question, and the tool that is running.
	await expect(page.locator("[data-slot=bubble-content]")).toHaveText([words]);
	await expect(page.getByText("Abrindo o site")).toBeVisible();
	await expect(page.getByRole("status").filter({ hasText: "ainda está trabalhando" })).toHaveCount(0);
	await expect(page.getByText("Pronto: a Unidade A está livre nessas datas.")).toBeVisible({ timeout: 15_000 });
	await expect(page.getByRole("status").filter({ hasText: "ainda está trabalhando" })).toHaveCount(0);
	await expect(composer(page)).toBeEnabled();
	expect(sent).toBe(0);
});

for (const mode of ["", "?poll"])
	test(`a conversation reopened while it runs can be stopped, with the run id from its history${mode}`, async ({
		page,
	}, testInfo) => {
		const words = `reaberta ${testInfo.project.name} e-2e`;
		const other = await page.context().newPage();
		await other.goto("/plain/");
		await send(other, `Assistente está trabalhando? ${words}`);
		await expect(other.getByText("Abrindo o site")).toBeVisible();
		try {
			await page.goto(`/plain/${mode}`);
			await openSidebar(page);
			await page.getByRole("link", { name: `Assistente está trabalhando? ${words}` }).click();
			const notice = page.getByRole("status").filter({ hasText: "ainda está trabalhando" });
			if (mode) await expect(notice).toBeVisible();
			else await expect(page.getByText("Abrindo o site")).toBeVisible();
			const stopped = page.waitForResponse((response) => response.url().endsWith("/stop"));
			await (mode ? notice : page).getByRole("button", { name: "Parar", exact: true }).click();
			expect(await (await stopped).json()).toEqual({ stopped: true });
			await expect(composer(page)).toBeEnabled();
		} finally {
			await expect(composer(other)).toBeEnabled();
		}
	});

test("on a phone, a row menu does not come back with the sheet", async ({ page }, testInfo) => {
	test.skip(testInfo.project.name !== "mobile", "the sidebar is a sheet only on a phone");
	await page.goto("/plain/");
	await send(page, "Olá, menu do celular e-2e");
	await expect(page.getByText("Entendi o que você pediu.")).toBeVisible();
	await openSidebar(page);
	await page.getByRole("button", { name: /Opções: Olá, menu do celular e-2e/ }).click();
	await expect(page.getByRole("menuitem", { name: "Excluir" })).toBeVisible();
	await page.getByRole("menuitem", { name: "Excluir" }).focus();
	await page.keyboard.press("Control+b");
	await expect(page.getByRole("menuitem", { name: "Excluir" })).toHaveCount(0);
	await expect(page.getByRole("button", { name: "Conversas" })).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(page.getByRole("link", { name: "Nova conversa" })).toBeVisible();
	await expect(page.getByRole("menuitem", { name: "Excluir" })).toHaveCount(0);
	await expect(page.getByRole("link", { name: "Nova conversa" })).toBeInViewport();
});

test("a 4-column table is cards on a phone and a table on a desktop; its footnote is in pt-BR", async ({
	page,
}, testInfo) => {
	await page.goto("/plain/");
	await send(page, "Quais contas vencem em dezembro? e-2e");
	await expect(page.getByText("Aguardando pagamento")).toBeVisible();
	const mobile = testInfo.project.name === "mobile";
	const looks = await page.evaluate(() => {
		const region = document.querySelector("table")?.parentElement as HTMLElement;
		return {
			rowDisplay: getComputedStyle(document.querySelector("tbody tr") as HTMLElement).display,
			scrolls: region.scrollWidth > region.clientWidth + 1,
			focusable: region.tabIndex >= 0,
		};
	});
	expect(looks).toEqual({ rowDisplay: mobile ? "block" : "table-row", scrolls: false, focusable: false });
	await expect(page.getByText("Pagamento confirmado")).toBeVisible();
	await noSideScroll(page);
	// The footnote: heading and backlink are Portuguese, and no English label is left anywhere in the conversation.
	await expect(page.locator("section[data-footnotes] h2")).toHaveText("Notas");
	await expect(page.locator("section[data-footnotes] a[data-footnote-backref]")).toHaveAttribute(
		"aria-label",
		"Voltar à referência 1",
	);
	const html = await page.locator("main").evaluate((element) => element.innerHTML);
	expect(html).not.toMatch(/Footnotes|Back to/);
});

for (const scheme of ["light", "dark"] as const) {
	test(`the keyboard focus on a tool disclosure is an outline of at least 3:1 (${scheme})`, async ({ page }) => {
		await page.emulateMedia({ colorScheme: scheme });
		await page.goto("/plain/");
		await send(page, `Procure o documento: foco ${scheme} e-2e`);
		await expect(page.getByText("Achei o contrato de comodato.")).toBeVisible();
		const trigger = page.locator("[data-slot=trace-collapsible-trigger]").first();
		// A text field always shows keyboard focus; a script focus that follows it does too.
		await composer(page).focus();
		await page.keyboard.press("Shift"); // any key puts the page in keyboard mode
		await trigger.focus();
		await page.waitForTimeout(500); // the outline colour transitions in
		const ring = await trigger.evaluate((element) => {
			const rgb = (css: string) => {
				const canvas = document.createElement("canvas");
				canvas.width = canvas.height = 1;
				const context = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
				context.fillStyle = css;
				context.fillRect(0, 0, 1, 1);
				return Array.from(context.getImageData(0, 0, 1, 1).data);
			};
			// The outline over the page: a translucent colour counts as what it looks like on that background.
			const over = (color: number[], base: number[]) => {
				const alpha = (color[3] ?? 255) / 255;
				return [0, 1, 2].map((i) => (color[i] ?? 0) * alpha + (base[i] ?? 0) * (1 - alpha));
			};
			const luminance = (color: number[]) => {
				const [r, g, b] = color.map((v) => {
					const c = v / 255;
					return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
				});
				return 0.2126 * r + 0.7152 * g + 0.0722 * b;
			};
			const style = getComputedStyle(element);
			let background: Element | null = element;
			while (background && getComputedStyle(background).backgroundColor === "rgba(0, 0, 0, 0)") {
				background = background.parentElement;
			}
			const page = rgb(getComputedStyle(background ?? document.body).backgroundColor);
			const pair = [luminance(over(rgb(style.outlineColor), page)), luminance(page)];
			return {
				visible: element.matches(":focus-visible"),
				style: style.outlineStyle,
				width: Number.parseFloat(style.outlineWidth),
				ratio: (Math.max(...pair) + 0.05) / (Math.min(...pair) + 0.05),
			};
		});
		expect(ring.visible).toBe(true);
		expect(ring.style).toBe("solid");
		expect(ring.width).toBeGreaterThanOrEqual(2);
		expect(ring.ratio).toBeGreaterThanOrEqual(3);
	});
}

test("a failed stream shows a pt-BR error", async ({ page }) => {
	await page.goto("/plain/");
	await send(page, "provoque um erro e-2e");
	await expect(page.getByText(/Assistente não conseguiu terminar a resposta/)).toBeVisible();
});

test("a document link offers the download", async ({ page }) => {
	await page.goto("/plain/");
	await send(page, "Procure o documento: comodato e-2e");
	await expect(page.getByRole("link", { name: "Baixar (7 dias)" })).toHaveAttribute("href", /comodato\.pdf/);
	await expect(page.getByText("Consultando os documentos")).toBeVisible();
});

test("attachments are limited before sending", async ({ page }) => {
	await page.goto("/plain/");
	const picker = page.locator("input[type=file][multiple]");
	await expect(async () => {
		await picker.setInputFiles({
			name: "grande.pdf",
			mimeType: "application/pdf",
			buffer: Buffer.alloc(11 * 1024 * 1024),
		});
		await expect(page.getByText("Cada anexo pode ter até 10 MB.")).toBeVisible({ timeout: 1000 });
	}).toPass({ timeout: 15_000 });
	await expect(page.getByRole("button", { name: "Remover grande.pdf" })).toHaveCount(0);
	await picker.setInputFiles(
		Array.from({ length: 6 }, (_, i) => ({ name: `f${i}.png`, mimeType: "image/png", buffer: PNG })),
	);
	await expect(page.getByText("Você pode anexar até 5 arquivos.")).toBeVisible();
	await expect(page.getByRole("button", { name: /^Remover f/ })).toHaveCount(5);
});

for (const scheme of ["light", "dark"] as const) {
	test(`axe finds no serious violation (${scheme})`, async ({ page }) => {
		await page.emulateMedia({ colorScheme: scheme });
		const serious = async (where: string) => {
			// A dialog or menu still fading in has half its colours (axe would measure it so): measure it at rest.
			await page.waitForTimeout(500);
			const { violations } = await new AxeBuilder({ page }).analyze();
			const bad = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
			expect(
				bad.map(
					(v) =>
						`${where}: ${v.id} ${v.nodes.map((n) => `${n.target.join(" ")} ${n.any[0]?.message ?? ""}`).join(" | ")}`,
				),
			).toEqual([]);
		};
		await page.goto("/plain/sign-in");
		await expect(page.getByRole("button", { name: "Entrar no exemplo" })).toBeVisible();
		await serious("/plain/sign-in");
		await page.getByRole("button", { name: "Entrar no exemplo" }).hover();
		await page.waitForTimeout(300);
		await serious("/plain/sign-in, hovering the primary button");
		await page.goto("/plain/");
		await expect(page.getByRole("heading", { name: "Como posso ajudar?" })).toBeVisible();
		await serious("/");
		await send(page, `Axe ${scheme} e-2e`);
		await expect(page.getByText("Entendi o que você pediu.")).toBeVisible();
		await serious("a conversation");

		// The error alert, the row menu and the delete dialog (their colours are the ones that failed AA once).
		await page.goto("/plain/");
		await send(page, "Assistente está ocupado? axe");
		await expect(page.getByText(/Assistente está atendendo/)).toBeVisible();
		await serious("the busy alert");
		await openSidebar(page);
		await page
			.getByRole("button", { name: /Opções: Axe/ })
			.first()
			.click();
		await expect(page.getByRole("menuitem", { name: "Excluir" })).toBeVisible();
		await serious("the row menu");
		await page.getByRole("menuitem", { name: "Excluir" }).click();
		await expect(page.getByText("Esta ação não pode ser desfeita.")).toBeVisible();
		await serious("the delete dialog");
		await page.getByRole("button", { name: "Excluir", exact: true }).hover();
		await serious("the delete dialog, hovering Excluir");
		await page.getByRole("button", { name: "Excluir", exact: true }).click();

		// A tool line that is still running (its text must stay readable while it animates), then stop it.
		await page.goto("/plain/");
		await send(page, "Assistente está trabalhando? axe");
		await expect(page.getByText("Abrindo o site")).toBeVisible();
		await serious("a running tool line");
		const stopped = page.waitForResponse((response) => response.url().endsWith("/stop"));
		await page.getByRole("button", { name: "Parar", exact: true }).click();
		expect(await (await stopped).json()).toEqual({ stopped: true });
		await expect(composer(page)).toBeEnabled();
	});
}

test("a running tool line keeps its text solid: no fading shimmer", async ({ page }) => {
	await page.goto("/plain/");
	await send(page, "Assistente está trabalhando? e-2e");
	const title = page.locator("[data-slot=trace-title]", { hasText: "Abrindo o site" });
	await expect(title).toBeVisible();
	const looks = await title.evaluate((element) => {
		const style = getComputedStyle(element);
		return { animation: style.animationName, mask: style.maskImage, backgroundClip: style.backgroundClip };
	});
	expect(looks).toEqual({ animation: "none", mask: "none", backgroundClip: "border-box" });
	await page.getByRole("button", { name: "Parar", exact: true }).click();
	await expect(composer(page)).toBeEnabled();
});

test("dictation: ✓ puts the text in the composer, X drops the take, ↑ sends it", async ({ page }, testInfo) => {
	const transcript = "A diária no site subiu?";
	const mic = page.getByRole("button", { name: "Ditar mensagem" });
	const dictation = page.getByTestId("dictation");
	await page.goto("/plain/");
	// (a click before hydration does nothing: try again until it takes)
	await expect(async () => {
		await mic.click();
		await expect(dictation).toBeVisible({ timeout: 1000 });
	}).toPass();
	await expect(dictation.getByText(/0:0\d/)).toBeVisible();
	await page.waitForTimeout(1500);
	await page.getByRole("button", { name: "Concluir ditado" }).click();
	await expect(composer(page)).toHaveValue(transcript);
	await expect(composer(page)).toBeFocused();
	await expect(dictation).toBeHidden();

	// A second take is added after what is already there; X sends nothing to stt.
	let uploads = 0;
	page.on("request", (request) => {
		if (request.url().endsWith("/api/full/transcribe")) uploads++;
	});
	await mic.click();
	await page.waitForTimeout(1200);
	await page.getByRole("button", { name: "Cancelar ditado" }).click();
	await expect(dictation).toBeHidden();
	await expect(composer(page)).toHaveValue(transcript);
	expect(uploads).toBe(0);

	const before = `Ditado ${testInfo.project.name}:`;
	await composer(page).fill(before);
	await mic.click();
	await page.waitForTimeout(1200);
	await page.getByRole("button", { name: "Enviar ditado" }).click();
	await expect(page.getByRole("main").getByText(`${before} ${transcript}`)).toBeVisible();
	await expect(page.getByText("Entendi o que você pediu.")).toBeVisible();
	await expect(composer(page)).toHaveValue("");
	expect(uploads).toBe(1);
});

test("dictation: a take outlives failures, a reload and a change of conversation until its text arrives", async ({
	page,
}) => {
	const transcript = "A diária no site subiu?";
	const mic = page.getByRole("button", { name: "Ditar mensagem" });
	const dictation = page.getByTestId("dictation");
	const pending = page.getByTestId("pending-dictation");
	const record = async () => {
		await expect(async () => {
			await mic.click();
			await expect(dictation).toBeVisible({ timeout: 1000 });
		}).toPass();
		await page.waitForTimeout(2500);
	};
	let answers: ("drop" | "busy" | "timeout" | "hang")[] = [];
	await page.route("**/api/full/transcribe", async (route) => {
		const answer = answers.shift();
		if (answer === "drop") await route.abort("connectionreset");
		else if (answer === "busy") await route.fulfill({ status: 503, json: { error: "busy" } });
		else if (answer === "timeout") await route.fulfill({ body: '   {"error":"timeout"}' });
		else if (answer !== "hang") await route.continue();
	});
	await page.goto("/plain/");

	// Failures that pass are tried again without a word.
	answers = ["drop", "busy"];
	await record();
	await page.getByRole("button", { name: "Concluir ditado" }).click();
	await expect(composer(page)).toHaveValue(transcript);
	await expect(pending).toBeHidden();
	expect(answers).toEqual([]);
	await composer(page).clear();

	// One that does not leaves the take waiting; it is still there after a reload.
	answers = ["timeout"];
	await record();
	await page.getByRole("button", { name: "Concluir ditado" }).click();
	await expect(pending).toContainText("A transcrição demorou demais.");
	await page.reload();
	await expect(pending).toBeVisible();
	expect((await new AxeBuilder({ page }).include("[data-testid=composer]").analyze()).violations).toEqual([]);
	await noSideScroll(page);
	await pending.getByRole("button", { name: "Transcrever" }).click();
	await expect(composer(page)).toHaveValue(transcript);
	await expect(pending).toBeHidden();
	await page.reload();
	await expect(mic).toBeEnabled();
	await page.waitForTimeout(500);
	await expect(pending).toBeHidden();

	// The page closed in the middle of a recording.
	await record();
	await page.reload();
	await expect(pending).toBeVisible();
	await pending.getByRole("button", { name: "Descartar" }).click();
	await expect(pending).toBeHidden();

	// Stopped, or left for another conversation, while it was being transcribed.
	answers = ["hang", "hang"];
	await record();
	await page.getByRole("button", { name: "Concluir ditado" }).click();
	await page.getByRole("button", { name: "Interromper transcrição" }).click();
	await expect(pending).toContainText("A transcrição foi interrompida.");
	await pending.getByRole("button", { name: "Transcrever" }).click();
	await expect(dictation).toContainText("Transcrevendo…");
	await openSidebar(page);
	await page.getByRole("link", { name: "Nova conversa" }).click();
	await expect(pending).toBeVisible();
	await expect(composer(page)).toHaveValue("");
	await pending.getByRole("button", { name: "Transcrever" }).click();
	await expect(composer(page)).toHaveValue(transcript);
});
