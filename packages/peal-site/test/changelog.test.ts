// The release notes and what the site's Changelog page knows of the
// releases, from a synthetic repository's history: what makes a change, how
// releases are named, which entries a release ships, and what the page
// knows without Git or tags.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { changeOf } from "../src/changelog/changes.ts";
import { englishEntriesFolder } from "../src/changelog/entry.ts";
import {
  releaseFile,
  shippedFromFile,
  shippedOf,
} from "../src/changelog/file.ts";
import { firstReleaseSummary } from "../src/changelog/first-release.ts";
import {
  canShipOn,
  emptyHistory,
  historyFromGit,
  mergedSinceLastRelease,
  repository,
  upcoming,
} from "../src/changelog/history.ts";
import type { Upcoming } from "../src/changelog/history.ts";
import { loadShipped } from "../src/changelog/load.ts";
import {
  capitalised,
  escapeMarkdown,
  releaseNotes,
} from "../src/changelog/render.ts";
import {
  compareVersions,
  nextVersion,
  tagOf,
  versionOfTag,
} from "../src/changelog/versions.ts";

const site = "https://peal.example";

/** A release the commit takes, or the test fails. */
const shipping = (next: Upcoming) => {
  if (next.kind === "behind") {
    throw new Error(`${next.newest} holds the commit: it takes no release`);
  }

  return next;
};

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { force: true, recursive: true });
  }
});

const scratch = (): string => {
  const folder = mkdtempSync(path.join(tmpdir(), "peal-changelog-"));
  folders.push(folder);

  return folder;
};

const git = (folder: string, ...args: string[]): string =>
  execFileSync(
    "git",
    [
      "-C",
      folder,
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
    { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }
  ).trim();

const headOf = (folder: string): string => git(folder, "rev-parse", "HEAD");

/** A repository with one empty commit per subject, older first. */
const repositoryOf = (subjects: readonly string[]): string => {
  const folder = scratch();
  git(folder, "init", "--quiet", "--initial-branch=main");

  for (const subject of subjects) {
    git(folder, "commit", "--quiet", "--allow-empty", "--message", subject);
  }

  return folder;
};

const entryText = (title: string, post?: string): string =>
  [
    "---",
    `title: ${title}`,
    "date: 2026-11-16",
    `summary: What ${title} brings.`,
    ...(post === undefined ? [] : [`post: ${post}`]),
    "---",
    "",
    "The body.",
    "",
  ].join("\n");

/** Commits an English entry (and its French one) under `subject`. */
const addEntry = (
  folder: string,
  name: string,
  title: string,
  subject: string,
  post?: string
): void => {
  for (const locale of ["en", "fr"]) {
    const entries = path.join(
      folder,
      englishEntriesFolder.replace(/en$/u, locale)
    );

    mkdirSync(entries, { recursive: true });
    writeFileSync(
      path.join(entries, name),
      entryText(title, locale === "en" ? post : undefined)
    );
  }

  git(folder, "add", "--all");
  git(folder, "commit", "--quiet", "--message", subject);
};

describe("changes", () => {
  it("takes features, fixes, performance and security, with their pull request", () => {
    expect(changeOf("feat(ads): Meta ads corrections (#127)")).toEqual({
      breaking: false,
      description: "Meta ads corrections",
      pull: 127,
      section: "features",
    });
    expect(changeOf("fix: the rate limit window (#125)")?.section).toBe(
      "fixes"
    );
    expect(changeOf("perf(server): fewer queries (#3)")?.section).toBe(
      "performance"
    );
    expect(changeOf("security: rotate the keys (#4)")?.section).toBe(
      "security"
    );
    expect(changeOf("fix(security): check the origin (#5)")?.section).toBe(
      "security"
    );
    expect(
      changeOf("chore(deps,security): bump a vulnerable package (#6)")?.section
    ).toBe("security");
    expect(changeOf("feat(sdk)!: rename a method (#7)")?.breaking).toBe(true);
  });

  it("drops the work-package codes that end a title", () => {
    for (const [subject, description] of [
      [
        "feat(ads): Meta ads corrections and the trial command (U4 steps 1-2) (#127)",
        "Meta ads corrections and the trial command",
      ],
      [
        "feat: Discord and Telegram as chat destinations (U15a) (#120)",
        "Discord and Telegram as chat destinations",
      ],
      [
        "feat: the rate limit by standing (T10) (#104)",
        "the rate limit by standing",
      ],
      ["feat: the site's frame (S0) (#70)", "the site's frame"],
      ["docs: tabs (D3) (#90)", undefined],
      [
        "fix: the sign-in follow-ups (P1 to P3) (#125)",
        "the sign-in follow-ups",
      ],
      ["fix: a follow-up (F1) (T2) (#9)", "a follow-up"],
      [
        "fix: alerts across gaps (#92 follow-up) (#95)",
        "alerts across gaps (#92 follow-up)",
      ],
      [
        "feat: a monthly ceiling (T9), with the follow-ups (#102)",
        "a monthly ceiling (T9), with the follow-ups",
      ],
      ["feat: videos in H264 (#8)", "videos in H264"],
    ] as const) {
      expect(changeOf(subject)?.description).toBe(description);
    }
  });

  it("leaves out the other types, and commits without a pull request", () => {
    for (const subject of [
      "chore: bump the dependencies (#1)",
      "test(publishing): wait for the first article (#129)",
      "ci: cache the browsers (#2)",
      "docs: the quickstart (#3)",
      "build: pin Bun (#4)",
      "style: format (#5)",
      "refactor: one class per file (#6)",
      "feat: a commit pushed without a pull request",
      "Merge branch 'feat/cli' into integrate/wave-e",
      "Production's apps, the legal pages filled in (#65)",
    ]) {
      expect(changeOf(subject)).toBeUndefined();
    }
  });
});

describe("versions", () => {
  it("names a day's releases vYYYY.MM.DD, then .2, .3", () => {
    expect(tagOf({ date: "2026-11-16", sequence: 1 })).toBe("v2026.11.16");
    expect(tagOf({ date: "2026-01-05", sequence: 2 })).toBe("v2026.01.05.2");
    expect(versionOfTag("v2026.01.05.2")).toEqual({
      date: "2026-01-05",
      sequence: 2,
    });
    expect(nextVersion([], "2026-11-16")).toEqual({
      date: "2026-11-16",
      sequence: 1,
    });
    expect(
      nextVersion(
        [
          { date: "2026-11-15", sequence: 1 },
          { date: "2026-11-16", sequence: 1 },
          { date: "2026-11-16", sequence: 2 },
        ],
        "2026-11-16"
      )
    ).toEqual({ date: "2026-11-16", sequence: 3 });
  });

  it("sorts a day's second release after its first, and the tenth after the ninth", () => {
    const tags = [
      "v2026.11.16.10",
      "v2026.11.17",
      "v2026.11.16",
      "v2026.11.16.9",
    ];

    const sorted = tags
      .flatMap((tag) => {
        const version = versionOfTag(tag);

        return version === undefined ? [] : [version];
      })
      .toSorted(compareVersions)
      .map((version) => tagOf(version));

    expect(sorted).toEqual([
      "v2026.11.16",
      "v2026.11.16.9",
      "v2026.11.16.10",
      "v2026.11.17",
    ]);
  });

  it("never takes an SDK's tag, or a day that is not one", () => {
    for (const tag of [
      "sdk-node-v0.3.0",
      "packages/peal-sdk/go/v0.3.0",
      "v0.3.0",
      "v2026.13.01",
      "v2026.02.30",
      "v2026.11.16.1",
      "v2026.11.16-2",
      "2026.11.16",
    ]) {
      expect(versionOfTag(tag)).toBeUndefined();
    }
  });
});

describe("markdown", () => {
  it("capitalises a plain first word, and keeps names as they are written", () => {
    expect(capitalised("keep the time zone")).toBe("Keep the time zone");
    expect(capitalised("first comments, and polls")).toBe(
      "First comments, and polls"
    );
    expect(capitalised("release.yml refuses a commit")).toBe(
      "release.yml refuses a commit"
    );
    expect(capitalised("per-account standing")).toBe("Per-account standing");
    expect(capitalised("peal.social as the handle")).toBe(
      "peal.social as the handle"
    );
    expect(capitalised("iOS uploads")).toBe("iOS uploads");
  });

  it("escapes what Markdown would read as markup, and keeps code spans", () => {
    expect(escapeMarkdown("PEAL_INBOX_MESSAGES on <Card> {x}")).toBe(
      "PEAL\\_INBOX\\_MESSAGES on \\<Card\\> \\{x\\}"
    );
    expect(escapeMarkdown("set `PEAL_ADS` to {read}")).toBe(
      "set `PEAL_ADS` to \\{read\\}"
    );
  });

  it("puts an @ name in a code span, so GitHub mentions no one, and keeps addresses", () => {
    expect(escapeMarkdown("publish @peal-social/n8n-nodes-peal 0.3")).toBe(
      "publish `@peal-social/n8n-nodes-peal` 0.3"
    );
    expect(escapeMarkdown("thanks @someone_else!")).toBe(
      "thanks `@someone_else`!"
    );
    expect(escapeMarkdown("write to hello@peal.social")).toBe(
      "write to hello@peal.social"
    );
    expect(escapeMarkdown("as `@peal-social/cli` says")).toBe(
      "as `@peal-social/cli` says"
    );
  });
});

describe("history", () => {
  const subjects = [
    "chore: set up the workspace",
    "feat: the first pull request (#1)",
    "fix(web): a fix (#2)",
    "chore: dependencies (#3)",
    "feat(sdk)!: a breaking one (#4)",
  ];

  it("gives the first release its entries and the summary written by hand", () => {
    const folder = repositoryOf(subjects);
    addEntry(
      folder,
      "2026-11-16-first.md",
      "The first entry",
      "docs: an entry (#5)",
      "Read about it."
    );

    const next = shipping(upcoming(folder, headOf(folder), "2026-11-16"));

    expect(next.kind).toBe("new");
    expect(next.release.tag).toBe("v2026.11.16");
    expect(next.release.changes).toEqual([]);
    expect(next.release.summary).toBe(firstReleaseSummary);
    expect(releaseNotes(next.release, repository, site)).toBe(
      [
        "## Highlights",
        "",
        "### [The first entry](https://peal.example/changelog#first)",
        "",
        "What The first entry brings.",
        "",
        `${firstReleaseSummary}\n`,
      ].join("\n")
    );
    expect(firstReleaseSummary).toMatch(/^Peal's first public release/u);
  });

  it("opens on the entries added since the last tag, then lists the pull requests in their sections", () => {
    const folder = repositoryOf(subjects);
    addEntry(folder, "2026-11-10-old.md", "An old entry", "docs: old (#6)");
    git(folder, "tag", "v2026.11.15", "HEAD");
    addEntry(
      folder,
      "2026-11-16-older.md",
      "Older",
      "feat: the first pull request (#7)",
      "The older post."
    );
    addEntry(
      folder,
      "2026-11-17-newer.md",
      "Newer *one*",
      "fix(web): a fix (#8)"
    );

    const next = shipping(upcoming(folder, headOf(folder), "2026-11-17"));

    expect(
      next.release.highlights.map(({ post, slug }) => ({ post, slug }))
    ).toEqual([
      { post: undefined, slug: "newer" },
      { post: "The older post.", slug: "older" },
    ]);
    expect(releaseNotes(next.release, repository, site)).toBe(
      [
        "## Highlights",
        "",
        "### [Newer \\*one\\*](https://peal.example/changelog#newer)",
        "",
        "What Newer \\*one\\* brings.",
        "",
        "### [Older](https://peal.example/changelog#older)",
        "",
        "What Older brings.",
        "",
        "## Features",
        "",
        "- The first pull request ([#7](https://github.com/peal-social/peal/pull/7))",
        "",
        "## Fixes",
        "",
        "- A fix ([#8](https://github.com/peal-social/peal/pull/8))",
        "",
      ].join("\n")
    );
  });

  it("lists the pull requests since the last tag, newest first, in their sections", () => {
    const folder = repositoryOf(subjects);
    git(folder, "tag", "v2026.11.15", "HEAD~4");

    const next = shipping(upcoming(folder, headOf(folder), "2026-11-16"));

    expect(releaseNotes(next.release, repository, site)).toBe(
      [
        "## Features",
        "",
        "- Breaking change: A breaking one ([#4](https://github.com/peal-social/peal/pull/4))",
        "- The first pull request ([#1](https://github.com/peal-social/peal/pull/1))",
        "",
        "## Fixes",
        "",
        "- A fix ([#2](https://github.com/peal-social/peal/pull/2))",
        "",
      ].join("\n")
    );
  });

  it("says when a release changes nothing", () => {
    const folder = repositoryOf(subjects);
    git(folder, "tag", "v2026.11.15", "HEAD");
    git(
      folder,
      "commit",
      "--quiet",
      "--allow-empty",
      "--message",
      "ci: x (#9)"
    );

    const next = shipping(upcoming(folder, headOf(folder), "2026-11-16"));

    expect(releaseNotes(next.release, repository, site)).toBe(
      "Maintenance only: nothing in this release changes how Peal works.\n"
    );
  });

  it("leaves out the pull requests it is told to", () => {
    const folder = repositoryOf(subjects);
    git(folder, "tag", "v2026.11.15", "HEAD~4");

    const next = shipping(
      upcoming(folder, headOf(folder), "2026-11-16", {
        excluded: new Set([1, 4]),
      })
    );

    expect(next.release.changes.map((change) => change.pull)).toEqual([2]);
  });

  it("starts the next release after the last tag, a day's second one with .2", () => {
    const folder = repositoryOf(subjects);
    git(folder, "tag", "v2026.11.16", "HEAD~2");
    git(folder, "tag", "sdk-node-v0.4.0", "HEAD~1");

    const next = shipping(upcoming(folder, headOf(folder), "2026-11-16"));

    expect(next.release.tag).toBe("v2026.11.16.2");
    expect(next.release.changes.map((change) => change.pull)).toEqual([4]);
    expect(next.history.releases.map((release) => release.tag)).toEqual([
      "v2026.11.16.2",
      "v2026.11.16",
    ]);
  });

  it("keeps the tag of a commit released already, whichever the day", () => {
    const folder = repositoryOf(subjects);
    git(folder, "tag", "--annotate", "--message", "Synthetic", "v2026.11.16");

    const next = shipping(upcoming(folder, headOf(folder), "2026-11-20"));

    expect(next.kind).toBe("tagged");
    expect(next.release.tag).toBe("v2026.11.16");
    expect(next.history.releases).toHaveLength(1);
  });

  it("refuses a day before the newest release", () => {
    const folder = repositoryOf(subjects);
    git(folder, "tag", "v2026.11.16", "HEAD~1");

    expect(() => upcoming(folder, headOf(folder), "2026-11-15")).toThrow(
      /before the newest release, v2026.11.16/u
    );
  });

  it("lists every pull request merged since the last release, to draft from", () => {
    const folder = repositoryOf(subjects);
    git(folder, "tag", "v2026.11.16", "HEAD~2");

    expect(mergedSinceLastRelease(folder, headOf(folder))).toEqual([
      "feat(sdk)!: a breaking one (#4)",
      "chore: dependencies (#3)",
    ]);
  });

  it("is empty without Git's tags or without a repository", () => {
    expect(historyFromGit(repositoryOf(subjects))).toEqual(emptyHistory);
    expect(historyFromGit(scratch())).toEqual(emptyHistory);
  });

  it("gives a roll-back to a commit the newest release holds no release", () => {
    const folder = repositoryOf(["chore: set up the workspace"]);
    git(folder, "tag", "v2026.11.16", "HEAD");
    git(
      folder,
      "commit",
      "--quiet",
      "--allow-empty",
      "--message",
      "fix: a (#1)"
    );
    addEntry(folder, "2026-11-17-big.md", "Big", "feat: big (#2)", "Big.");
    git(folder, "tag", "v2026.11.17", "HEAD");

    const next = upcoming(
      folder,
      git(folder, "rev-parse", "HEAD~1"),
      "2026-11-18"
    );

    expect(next).toMatchObject({ kind: "behind", newest: "v2026.11.17" });
    expect(next.history.releases.map(({ tag }) => tag)).toEqual([
      "v2026.11.17",
      "v2026.11.16",
    ]);
  });

  it("never repeats what an earlier release shipped, after a roll-back", () => {
    const folder = repositoryOf(["chore: set up the workspace"]);
    git(folder, "tag", "v2026.11.16", "HEAD");
    git(
      folder,
      "commit",
      "--quiet",
      "--allow-empty",
      "--message",
      "fix: a (#1)"
    );
    addEntry(folder, "2026-11-17-big.md", "Big", "feat: big (#2)", "Big.");
    git(folder, "tag", "v2026.11.17", "HEAD");
    // The roll-back ran with no release; main goes on.
    git(
      folder,
      "commit",
      "--quiet",
      "--allow-empty",
      "--message",
      "fix: c (#3)"
    );

    const next = shipping(upcoming(folder, headOf(folder), "2026-11-18"));

    expect(next.release.highlights).toEqual([]);
    expect(next.release.changes.map(({ pull }) => pull)).toEqual([3]);
  });

  it("lists a hotfix from an older release alone, without the entries of the releases after it", () => {
    const folder = repositoryOf(["chore: set up the workspace"]);
    git(folder, "tag", "v2026.11.16", "HEAD");
    addEntry(folder, "2026-11-17-big.md", "Big", "feat: big (#2)", "Big.");
    git(folder, "tag", "v2026.11.17", "HEAD");
    git(folder, "checkout", "--quiet", "-b", "hotfix", "v2026.11.16");
    git(
      folder,
      "commit",
      "--quiet",
      "--allow-empty",
      "--message",
      "fix: hot (#4)"
    );
    addEntry(folder, "2026-11-17-big.md", "Big", "docs: the entry again (#5)");

    const next = shipping(upcoming(folder, headOf(folder), "2026-11-18"));

    expect(next.release.tag).toBe("v2026.11.18");
    expect(next.release.highlights).toEqual([]);
    expect(next.release.changes.map(({ pull }) => pull)).toEqual([4]);
  });

  it("knows whether a release on a day would sort after every tag", () => {
    const folder = repositoryOf(["chore: set up the workspace"]);
    git(folder, "tag", "v2026.11.16", "HEAD");

    expect(canShipOn(folder, "2026-11-16")).toBe(true);
    expect(canShipOn(folder, "2026-11-15")).toBe(false);
  });
});

describe("the page's file", () => {
  it("names the entries each release shipped, reads back the file it writes, and refuses one it cannot read", () => {
    const folder = repositoryOf(["chore: set up the workspace"]);
    addEntry(folder, "2026-11-15-first.md", "First", "docs: first (#1)");
    git(folder, "tag", "v2026.11.16", "HEAD");
    addEntry(folder, "2026-11-17-second.md", "Second", "docs: second (#2)");

    const { history } = upcoming(folder, headOf(folder), "2026-11-17");
    const shipped = shippedOf(history);

    expect(
      shipped.releases.map(({ highlights, tag }) => ({ highlights, tag }))
    ).toEqual([
      { highlights: ["second"], tag: "v2026.11.17" },
      { highlights: ["first"], tag: "v2026.11.16" },
    ]);

    const file = path.join(scratch(), "changelog.json");
    writeFileSync(file, releaseFile(history));

    expect(shippedFromFile(file)).toEqual(shipped);

    expect(shippedFromFile(path.join(scratch(), "none.json"))).toBeUndefined();

    writeFileSync(file, JSON.stringify({ ...shipped, version: 2 }));
    expect(() => shippedFromFile(file)).toThrow(/not a release file/u);
  });

  it("reads the file in the site's folder, whatever folder the module runs from", () => {
    const siteFolder = scratch();

    const shipped = {
      releases: [
        {
          commit: "0".repeat(40),
          date: "2026-11-16",
          highlights: ["first"],
          tag: "v2026.11.16",
        },
      ],
      repository: "peal-social/peal",
    };

    writeFileSync(
      path.join(siteFolder, "changelog.json"),
      JSON.stringify({ ...shipped, version: 1 })
    );

    expect(loadShipped(siteFolder)).toEqual(shipped);
    expect(loadShipped(scratch())).toEqual(emptyHistory);
  });
});
