import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
	testDir: "e2e",
	timeout: 90_000,
	expect: { timeout: 15_000 },
	// Each test has its own scripted backend, shared by all its tabs.
	fullyParallel: true,
	workers: 4,
	reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
	use: {
		baseURL: "http://localhost:4173",
		trace: "retain-on-failure",
		permissions: ["clipboard-read", "clipboard-write", "microphone"],
		// A fake microphone (a beeping tone) for dictation, granted without a prompt.
		launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] },
	},
	projects: [
		{ name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
		{
			name: "mobile",
			use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 }, screen: { width: 390, height: 844 } },
		},
	],
	webServer: { command: "bun run playground", url: "http://localhost:4173/plain/", timeout: 120_000 },
});
