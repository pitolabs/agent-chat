import { generateNotes } from "@semantic-release/release-notes-generator";

const preset = "conventionalcommits";

export default {
	branches: ["main"],
	plugins: [
		[
			"@semantic-release/commit-analyzer",
			{
				preset,
			},
		],
		// The analyzer filters reverts and skip markers. Every untagged main push still gets at least a patch.
		{
			analyzeCommits(_, { lastRelease, env }) {
				return lastRelease.gitHead === env.GITHUB_SHA ? null : "patch";
			},
		},
		[
			{
				generateNotes(config, context) {
					// Git history is local to the checked push, but links in the notes are public.
					context.options.repositoryUrl = `https://github.com/${context.env.GITHUB_REPOSITORY}`;
					return generateNotes(config, context);
				},
			},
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
	],
};
