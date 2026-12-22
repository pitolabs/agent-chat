import { $ } from "bun";

await Promise.all(
	["plain", "prefixed"].map((variant) => $`tailwindcss -i playground/${variant}.css -o .playground/${variant}.css`),
);
await $`bun build playground/index.html --outdir .playground --splitting --public-path /`;
