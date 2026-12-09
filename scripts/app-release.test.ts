// The app's release after production's deploy: what it names and ships, by
// the site's own generator on a synthetic repository, and what it posts,
// through the SDK against a stand-in for Peal's API, with a stand-in for gh.
import { afterEach, describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { createPeal } from "@peal-social/sdk";

import {
  check,
  discussionCategory,
  failedOutcomesOf,
  idempotencyKey,
  keyHeldDelay,
  outcomeLine,
  postAgain,
  postsOf,
  publish,
  repository,
  retryDelays,
  runCli,
  runCommand,
  sendPost,
  targetsOf,
} from "./app-release.ts";
import type { Context, Post, Ran, Run } from "./app-release.ts";

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { force: true, recursive: true });
  }
});

const cleanGitEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))
  );

const git = (folder: string, ...args: string[]): string =>
  execFileSync(
    "git",
    [
      "-C",
      folder,
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "user.name=Synthetic",
      "-c",
      "user.email=synthetic@example.test",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "tag.gpgsign=false",
      ...args,
    ],
    { encoding: "utf-8", env: cleanGitEnv(), stdio: ["ignore", "pipe", "pipe"] }
  ).trim();

const entriesFolder = "packages/peal-site/src/content/changelog";

/** Commits an entry in both languages, its post in English alone. */
const addEntry = (
  folder: string,
  slug: string,
  subject: string,
  post?: string
): void => {
  for (const locale of ["en", "fr"]) {
    const entries = path.join(folder, entriesFolder, locale);

    mkdirSync(entries, { recursive: true });
    writeFileSync(
      path.join(entries, `2026-11-30-${slug}.md`),
      [
        "---",
        `title: The ${slug}`,
        "date: 2026-11-30",
        `summary: What the ${slug} brings.`,
        ...(post === undefined || locale !== "en" ? [] : [`post: ${post}`]),
        "---",
        "",
        "The body.",
        "",
      ].join("\n")
    );
  }

  git(folder, "add", "--all");
  git(folder, "commit", "--quiet", "--message", subject);
};

/** A repository with two entries with a post and one without. */
const synthetic = (): string => {
  const folder = mkdtempSync(path.join(tmpdir(), "peal-app-release-"));

  folders.push(folder);
  git(folder, "init", "--quiet", "--initial-branch=main");
  git(
    folder,
    "commit",
    "--quiet",
    "--allow-empty",
    "--message",
    "chore: start"
  );
  addEntry(folder, "queues", "feat: queues (#11)", "Queues are here.");
  addEntry(folder, "inbox", "feat: the inbox (#12)", "The inbox is here.");
  addEntry(folder, "quiet", "fix: a quiet fix (#13)");

  return folder;
};

/** What the stand-in for GitHub holds, and the gh calls it was given. */
interface GitHub {
  push: string;
  hasCommit: boolean;
  readonly releases: Map<
    string,
    {
      readonly target: string;
      readonly notes: string;
      readonly args: readonly string[];
    }
  >;
  readonly calls: string[][];
}

const answered = (stdout: string, code = 0, stderr = ""): Ran => ({
  code,
  stderr,
  stdout,
});

/**
 * gh answered by the stand-in, Git and Bun run for real. A release GitHub
 * makes tags its commit, which the next fetch brings back: here the
 * repository is its own remote.
 */
const withGitHub =
  (folder: string, github: GitHub): Run =>
  async (command, stdin) => {
    if (command[0] !== "gh") {
      return await runCommand(command, stdin);
    }

    const args = command.slice(1);
    github.calls.push(args);
    const [group, action] = args;

    if (group === "api") {
      if (args[1] === `repos/${repository}`) {
        return answered(github.push);
      }

      return github.hasCommit
        ? answered(args[1]?.split("/").at(-1) ?? "")
        : answered("", 1, "gh: No commit found for SHA (HTTP 422)");
    }

    if (group === "pr") {
      return answered("13\n");
    }

    const tag = args[2] ?? "";

    if (group === "release" && action === "view") {
      return github.releases.has(tag)
        ? answered(`{"tagName":"${tag}"}`)
        : answered("", 1, "release not found");
    }

    if (group === "release" && action === "create") {
      const target = args[args.indexOf("--target") + 1] ?? "";

      github.releases.set(tag, { args, notes: stdin ?? "", target });
      git(folder, "tag", tag, target);

      return answered(`https://github.com/${repository}/releases/tag/${tag}`);
    }

    return answered("", 1, `the stand-in does not know gh ${args.join(" ")}`);
  };

/** A request Peal's stand-in received. */
interface Received {
  readonly key: string | null;
  readonly authorization: string | null;
  readonly url: string;
  readonly body: unknown;
}

/** A stand-in for Peal's API: each request gets the next answer, the last one after the list ends. */
const peal = (answers: readonly (() => Response)[]) => {
  const received: Received[] = [];

  const fetch = async (input: Request | string | URL): Promise<Response> => {
    const request =
      input instanceof Request ? input : new Request(String(input));

    received.push({
      authorization: request.headers.get("authorization"),
      body: await request.json(),
      key: request.headers.get("idempotency-key"),
      url: request.url,
    });

    const answer = answers[Math.min(received.length, answers.length) - 1];

    if (answer === undefined) {
      throw new Error("No answer for the stand-in");
    }

    return answer();
  };

  return {
    fetch: Object.assign(fetch, { preconnect: globalThis.fetch.preconnect }),
    received,
  };
};

const json = (status: number, body: Readonly<Record<string, string>>) => () =>
  Response.json(body, { status });

const created = (status = "scheduled") =>
  json(200, { id: crypto.randomUUID(), status });

/** The answer Peal kept from the first request under a key, given back. */
const replayed =
  (status = "scheduled") =>
  () =>
    Response.json(
      { id: "post-synthetic-1", status },
      { headers: { "peal-idempotent-replay": "true" }, status: 200 }
    );

/** Peal's refusal while an earlier request holds the key. */
const inUse = () =>
  Response.json(
    {
      _tag: "IdempotencyKeyInUse",
      code: "idempotency_key_in_use",
      message: "Synthetic",
      requestId: "r",
    },
    { headers: { "retry-after": "2" }, status: 409 }
  );

const noAnswer = () => {
  throw new TypeError("fetch failed");
};

const accounts = "account-synthetic-1, account-synthetic-2";

const postingEnv: Context["env"] = {
  PEAL_CHANGELOG_API_KEY: "peal_synthetic_key",
  PEAL_CHANGELOG_API_URL: "https://peal.example",
  PEAL_CHANGELOG_TARGETS: accounts,
};

/** The message a promise is rejected with, or "" when it resolves. */
const failure = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;

    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

const contextOf = (
  folder: string,
  github: GitHub,
  fetch: typeof globalThis.fetch,
  env: Context["env"] = postingEnv
) => {
  const lines: string[] = [];

  const context: Context = {
    date: "2026-12-01",
    env,
    fetch,
    log: (line) => {
      lines.push(line);
    },
    remote: folder,
    repo: folder,
    run: withGitHub(folder, github),
    sleep: async () => {},
  };

  return { context, lines };
};

const gitHub = (): GitHub => ({
  calls: [],
  hasCommit: true,
  push: "true",
  releases: new Map(),
});

describe("what posts", () => {
  it("names each post's key after the entry and the account, the same on every run", () => {
    expect(idempotencyKey("queues", "account-synthetic-1")).toBe(
      "changelog-queues-account-synthetic-1"
    );

    const long = idempotencyKey("x".repeat(300), "account-synthetic-1");

    expect(long.length).toBeLessThanOrEqual(255);
    expect(long).toBe(idempotencyKey("x".repeat(300), "account-synthetic-1"));
    expect(long).not.toBe(
      idempotencyKey("x".repeat(300), "account-synthetic-2")
    );
  });

  it("reads the accounts separated by commas, spaces or lines, each once", () => {
    expect(targetsOf("a, b\nc  a,,")).toEqual(["a", "b", "c"]);
    expect(targetsOf("")).toEqual([]);
    expect(targetsOf(undefined)).toEqual([]);
  });

  it("posts each entry with a post on each account, and leaves the others out", () => {
    expect(
      postsOf(
        [
          {
            slug: "queues",
            text: "Queues. https://peal.social/changelog#queues",
          },
          { slug: "quiet" },
        ],
        ["a", "b"]
      )
    ).toEqual([
      {
        key: "changelog-queues-a",
        slug: "queues",
        socialAccountId: "a",
        text: "Queues. https://peal.social/changelog#queues",
      },
      {
        key: "changelog-queues-b",
        slug: "queues",
        socialAccountId: "b",
        text: "Queues. https://peal.social/changelog#queues",
      },
    ]);
  });
});

describe("sending a post", () => {
  const post: Post = {
    key: "changelog-queues-account-synthetic-1",
    slug: "queues",
    socialAccountId: "account-synthetic-1",
    text: "Queues are here. https://peal.social/changelog#queues",
  };

  const sending = (answers: readonly (() => Response)[]) => {
    const api = peal(answers);
    const waits: number[] = [];

    const sender = {
      peal: createPeal({
        apiKey: "peal_synthetic_key",
        baseUrl: "https://peal.example",
        fetch: api.fetch,
      }),
      sleep: async (milliseconds: number) => {
        waits.push(milliseconds);
        await Promise.resolve();
      },
    };

    const send = async () => await sendPost(sender, post);

    /** What became of the post, by its kind alone. */
    const kind = async () => {
      const outcome = await send();

      return outcome.kind;
    };

    return { api, kind, send, waits };
  };

  it("sends it now, to its account alone, under its key", async () => {
    const { api, kind } = sending([created()]);

    expect(await kind()).toBe("posted");
    expect(api.received).toEqual([
      {
        authorization: "Bearer peal_synthetic_key",
        body: {
          content: { parts: [{ text: post.text }] },
          schedule: { type: "now" },
          targets: [{ socialAccountId: "account-synthetic-1" }],
        },
        key: post.key,
        url: "https://peal.example/api/v1/posts",
      },
    ]);
  });

  it("sends the same request under the same key after an answer that never came", async () => {
    const { api, kind, waits } = sending([
      noAnswer,
      json(503, { _tag: "Unavailable" }),
      created(),
    ]);

    expect(await kind()).toBe("posted");
    expect(api.received).toHaveLength(3);
    expect(new Set(api.received.map(({ key }) => key))).toEqual(
      new Set([post.key])
    );
    expect(
      new Set(api.received.map(({ body }) => JSON.stringify(body))).size
    ).toBe(1);
    expect(waits).toEqual([...retryDelays]);
  });

  it("says it may have been made when no answer comes at all", async () => {
    const { api, send } = sending([noAnswer]);

    expect(await send()).toEqual({ kind: "unconfirmed", status: -1 });
    expect(api.received).toHaveLength(retryDelays.length + 1);
  });

  it("takes the first answer, given back under its key, as a post made before", async () => {
    const { api, send } = sending([replayed()]);

    const outcome = await send();

    expect(outcome).toEqual({ kind: "madeBefore", postId: "post-synthetic-1" });
    expect(outcomeLine(post, outcome)).toContain("post post-synthetic-1");
    expect(api.received).toHaveLength(1);
  });

  it("still says a post given back waits for an approval", async () => {
    const { send } = sending([replayed("pendingApproval")]);

    expect(await send()).toEqual({
      kind: "waiting",
      postId: "post-synthetic-1",
    });
  });

  it("tries again while an earlier request still holds its key", async () => {
    // The first request was cut off: Peal holds its key for a minute, so
    // the next try waits that minute out.
    const freed = sending([noAnswer, inUse, created()]);

    expect(await freed.kind()).toBe("posted");
    expect(freed.api.received).toHaveLength(3);
    expect(freed.waits).toEqual([...retryDelays.slice(0, 1), keyHeldDelay]);

    const held = sending([inUse]);

    expect(await held.send()).toEqual({ kind: "unconfirmed", status: 409 });
    expect(held.api.received).toHaveLength(retryDelays.length + 1);
    expect(held.waits).toEqual(retryDelays.map(() => keyHeldDelay));
  });

  it("takes a key Peal knows as a post made before, and never tries again", async () => {
    const { api, send } = sending([
      json(409, {
        _tag: "IdempotencyKeyReused",
        code: "idempotency_key_reused",
        message: "Synthetic",
        requestId: "r",
      }),
    ]);

    expect(await send()).toEqual({ kind: "madeBefore" });
    expect(api.received).toHaveLength(1);
  });

  it("reports a refusal with its code, and never tries again", async () => {
    const { api, send } = sending([
      json(422, {
        _tag: "ContentRejected",
        code: "content_rejected",
        message: "Synthetic",
        requestId: "r",
      }),
    ]);

    expect(await send()).toEqual({
      code: "ContentRejected",
      kind: "refused",
      status: 422,
    });
    expect(api.received).toHaveLength(1);
  });

  it("says when the post waits for an approval", async () => {
    const { kind } = sending([created("pendingApproval")]);

    expect(await kind()).toBe("waiting");
  });
});

describe("the release after a deploy", () => {
  it("publishes the release of the deployed commit once, then each entry's post once on each account", async () => {
    const folder = synthetic();
    const head = git(folder, "rev-parse", "HEAD");
    const github = gitHub();
    const api = peal([created()]);
    const { context, lines } = contextOf(folder, github, api.fetch);

    const done = await publish(context, { dryRun: false });

    expect(done.kind).toBe("published");
    const release = github.releases.get("v2026.12.01");
    expect(release?.target).toBe(head);
    expect(release?.args).toContain("--latest=false");
    expect(release?.args).toContain(discussionCategory);
    expect(release?.notes).toContain("The queues");
    expect(release?.notes).toContain("The quiet");
    expect(api.received.map(({ key }) => key)).toEqual([
      "changelog-queues-account-synthetic-1",
      "changelog-queues-account-synthetic-2",
      "changelog-inbox-account-synthetic-1",
      "changelog-inbox-account-synthetic-2",
    ]);
    expect(api.received[0]?.body).toMatchObject({
      content: {
        parts: [
          { text: "Queues are here. https://peal.social/changelog#queues" },
        ],
      },
    });
    expect(lines.join("\n")).not.toContain("peal_synthetic_key");

    // A second deploy of the same commit: GitHub has its release, so release creation
    // is skipped while posts are ensured idempotently under the same Idempotency-Keys.
    const again = await publish(context, { dryRun: false });

    expect(again.kind).toBe("held");
    expect(github.calls.filter((args) => args[1] === "create")).toHaveLength(1);
    expect(api.received.slice(4).map(({ key }) => key)).toEqual(
      api.received.slice(0, 4).map(({ key }) => key)
    );

    // Sent again by hand: the same keys, so Peal makes nothing new.
    await postAgain(context, "v2026.12.01");

    expect(api.received.slice(8).map(({ key }) => key)).toEqual(
      api.received.slice(0, 4).map(({ key }) => key)
    );
  }, 60_000);

  it("resumes unsent posts idempotently when re-running publish after a partial failure and exits non-zero on failed posts", async () => {
    const folder = synthetic();
    const github = gitHub();

    // Run 1: post 1 succeeds, post 2 fails all retries (503 -> unconfirmed),
    // post 3 is refused (422), post 4 succeeds.
    const run1Api = peal([
      created(),
      json(503, { _tag: "Unavailable" }),
      json(503, { _tag: "Unavailable" }),
      json(503, { _tag: "Unavailable" }),
      json(422, { _tag: "ContentRejected" }),
      created(),
    ]);

    const run1 = contextOf(folder, github, run1Api.fetch);

    // CLI publish must fail (non-zero exit) when any release post failed.
    expect(await failure(runCli(["publish"], run1.context))).toContain(
      "2 release post(s) failed"
    );
    expect(github.releases.has("v2026.12.01")).toBe(true);
    expect(github.calls.filter((args) => args[1] === "create")).toHaveLength(1);

    // Run 2 (dry-run when GitHub release already exists): does NOT send any posts.
    const dryApi = peal([created()]);
    const dryRun = contextOf(folder, github, dryApi.fetch);
    const planned = await publish(dryRun.context, { dryRun: true });

    expect(planned).toEqual({ kind: "planned", posts: 4, tag: "v2026.12.01" });
    expect(dryApi.received).toHaveLength(0);

    // Run 3 (recovery re-run of `publish`): GitHub release already exists, so
    // `gh release create` is skipped, posts 1 & 4 get their first answers back (made before),
    // and previously failed posts 2 & 3 succeed under their original Idempotency-Keys!
    const run2Api = peal([replayed(), created(), created(), replayed()]);
    const run2 = contextOf(folder, github, run2Api.fetch);

    expect(await runCli(["publish"], run2.context)).toBe(0);
    expect(github.calls.filter((args) => args[1] === "create")).toHaveLength(1);
    expect(run2Api.received.map(({ key }) => key)).toEqual([
      "changelog-queues-account-synthetic-1",
      "changelog-queues-account-synthetic-2",
      "changelog-inbox-account-synthetic-1",
      "changelog-inbox-account-synthetic-2",
    ]);

    // `post <tag>` also fails (non-zero exit) when any post fails.
    const failPostApi = peal([
      replayed(),
      json(422, { _tag: "ContentRejected" }),
      replayed(),
      replayed(),
    ]);

    const failPost = contextOf(folder, github, failPostApi.fetch);

    expect(
      await failure(runCli(["post", "v2026.12.01"], failPost.context))
    ).toContain("1 release post(s) failed");
    expect(
      failedOutcomesOf([
        { kind: "posted", postId: "p1" },
        { kind: "madeBefore" },
        { kind: "waiting", postId: "p2" },
        { code: "ContentRejected", kind: "refused", status: 422 },
        { kind: "unconfirmed", status: 503 },
      ])
    ).toHaveLength(2);
  }, 60_000);

  it("ships only what is new since the last release, and nothing for a roll-back", async () => {
    const folder = synthetic();
    const github = gitHub();
    const api = peal([created()]);
    const { context } = contextOf(folder, github, api.fetch);

    await publish(context, { dryRun: false });
    addEntry(folder, "ads", "feat: ads (#14)", "Ads are here.");

    const next = await publish(
      { ...context, date: "2026-12-02" },
      { dryRun: false }
    );

    expect(next.kind).toBe("published");
    expect(github.releases.get("v2026.12.02")?.notes).not.toContain(
      "The queues"
    );
    expect(api.received.slice(4).map(({ key }) => key)).toEqual([
      "changelog-ads-account-synthetic-1",
      "changelog-ads-account-synthetic-2",
    ]);

    git(folder, "checkout", "--quiet", "--detach", "HEAD~2");

    expect(
      await publish({ ...context, date: "2026-12-02" }, { dryRun: false })
    ).toEqual({
      kind: "behind",
      newest: "v2026.12.02",
    });
    expect(github.releases.size).toBe(2);
    expect(api.received).toHaveLength(6);
  }, 60_000);

  it("publishes the release without posting when the key or the accounts are missing", async () => {
    const folder = synthetic();
    const github = gitHub();
    const api = peal([created()]);

    const { context, lines } = contextOf(folder, github, api.fetch, {
      PEAL_CHANGELOG_TARGETS: accounts,
    });

    const done = await publish(context, { dryRun: false });

    expect(done.kind).toBe("published");
    expect(github.releases.has("v2026.12.01")).toBe(true);
    expect(api.received).toHaveLength(0);
    expect(lines.join("\n")).toContain("PEAL_CHANGELOG_API_KEY is not set");
    expect(lines.join("\n")).toContain("production.sh post v2026.12.01");
  }, 60_000);

  it("says in a dry run what it would publish and post, and does neither", async () => {
    const folder = synthetic();
    const github = gitHub();
    const api = peal([created()]);
    const { context } = contextOf(folder, github, api.fetch);

    expect(await publish(context, { dryRun: true })).toEqual({
      kind: "planned",
      posts: 4,
      tag: "v2026.12.01",
    });
    expect(github.releases.size).toBe(0);
    expect(api.received).toHaveLength(0);
  }, 60_000);

  it("stops before the deploy when gh may not publish, or GitHub lacks the commit", async () => {
    const folder = synthetic();
    const api = peal([created()]);

    const readOnly = { ...gitHub(), push: "false" };

    expect(
      await failure(check(contextOf(folder, readOnly, api.fetch).context))
    ).toContain("gh cannot publish");

    const unpushed = { ...gitHub(), hasCommit: false };

    expect(
      await failure(check(contextOf(folder, unpushed, api.fetch).context))
    ).toContain("push it first");

    for (const github of [readOnly, unpushed]) {
      expect(github.calls.some((args) => args[1] === "create")).toBe(false);
    }
  }, 60_000);
});
