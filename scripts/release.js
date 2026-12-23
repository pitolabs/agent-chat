import { execFileSync } from "node:child_process";
import semanticRelease, { getLogger, resolveConfig, resolveEnvCi } from "@semantic-release/core";

const { env, stdout, stderr } = process;
const cwd = process.cwd();
const envCi = resolveEnvCi({ cwd, env });
if (
	env.GITHUB_EVENT_NAME !== "push" ||
	env.GITHUB_REPOSITORY !== "pitolabs/agent-chat" ||
	env.GITHUB_REF !== "refs/heads/main" ||
	env.GITHUB_SHA !== execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim()
) {
	throw new Error("Release only the checked main push");
}

const context = { cwd, env, envCi, stdout, stderr, logger: getLogger({ stdout, stderr }) };
const { options, plugins } = await resolveConfig(context, {}, { buildPlugins: true });
await semanticRelease({ context: { ...context, options }, plugins });
