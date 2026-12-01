import * as GitHub from "@alchemy.run/github";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Effect from "effect/Effect";

import type { GitHubSettings } from "./Settings.ts";

/**
 * The GitHub stack's program: the Homebrew tap, the rule that keeps its
 * history, and the main repository's variables its release reads. It takes
 * its settings as an argument, so the tests pass their own.
 */
export const organisation = (settings: GitHubSettings) =>
  Effect.gen(function* () {
    const { owner, tap } = settings;

    // Public, with nothing to discuss there: issues and pull requests go to
    // the main repository. The tap's files are pushed once by hand, then its
    // own Update workflow commits each release's (its README).
    const repository = yield* GitHub.Repository("HomebrewTap", {
      owner,
      name: tap.name,
      description: tap.description,
      homepage: tap.homepage,
      visibility: "public",
      topics: [...tap.topics],
      hasIssues: false,
      hasProjects: false,
      hasWiki: false,
      hasDiscussions: false,
      allowSquashMerge: true,
      allowMergeCommit: false,
      allowRebaseMerge: false,
      deleteBranchOnMerge: true,
    }).pipe(RemovalPolicy.protect());

    // `main` is never rewritten or deleted. Nothing asks for a pull request:
    // the Update workflow pushes each release's formula and manifest with
    // the repository's own token, after testing them.
    yield* GitHub.Ruleset("HomebrewTapMain", {
      owner,
      repository: repository.fullName.pipe(
        Output.map((fullName) => fullName.slice(fullName.indexOf("/") + 1))
      ),
      name: "main: keep its history",
      target: "branch",
      enforcement: "active",
      conditions: { include: ["refs/heads/main"], exclude: [] },
      deletion: true,
      nonFastForward: true,
    });

    // Read by `cli-npm-build` in the release workflow, a job without an
    // environment, so a repository variable and not the `release`
    // environment's.
    yield* GitHub.Variable("CliNpm", {
      owner,
      repository: settings.repository,
      name: "CLI_NPM",
      value: settings.cliNpm,
    });

    // The release workflow's jobs that publish (npm, the GitHub release, the
    // tap) wait for a reviewer here, and only main may release. No secret
    // lives in it: npm and GHCR take the run's own identity.
    yield* GitHub.Environment("Release", {
      owner,
      repository: settings.repository,
      name: "release",
      reviewers: { users: [...settings.release.reviewers] },
      preventSelfReview: false,
      deploymentBranchPolicy: {
        customBranchPolicies: [...settings.release.branches],
      },
    });

    return { tapUrl: repository.htmlUrl };
  });
