// The app's release, once production's deploy has run
// (packages/peal-stacks/stages/app/scripts/production.sh): GitHub gets a release of
// the deployed commit, tagged after the day it ships (v2026.12.01, then .2,
// .3 that day), with the changelog entries no earlier release shipped and
// the pull requests no earlier release holds, by the generator the site's
// Changelog page is built with (packages/peal-site/scripts/changelog.ts);
// then each entry's `post` goes out once on Peal's own accounts, through
// Peal's public API and its SDK, with a key of Peal's own workspace.
//
// GitHub is reached with the operator's `gh` sign-in on the deploying
// machine: no token is kept in GitHub or in the repository. The API key
// and the accounts come from Proton Pass, through `varlock run --filter
// '#release'` (packages/peal-stacks/stages/app/.env.schema), and are never printed.
//
//   bun scripts/app-release.ts check
//     before the deploy: gh may publish on the repository, and GitHub has
//     the commit that deploys. Changes nothing.
//   bun scripts/app-release.ts publish [--dry-run]
//     after the deploy: the release, then the posts. A commit released
//     before keeps its tag, and a release GitHub has already is not
//     re-created while its posts are ensured under their idempotency keys
//     (so re-running after a partial failure delivers remaining unsent
//     posts without duplicating already-sent ones); a commit the newest
//     release holds (a roll-back) takes no release. --dry-run says what it
//     would publish and post. Exits non-zero if any release post fails.
//   bun scripts/app-release.ts post <tag>
//     sends the posts of a release GitHub has again, under the same
//     idempotency keys: Peal makes each post once whatever the number of
//     requests, so it is the way back after an answer that never came.
//
// Settings, from the environment: PEAL_CHANGELOG_API_KEY (a key of Peal's
// workspace with post:create and post:schedule), PEAL_CHANGELOG_TARGETS
// (the social account ids the entries go to, separated by commas or
// spaces) and PEAL_CHANGELOG_API_URL (https://app.peal.social).
import { createHash } from "node:crypto";
import path from "node:path";
import { parseArgs } from "node:util";

import { createPeal } from "@peal-social/sdk";
import type { Peal } from "@peal-social/sdk";
import { Option, Schema } from "effect";

/** The repository the app's releases are on. */
export const repository = "peal-social/peal";

/** Where the deploying machine reads the app's tags from. */
const repositoryUrl = `https://github.com/${repository}.git`;

/** The discussion each release opens, where readers answer it. */
export const discussionCategory = "Announcements";

/** The origin the entries link to, at /changelog#<slug>. */
export const site = "https://peal.social";

/** Where the posts are sent: production's API. */
export const defaultApiUrl = "https://app.peal.social";

const root = path.resolve(import.meta.dirname, "..");

const generator = path.join(root, "packages/peal-site/scripts/changelog.ts");

const PublishedSchema = Schema.Struct({
  slug: Schema.NonEmptyString,
  /** Its post and its link; absent for an entry without a post. */
  text: Schema.optionalKey(Schema.NonEmptyString),
});

export type Published = typeof PublishedSchema.Type;

/** What the site's generator answers for a commit (`changelog.ts release`). */
const AnswerSchema = Schema.Union([
  Schema.Struct({
    commit: Schema.String,
    date: Schema.String,
    highlights: Schema.Array(PublishedSchema),
    kind: Schema.Literals(["new", "tagged"]),
    notes: Schema.String,
    tag: Schema.NonEmptyString,
  }),
  Schema.Struct({ kind: Schema.Literal("behind"), newest: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("unknown") }),
]);

export type Answer = typeof AnswerSchema.Type;

const decodeAnswer = Schema.decodeUnknownSync(
  Schema.fromJsonString(AnswerSchema)
);

/** The most characters Peal takes in an `Idempotency-Key`. */
const maxKeyLength = 255;

/**
 * The `Idempotency-Key` of an entry's post on one account: named after the
 * entry and the account, as `main`'s release named it, so every request
 * for that post, from any run, makes one post. Peal draws the post's id
 * from the key, so the same key never makes a second post, even past the
 * 30 days it remembers the key. A key too long for Peal is a digest.
 */
export const idempotencyKey = (
  slug: string,
  socialAccountId: string
): string => {
  const key = `changelog-${slug}-${socialAccountId}`;

  return key.length <= maxKeyLength
    ? key
    : `changelog-${createHash("sha256").update(`${slug}\0${socialAccountId}`).digest("hex")}`;
};

/** The accounts PEAL_CHANGELOG_TARGETS names, each once, in its order. */
export const targetsOf = (value: string | undefined): readonly string[] => [
  ...new Set((value ?? "").split(/[\s,]+/u).filter((part) => part !== "")),
];

/** One post: an entry's text on one of Peal's accounts. */
export interface Post {
  readonly slug: string;
  readonly text: string;
  readonly socialAccountId: string;
  readonly key: string;
}

/**
 * The posts a release makes: each entry with a post, on each account, one
 * request each, so an account that refuses one keeps none of the others
 * from getting it.
 */
export const postsOf = (
  highlights: readonly Published[],
  targets: readonly string[]
): readonly Post[] =>
  highlights.flatMap(({ slug, text }) =>
    text === undefined
      ? []
      : targets.map((socialAccountId) => ({
          key: idempotencyKey(slug, socialAccountId),
          slug,
          socialAccountId,
          text,
        }))
  );

/** What became of one post. */
export type Outcome =
  /**
   * Peal took it and sends it now. A request sent again more than a day
   * after the first gets this answer too, for the post made then.
   */
  | { readonly kind: "posted"; readonly postId: string }
  /** Peal took it, and holds it for an approval in its workspace. */
  | { readonly kind: "waiting"; readonly postId: string }
  /**
   * An earlier request under its key made it: the post's id, when Peal
   * gives that request's answer back.
   */
  | { readonly kind: "madeBefore"; readonly postId?: string }
  /** Peal refused it: its answer's status and code. */
  | { readonly kind: "refused"; readonly status: number; readonly code: string }
  /**
   * No answer, Peal's own failure, or its key still held by a request that
   * has not finished, each time: it may have been made.
   */
  | { readonly kind: "unconfirmed"; readonly status: number };

/** The waits between the tries of a post whose answer did not come. */
export const retryDelays: readonly number[] = [2000, 10_000];

/**
 * The wait after Peal says the post's key is still held. A request cut off
 * before its answer keeps its key for a minute, so the next try goes once
 * that minute has passed.
 */
export const keyHeldDelay = 65_000;

/**
 * The header Peal sets on an answer it kept from the first request under a
 * key and gives back to a later one, without making the post again.
 */
const replayHeader = "peal-idempotent-replay";

/**
 * The refusal of a request whose key is held by another that has not
 * finished, or that was cut off less than a minute ago.
 */
const keyInUse = "IdempotencyKeyInUse";

/** The code of a refusal, as the API's envelope names it (`_tag`). */
const decodeRefusal = Schema.decodeUnknownOption(
  Schema.Struct({ _tag: Schema.String })
);

/** How a post is sent: the SDK's client, and how to wait between tries. */
export interface Sender {
  readonly peal: Peal;
  readonly sleep: (milliseconds: number) => Promise<void>;
}

/** A try to repeat: its status, and whether Peal said the key is held. */
interface Retry {
  readonly kind: "retry";
  readonly status: number;
  readonly keyHeld: boolean;
}

const sendOnce = async (
  sender: Sender,
  post: Post
): Promise<Outcome | Retry> => {
  const result = await sender.peal.posts.create({
    body: {
      content: { parts: [{ text: post.text }] },
      schedule: { type: "now" },
      targets: [{ socialAccountId: post.socialAccountId }],
    },
    headers: { "idempotency-key": post.key },
    // `sendPost` sends it again itself after a failure, with its own
    // waits: the client does not send it again as well.
    meta: { idempotent: false },
  });

  if (result.error === undefined) {
    // An approval it still waits for is said either way: the post does not
    // go out without it.
    if (result.data.status === "pendingApproval") {
      return { kind: "waiting", postId: result.data.id };
    }

    return result.response?.headers.get(replayHeader) === "true"
      ? { kind: "madeBefore", postId: result.data.id }
      : { kind: "posted", postId: result.data.id };
  }

  const status = result.response?.status ?? -1;

  if (status < 0 || status >= 500) {
    return { keyHeld: false, kind: "retry", status };
  }

  const code = Option.match(decodeRefusal(result.error), {
    onNone: () => "unknown",
    onSome: ({ _tag }) => _tag,
  });

  if (code === keyInUse) {
    return { keyHeld: true, kind: "retry", status };
  }

  return code === "IdempotencyKeyReused"
    ? { kind: "madeBefore" }
    : { code, kind: "refused", status };
};

/**
 * Sends one post, under its key, and again under the same key while no
 * answer comes, Peal fails (5xx), or an earlier request still holds the
 * key, which it waits out: however many requests reach Peal, it makes one
 * post.
 */
export const sendPost = async (
  sender: Sender,
  post: Post
): Promise<Outcome> => {
  const attempt = async (tries: number): Promise<Outcome> => {
    const sent = await sendOnce(sender, post);

    if (sent.kind !== "retry") {
      return sent;
    }

    const delay = retryDelays[tries];

    if (delay === undefined) {
      return { kind: "unconfirmed", status: sent.status };
    }

    await sender.sleep(sent.keyHeld ? Math.max(delay, keyHeldDelay) : delay);

    return await attempt(tries + 1);
  };

  return await attempt(0);
};

/** A command's exit code and what it wrote. */
export interface Ran {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs a command, with `stdin` as its input when given. */
export type Run = (command: readonly string[], stdin?: string) => Promise<Ran>;

export const runCommand: Run = async (command, stdin) => {
  const child = Bun.spawn([...command], {
    stderr: "pipe",
    stdin: stdin === undefined ? "ignore" : new Response(stdin),
    stdout: "pipe",
  });

  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);

  return { code, stderr, stdout };
};

/** What a release reads and acts with. */
export interface Context {
  /** Runs `gh`, `git` and Bun. */
  readonly run: Run;
  /** The checkout that deployed. */
  readonly repo: string;
  /** Where its app tags are fetched from: GitHub's repository. */
  readonly remote: string;
  /** The day the release is named after; today, in UTC, by default. */
  readonly date?: string;
  readonly log: (line: string) => void;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The fetch the posts are sent with. */
  readonly fetch: typeof globalThis.fetch;
  readonly sleep: (milliseconds: number) => Promise<void>;
}

/** A command's output, or an error that names it and what it said. */
const must = async (ran: Promise<Ran>, what: string): Promise<string> => {
  const { code, stderr, stdout } = await ran;

  if (code !== 0) {
    throw new Error(
      `${what} failed: ${stderr.trim() === "" ? `exit ${code}` : stderr.trim()}`
    );
  }

  return stdout.trim();
};

const gh = async (context: Context, args: readonly string[], stdin?: string) =>
  await context.run(["gh", ...args], stdin);

const git = async (context: Context, args: readonly string[]) =>
  await context.run(["git", "-C", context.repo, ...args]);

const postingSettings = (context: Context) => ({
  apiKey: context.env["PEAL_CHANGELOG_API_KEY"] ?? "",
  apiUrl: context.env["PEAL_CHANGELOG_API_URL"] ?? defaultApiUrl,
  targets: targetsOf(context.env["PEAL_CHANGELOG_TARGETS"]),
});

/** Why the posts cannot go out, by the settings' names only; undefined when they can. */
export const missingSetting = (env: Context["env"]): string | undefined => {
  if ((env["PEAL_CHANGELOG_API_KEY"] ?? "") === "") {
    return "PEAL_CHANGELOG_API_KEY is not set";
  }

  return targetsOf(env["PEAL_CHANGELOG_TARGETS"]).length === 0
    ? "PEAL_CHANGELOG_TARGETS names no account"
    : undefined;
};

/**
 * Before the deploy: gh may publish on the repository, and GitHub has the
 * commit, so a deploy never runs to then fail to say so. Answers the
 * commit.
 */
export const check = async (context: Context): Promise<string> => {
  const commit = await must(
    git(context, ["rev-parse", "HEAD"]),
    "git rev-parse HEAD"
  );

  const push = await must(
    gh(context, ["api", `repos/${repository}`, "--jq", ".permissions.push"]),
    "gh api"
  );

  if (push !== "true") {
    throw new Error(
      `gh cannot publish a release on ${repository}: sign in with an account that may push to it (gh auth login). Nothing has changed.`
    );
  }

  const held = await gh(context, [
    "api",
    `repos/${repository}/commits/${commit}`,
    "--jq",
    ".sha",
  ]);

  if (held.code !== 0 || held.stdout.trim() !== commit) {
    throw new Error(
      `GitHub does not have ${commit}, which would deploy: push it first. Nothing has changed.`
    );
  }

  const missing = missingSetting(context.env);

  context.log(
    missing === undefined
      ? `gh may publish ${commit}'s release, and its entries go to ${targetsOf(context.env["PEAL_CHANGELOG_TARGETS"]).length} of Peal's accounts.`
      : `gh may publish ${commit}'s release; its entries will not be posted: ${missing}.`
  );

  return commit;
};

/** The app's tags as GitHub has them: a release published since would be missed otherwise. */
const fetchTags = async (context: Context): Promise<void> => {
  await must(
    git(context, [
      "fetch",
      "--quiet",
      "--force",
      context.remote,
      "+refs/tags/v*:refs/tags/v*",
    ]),
    "git fetch of the app's tags"
  );
};

/** What the generator answers for `commit`, the pull requests labelled no-changelog left out. */
const nameRelease = async (
  context: Context,
  commit: string
): Promise<Answer> => {
  const unlisted = await must(
    gh(context, [
      "pr",
      "list",
      "--repo",
      repository,
      "--state",
      "merged",
      "--label",
      "no-changelog",
      "--limit",
      "1000",
      "--json",
      "number",
      "--jq",
      ".[].number",
    ]),
    "gh pr list"
  );

  const answer = await must(
    context.run([
      process.execPath,
      generator,
      "release",
      "--repo",
      context.repo,
      "--commit",
      commit,
      "--site",
      site,
      "--exclude",
      unlisted.split(/\s+/u).join(" ").trim(),
      ...(context.date === undefined ? [] : ["--date", context.date]),
    ]),
    "The changelog's generator"
  );

  return decodeAnswer(answer);
};

/** Whether GitHub has the release `tag`; any other answer stops the run. */
const githubHas = async (context: Context, tag: string): Promise<boolean> => {
  const viewed = await gh(context, [
    "release",
    "view",
    tag,
    "--repo",
    repository,
    "--json",
    "tagName",
  ]);

  if (viewed.code === 0) {
    return true;
  }

  if (viewed.stderr.includes("release not found")) {
    return false;
  }

  throw new Error(`gh release view ${tag} failed: ${viewed.stderr.trim()}`);
};

/** The line that says what became of a post. */
export const outcomeLine = (post: Post, outcome: Outcome): string => {
  const what = `${post.slug} on ${post.socialAccountId}`;

  if (outcome.kind === "posted") {
    return `Posted ${what}: post ${outcome.postId}.`;
  }

  if (outcome.kind === "waiting") {
    return `${what} waits for an approval in Peal's workspace: post ${outcome.postId}. Approve it there, or turn the workspace's approvals off.`;
  }

  if (outcome.kind === "madeBefore") {
    const which =
      outcome.postId === undefined ? "" : `, post ${outcome.postId}`;

    return `${what} was made by an earlier request (Idempotency-Key ${post.key})${which}: nothing new.`;
  }

  if (outcome.kind === "refused") {
    return `Peal refused ${what} (HTTP ${outcome.status}, ${outcome.code}): post it by hand.`;
  }

  return `Peal did not confirm ${what} (HTTP ${outcome.status}). It may have been made: send it again with \`post\`, under the same Idempotency-Key (${post.key}), which makes no second post.`;
};

/** Sends a release's posts, one after the other, and says what became of each. */
const sendPosts = async (
  context: Context,
  tag: string,
  highlights: readonly Published[]
): Promise<readonly Outcome[]> => {
  const settings = postingSettings(context);
  const withPost = highlights.filter(({ text }) => text !== undefined);

  if (withPost.length === 0) {
    context.log(`${tag} has no entry with a post: nothing to post.`);

    return [];
  }

  const missing = missingSetting(context.env);

  if (missing !== undefined) {
    context.log(
      `${tag}'s ${withPost.length} entries are not posted: ${missing}. Post them with \`sh scripts/production.sh post ${tag}\` once it is.`
    );

    return [];
  }

  const sender: Sender = {
    peal: createPeal({
      apiKey: settings.apiKey,
      baseUrl: settings.apiUrl,
      fetch: context.fetch,
    }),
    sleep: context.sleep,
  };

  const posts = postsOf(highlights, settings.targets);

  // One after the other: Peal's rate limit, and a log in the entries' order.
  const sendFrom = async (index: number): Promise<readonly Outcome[]> => {
    const post = posts[index];

    if (post === undefined) {
      return [];
    }

    const outcome = await sendPost(sender, post);

    context.log(outcomeLine(post, outcome));

    return [outcome, ...(await sendFrom(index + 1))];
  };

  return await sendFrom(0);
};

/** Whether a post outcome represents a failure that needs attention or retry. */
export const isFailedOutcome = (outcome: Outcome): boolean =>
  outcome.kind === "refused" || outcome.kind === "unconfirmed";

/** Failed post outcomes (`refused` or `unconfirmed`). */
export const failedOutcomesOf = (
  outcomes: readonly Outcome[]
): readonly Outcome[] => outcomes.filter(isFailedOutcome);

/** What a run did, for its tests. */
export type Done =
  | { readonly kind: "behind"; readonly newest: string }
  | {
      readonly kind: "published";
      readonly tag: string;
      readonly outcomes: readonly Outcome[];
    }
  | {
      readonly kind: "held";
      readonly tag: string;
      readonly outcomes: readonly Outcome[];
    }
  | { readonly kind: "planned"; readonly tag: string; readonly posts: number };

/** After the deploy: the release, once, then its posts. */
export const publish = async (
  context: Context,
  options: { readonly dryRun: boolean }
): Promise<Done> => {
  const commit = await check(context);

  await fetchTags(context);

  const answer = await nameRelease(context, commit);

  if (answer.kind === "unknown") {
    throw new Error(`The checkout lacks ${commit}: no release.`);
  }

  if (answer.kind === "behind") {
    context.log(
      `${commit} comes before the newest release, ${answer.newest}: no GitHub release, no post.`
    );

    return { kind: "behind", newest: answer.newest };
  }

  const posts = postsOf(
    answer.highlights,
    postingSettings(context).targets
  ).length;

  if (await githubHas(context, answer.tag)) {
    if (options.dryRun) {
      const missing = missingSetting(context.env);

      context.log(
        `GitHub has ${answer.tag} already: a deploy would skip creating the release and ${
          missing === undefined
            ? `ensure ${posts} posts under their Idempotency-Keys`
            : `post nothing: ${missing}`
        }.`
      );

      return { kind: "planned", posts, tag: answer.tag };
    }

    context.log(
      `GitHub has ${answer.tag} already: skipping release creation and ensuring its posts under their Idempotency-Keys.`
    );

    return {
      kind: "held",
      outcomes: await sendPosts(context, answer.tag, answer.highlights),
      tag: answer.tag,
    };
  }

  if (options.dryRun) {
    const missing = missingSetting(context.env);

    context.log(
      `A deploy publishes ${answer.tag} on GitHub, at ${commit}, with ${answer.highlights.length} entries, and ${
        missing === undefined
          ? `makes ${posts} posts`
          : `posts nothing: ${missing}`
      }.\n\n${answer.notes}`
    );

    return { kind: "planned", posts, tag: answer.tag };
  }

  await must(
    gh(
      context,
      [
        "release",
        "create",
        answer.tag,
        "--repo",
        repository,
        "--target",
        commit,
        "--title",
        answer.tag,
        "--notes-file",
        "-",
        // The command line's release stays the latest: the docs download
        // its binaries from releases/latest.
        "--latest=false",
        "--discussion-category",
        discussionCategory,
      ],
      answer.notes
    ),
    `gh release create ${answer.tag} (the deploy has run: \`sh scripts/production.sh release\` publishes it, and posts its entries, once fixed)`
  );
  context.log(`GitHub has ${answer.tag}, at ${commit}.`);

  return {
    kind: "published",
    outcomes: await sendPosts(context, answer.tag, answer.highlights),
    tag: answer.tag,
  };
};

/** The posts of a release GitHub has, sent again under their keys. */
export const postAgain = async (
  context: Context,
  tag: string
): Promise<readonly Outcome[]> => {
  await fetchTags(context);

  const commit = await must(
    git(context, ["rev-list", "-n", "1", tag]),
    `git rev-list ${tag}`
  );

  const answer = await nameRelease(context, commit);

  if (answer.kind !== "tagged" || answer.tag !== tag) {
    throw new Error(`${tag} is not an app release's tag.`);
  }

  if (!(await githubHas(context, tag))) {
    throw new Error(`GitHub has no release ${tag}: publish it first.`);
  }

  return await sendPosts(context, tag, answer.highlights);
};

/**
 * Runs the CLI command and returns the process exit code (non-zero when any
 * release post was refused or left unconfirmed).
 */
export const runCli = async (
  argv: readonly string[],
  context: Context
): Promise<number> => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    args: [...argv],
    options: { "dry-run": { default: false, type: "boolean" } },
  });

  const [command = "", tag] = positionals;

  switch (command) {
    case "check": {
      await check(context);

      return 0;
    }

    case "publish": {
      const done = await publish(context, { dryRun: values["dry-run"] });

      if (
        (done.kind === "published" || done.kind === "held") &&
        failedOutcomesOf(done.outcomes).length > 0
      ) {
        const failed = failedOutcomesOf(done.outcomes).length;

        throw new Error(
          `${done.tag}: ${String(failed)} release post(s) failed; re-run \`publish\` or \`post ${done.tag}\` to retry.`
        );
      }

      return 0;
    }

    case "post": {
      if (tag === undefined) {
        throw new Error("post needs the release's tag: post v2026.12.01");
      }

      const outcomes = await postAgain(context, tag);

      if (failedOutcomesOf(outcomes).length > 0) {
        const failed = failedOutcomesOf(outcomes).length;

        throw new Error(
          `${tag}: ${String(failed)} release post(s) failed; re-run \`post ${tag}\` to retry.`
        );
      }

      return 0;
    }

    default: {
      throw new Error(
        "name a command: check, publish [--dry-run] or post <tag>"
      );
    }
  }
};

const main = async (): Promise<void> => {
  const context: Context = {
    env: process.env,
    fetch: globalThis.fetch,
    log: (line) => {
      process.stdout.write(`${line}\n`);
    },
    remote: repositoryUrl,
    repo: root,
    run: runCommand,
    sleep: async (milliseconds) => {
      await Bun.sleep(milliseconds);
    },
  };

  const exitCode = await runCli(process.argv.slice(2), context);

  if (exitCode !== 0) {
    process.exitCode = exitCode;
  }
};

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    process.stderr.write(
      `app-release: ${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 1;
  }
}
