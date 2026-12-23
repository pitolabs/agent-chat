import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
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
// A newer push can already be on origin/main while its checks are queued. Against origin, semantic-release
// would silently skip this SHA as behind. Use the runner's full checkout (including tags) as the snapshot.
const { options, plugins } = await resolveConfig(
	context,
	{ dryRun: true, repositoryUrl: pathToFileURL(cwd).href },
	{ buildPlugins: true },
);
const result = await semanticRelease({ context: { ...context, options }, plugins });
if (!result) {
	const tags = execFileSync("git", ["tag", "--points-at", "HEAD", "--list", "v*"], { encoding: "utf8" });
	if (!tags.trim()) throw new Error("No release calculated for an untagged push");
	process.exit(0);
}

const { version, gitTag, gitHead, notes } = result.nextRelease;
// A retry after npm succeeded but GitHub failed must finish the same release, never adopt another build.
const published = await fetch(`https://registry.npmjs.org/@pitolabs%2fagent-chat/${version}`);
if (published.status === 404) {
	execFileSync("npm", ["version", version, "--no-git-tag-version", "--ignore-scripts"], { stdio: "inherit" });
	execFileSync("npm", ["publish", "--ignore-scripts", "--provenance"], { stdio: "inherit" });
} else if (!published.ok || (await published.json()).gitHead !== gitHead) {
	throw new Error(`Cannot verify npm version ${version} against ${gitHead} (HTTP ${published.status})`);
}

// Create the tag and release together only after npm accepted the package.
execFileSync("gh", ["release", "create", gitTag, "--target", gitHead, "--title", gitTag, "--notes-file", "-"], {
	input: notes,
	stdio: ["pipe", "inherit", "inherit"],
});
