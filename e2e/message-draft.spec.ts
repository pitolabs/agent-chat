import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// A ```message block: a message to read whole and copy, folded when long, never with a scroll of its own.
test.beforeEach(async ({ context, page }, info) => {
	await context.setExtraHTTPHeaders({ "x-playground-session": info.testId });
	await page.goto("/plain/");
});
test.afterEach(async ({ request }, info) => {
	await request.delete("/api/full/session", { headers: { "x-playground-session": info.testId } });
});

const cards = (page: Page) => page.locator("[data-slot=message-draft]");

async function draft(page: Page) {
	const input = page.getByRole("textbox", { name: "Mensagem" });
	const button = page.getByRole("button", { name: "Enviar mensagem" });
	await expect(async () => {
		await input.clear();
		await input.fill("rascunho longo");
		await expect(button).toBeEnabled({ timeout: 1000 });
	}).toPass();
	await button.click();
	await expect(page.getByRole("button", { name: "Copiar resposta" })).toBeVisible();
	await expect(cards(page)).toHaveCount(2);
}

test("a long message starts folded and opens whole, without a scroll of its own", async ({ page }) => {
	await draft(page);
	const card = cards(page).first();
	const text = card.locator("[data-slot=message-draft-text]");
	const hidden = () => text.evaluate((element) => element.scrollHeight - element.clientHeight);
	const more = card.getByRole("button", { name: "Mostrar mais" });
	await expect(more).toHaveAttribute("aria-expanded", "false");
	expect(await hidden()).toBeGreaterThan(20);
	const folded = (await card.boundingBox())?.height ?? 0;
	expect(folded).toBeLessThan(480);

	await more.click();
	const less = card.getByRole("button", { name: "Mostrar menos" });
	await expect(less).toHaveAttribute("aria-expanded", "true");
	expect(await hidden()).toBeLessThanOrEqual(1);
	await expect(text).toContainText("Até breve!");
	const scrolls = await card.evaluate(
		(element) =>
			[element, ...element.querySelectorAll("*")].filter((node) =>
				/auto|scroll/.test(`${getComputedStyle(node).overflowX} ${getComputedStyle(node).overflowY}`),
			).length,
	);
	expect(scrolls).toBe(0);
	expect(await card.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
	expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

	await less.click();
	await expect(more).toBeVisible();
	expect((await card.boundingBox())?.height).toBe(folded);
	await expect(card).toBeInViewport();
});

test("copying gives the whole message, folded or open", async ({ page }) => {
	await draft(page);
	const card = cards(page).first();
	const copied = async () => {
		await page.evaluate(() => navigator.clipboard.writeText(""));
		await card.getByRole("button", { name: /Copiar mensagem|Copiado/ }).click();
		await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).not.toBe("");
		return page.evaluate(() => navigator.clipboard.readText());
	};
	const folded = await copied();
	expect(folded).toMatch(/^Olá! Seguem as informações da \*\*reserva\*\*:\n\nhttps:[\s\S]+\n\nAté breve!$/);
	await expect(card.getByRole("button", { name: "Copiado" })).toBeVisible();
	await card.getByRole("button", { name: "Mostrar mais" }).click();
	expect(await copied()).toBe(folded);
});

test("a short message is whole, and a common code block stays one", async ({ page }) => {
	await draft(page);
	const card = cards(page).nth(1);
	await expect(card.getByText("Qualquer dúvida, é só chamar.")).toBeVisible();
	await expect(card.getByRole("button", { name: "Copiar mensagem" })).toBeVisible();
	await expect(card.getByRole("button", { name: "Mostrar mais" })).toHaveCount(0);
	await expect(page.locator("[data-slot=code-block]")).toHaveCount(1);
	await expect(page.locator("[data-slot=code-block]")).toContainText("código comum");
});

for (const scheme of ["light", "dark"] as const)
	test(`the message card passes axe (${scheme})`, async ({ page }) => {
		await page.emulateMedia({ colorScheme: scheme });
		await page.reload();
		await draft(page);
		await page.waitForTimeout(500);
		const { violations } = await new AxeBuilder({ page }).analyze();
		expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
	});
