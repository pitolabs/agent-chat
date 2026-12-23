import { execFileSync } from "node:child_process";

const preset = "conventionalcommits";

export default {
	branches: ["main"],
	plugins: [
		[
			"@semantic-release/commit-analyzer",
			{
				preset,
				releaseRules: [{ breaking: true, release: "major" }, { type: "feat", release: "minor" }, { release: "patch" }],
			},
		],
		[
			"@semantic-release/release-notes-generator",
			{
				preset,
				presetConfig: {
					types: [
						{ type: "feat", section: "Features" },
						{ type: "fix", section: "Fixes" },
						{ type: "perf", section: "Performance" },
						{ type: "docs", section: "Documentation" },
						...["", "ci", "build", "chore", "refactor", "revert", "style", "test"].map((type) => ({
							type,
							section: "Other changes",
						})),
					],
				},
			},
		],
		{
			// Use the pinned Node distribution's npm. Publish before tagging so an OIDC failure is retryable.
			prepare(_, { nextRelease: { version } }) {
				execFileSync("npm", ["version", version, "--no-git-tag-version", "--ignore-scripts"], { stdio: "inherit" });
				execFileSync("npm", ["publish", "--ignore-scripts", "--provenance"], { stdio: "inherit" });
			},
		},
		["@semantic-release/github", { successCommentCondition: false, failCommentCondition: false }],
	],
};
