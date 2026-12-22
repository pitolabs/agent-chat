# AGENTS.md

## This repository is public

A push publishes at once, on any branch, and a later commit that removes something leaves it in the history. The
privacy hooks (`scripts/privacy-scan.sh`) refuse known secret formats and the exact strings on the personal
blocklist; they do not see what a person did or how our systems are built. That judgement is yours:

- **Nothing about a person:** names, contacts, what someone bought, searched for, said, earns or suffers from, where
  they live or work, whose session something happened in. A lesson from a session goes in as the rule and a neutral
  example ("a session sat 36 minutes on …"), never as the story (who, what they were doing, the date).
- **Nothing internal:** host names and addresses, where secrets and keys are kept, the names and interfaces of private
  tools and services, how servers and containers are locked down, backup schedules. They belong in the `AGENTS.md` of
  the private repository that owns them.
- Examples use neutral names (`example.com`, `<dev>`, `my-app`).
- Before committing, read the staged diff once against this list, as you would for a secret. Something already
  pushed: remove it in a new commit and tell the developer; rewriting public history is their call.

- **Nothing private:** no product, person, place or host name of an app that uses the package, in code, comments, tests or docs.
- **No host by name:** no `next/*` import, no environment read, no CSS variable of a host (`var(--primary)`): only Tailwind theme variables (`var(--color-primary)`).
- **One entry point** (`src/index.ts`) and `./styles.css`; `src/ui/` is internal.
- **What the hosts rely on:** every `data-testid`, `data-slot`, `data-suggestion*` and `data-agent-chat*` attribute, the `Labels` keys, and the HTTP contract of `docs/backend.md`. A change there is a minor version at least.
- **Proof before a push:** `bun run format:check && bun run typecheck && bun run test && bun run test:e2e`, and `sh scripts/privacy-scan.sh --staged`.
