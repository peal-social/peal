// The release notes and what the site's Changelog page knows of the
// releases, from the repository's history (src/changelog/), for the app's release
// (scripts/app-release.ts at the root) and for a look before a release. Git
// is read locally, never fetched.
//
//   bun packages/peal-site/scripts/changelog.ts notes [--repo .] [--commit HEAD] [--date YYYY-MM-DD]
//     What a release of the commit would be named and hold, to read.
//   bun packages/peal-site/scripts/changelog.ts merged [--repo .] [--commit HEAD]
//     Every pull request merged since the last release, to draft an entry from.
//   bun packages/peal-site/scripts/changelog.ts release --repo <checkout> --commit <sha> [--date …] [--prefer-date …] [--write <file>]
//     The same as JSON for the app's release: {kind: "new" or "tagged", tag,
//     date, commit, notes, highlights}; {kind: "behind", newest} for a
//     commit the newest release holds, which takes no release; or
//     {kind: "unknown"} for a commit the checkout lacks. With --write, the
//     file the site reads, this release in it. --prefer-date names the day
//     an earlier run named this commit's release after, which it keeps
//     while a release on that day still sorts after every app tag.
//   bun packages/peal-site/scripts/changelog.ts history --repo <checkout> --write <file>
//     That file with the releases tagged so far alone.
//   --exclude "12 34" leaves those pull requests out (the release passes
//   the ones labelled no-changelog); --site https://peal.social is the
//   origin the highlights link to.
//   bun packages/peal-site/scripts/changelog.ts fingerprint
//     A hash of what the page would know of the releases, for Nx's cache.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { defaultSite, entryLink, socialText } from "../src/changelog/entry.ts";
import { releaseFile } from "../src/changelog/file.ts";
import {
  canShipOn,
  commitOf,
  historyFromGit,
  mergedSinceLastRelease,
  upcoming,
} from "../src/changelog/history.ts";
import type { History, Options } from "../src/changelog/history.ts";
import { loadShipped } from "../src/changelog/load.ts";
import { releaseNotes } from "../src/changelog/render.ts";
import { isDate, today } from "../src/changelog/versions.ts";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    commit: { default: "HEAD", type: "string" },
    date: { type: "string" },
    exclude: { default: "", type: "string" },
    "prefer-date": { default: "", type: "string" },
    repo: { default: ".", type: "string" },
    site: { default: defaultSite, type: "string" },
    write: { type: "string" },
  },
});

const fail = (message: string): never => {
  process.stderr.write(`changelog: ${message}\n`);
  process.exit(1);
};

// The pull requests labelled `no-changelog`, by number, separated by
// spaces, commas or lines, as `gh pr list --jq '.[].number'` prints them.
const excludedNumbers = values.exclude
  .split(/[\s,]+/u)
  .filter((part) => part !== "");

if (excludedNumbers.some((part) => !/^[1-9]\d*$/u.test(part))) {
  fail(`--exclude takes pull request numbers, not ${values.exclude}`);
}

const options: Options = { excluded: new Set(excludedNumbers.map(Number)) };

const preferred = values["prefer-date"];

for (const [name, day] of [
  ["--date", values.date ?? ""],
  ["--prefer-date", preferred],
] as const) {
  if (day !== "" && !isDate(day)) {
    fail(`${name} ${day} is not a day (YYYY-MM-DD)`);
  }
}

if (!/^https?:\/\/[^/\s]+\/?$/u.test(values.site)) {
  fail(`--site ${values.site} is not an origin, such as ${defaultSite}`);
}

/** The day a release would be named after. */
const dayOf = (): string =>
  preferred !== "" && canShipOn(values.repo, preferred)
    ? preferred
    : (values.date ?? today());

const write = (history: History): void => {
  if (values.write !== undefined) {
    writeFileSync(values.write, releaseFile(history));
  }
};

/** An entry the release ships, as Peal's accounts publish it. */
interface Published {
  readonly slug: string;
  /** Its post and its link; absent for an entry without a post. */
  readonly text?: string;
}

/** What the app's release reads. */
type Answer =
  | {
      readonly commit: string;
      readonly date: string;
      readonly highlights: readonly Published[];
      readonly kind: "new" | "tagged";
      readonly notes: string;
      readonly tag: string;
    }
  | { readonly kind: "behind"; readonly newest: string }
  | { readonly kind: "unknown" };

const print = (answer: Answer): void => {
  process.stdout.write(`${JSON.stringify(answer)}\n`);
};

const commitOrFail = (asJson: boolean): string | undefined => {
  const commit = commitOf(values.repo, values.commit);

  if (commit === undefined) {
    if (asJson) {
      print({ kind: "unknown" });

      return undefined;
    }

    fail(`${values.repo} holds no commit ${values.commit}`);
  }

  return commit;
};

const release = (asJson: boolean): void => {
  const commit = commitOrFail(asJson);

  if (commit === undefined) {
    return;
  }

  const next = upcoming(values.repo, commit, dayOf(), options);

  write(next.history);

  if (next.kind === "behind") {
    if (asJson) {
      print({ kind: "behind", newest: next.newest });
    } else {
      process.stdout.write(
        `${commit} comes before the newest release, ${next.newest}: it takes no release.\n`
      );
    }

    return;
  }

  const notes = releaseNotes(
    next.release,
    next.history.repository,
    values.site
  );

  if (asJson) {
    print({
      commit,
      date: next.release.date,
      highlights: next.release.highlights.map(({ post, slug }) =>
        post === undefined
          ? { slug }
          : { slug, text: socialText(post, entryLink(values.site, slug)) }
      ),
      kind: next.kind,
      notes,
      tag: next.release.tag,
    });

    return;
  }

  process.stdout.write(
    `${next.release.tag} (${next.kind === "tagged" ? "tagged already" : "next release"}), ${commit}, ${next.release.highlights.length} highlights, ${next.release.changes.length} changes\n\n${notes}`
  );
};

const merged = (): void => {
  const commit = commitOrFail(false);

  if (commit !== undefined) {
    const subjects = mergedSinceLastRelease(values.repo, commit);

    process.stdout.write(
      subjects.length === 0
        ? "Nothing merged since the last release.\n"
        : `${subjects.join("\n")}\n`
    );
  }
};

const [command = ""] = positionals;

switch (command) {
  case "notes": {
    release(false);
    break;
  }

  case "merged": {
    merged();
    break;
  }

  case "release": {
    release(true);
    break;
  }

  case "history": {
    if (values.write === undefined) {
      fail("history needs --write <file>");
    }

    write(historyFromGit(values.repo, options));
    break;
  }

  case "fingerprint": {
    const site = fileURLToPath(new URL("..", import.meta.url));

    process.stdout.write(
      `${createHash("sha256")
        .update(JSON.stringify(loadShipped(site)))
        .digest("hex")}\n`
    );
    break;
  }

  default: {
    fail("name a command: notes, merged, release, history or fingerprint");
  }
}
