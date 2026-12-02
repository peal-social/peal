import { describe, expect, it } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";

import {
  addAwaited,
  awaitedPackages,
  behind,
  decidePr,
  movePin,
  newestServed,
  parseArguments,
  parsePin,
  pendingPrs,
  pinnedCommits,
  pinUrl,
  pinsOf,
  previewCommit,
  refusedPrs,
  relevant,
  rewriteManifest,
  scopeOf,
  summary,
} from "./upstream-builds.ts";

const content = "a".repeat(64);
const moved = "b".repeat(64);

const manifest = `{
  "name": "example",
  "dependencies": {
    "@alchemy.run/domain": "https://pkg.alchemy.run/@alchemy.run/domain/449ba5c",
    "@distilled.cloud/core": "https://pkg.distilled.cloud/@distilled.cloud/core/-/${content}.tgz",
    "@distilled.cloud/posthog": "https://pkg.distilled.cloud/@distilled.cloud/posthog/b62da67",
    "effect": "4.1.7"
  },
  "devDependencies": {
    "alchemy": "https://pkg.alchemy.run/alchemy/449ba5c"
  }
}
`;

const resolveContent = async (url: string): Promise<string> => {
  await Promise.resolve();

  if (url !== "https://pkg.distilled.cloud/@distilled.cloud/core/5e629df") {
    throw new Error(`unexpected ${url}`);
  }

  return moved;
};

describe("parsePin", () => {
  it("reads a pin by commit", () => {
    expect(
      parsePin("https://pkg.alchemy.run/@alchemy.run/domain/449ba5c")
    ).toEqual({
      commit: "449ba5c",
      kind: "commit",
      name: "@alchemy.run/domain",
      upstream: "alchemy",
    });
  });

  it("reads an unscoped package and a pin by content", () => {
    expect(parsePin("https://pkg.alchemy.run/alchemy/449ba5c")).toEqual({
      commit: "449ba5c",
      kind: "commit",
      name: "alchemy",
      upstream: "alchemy",
    });
    expect(
      parsePin(
        `https://pkg.distilled.cloud/@distilled.cloud/core/-/${content}.tgz`
      )
    ).toEqual({
      kind: "content",
      name: "@distilled.cloud/core",
      sha256: content,
      upstream: "distilled",
    });
  });

  it("leaves other specifiers alone", () => {
    expect(parsePin("4.1.7")).toBeUndefined();
    expect(parsePin("workspace:*")).toBeUndefined();
    expect(parsePin("file:../local/package.tgz")).toBeUndefined();
    expect(parsePin("https://example.com/alchemy/449ba5c")).toBeUndefined();
  });

  it("refuses a floating tag, whose bytes change under the lockfile", () => {
    expect(() =>
      parsePin("https://pkg.distilled.cloud/@distilled.cloud/s3/branch:main")
    ).toThrow("floating");
    expect(() =>
      parsePin("https://pkg.distilled.cloud/@distilled.cloud/linkedin/pr:2029")
    ).toThrow("floating");
  });

  it("reads a pull request's build, by its number and commit", () => {
    const specifier =
      "https://pkg.distilled.cloud/@distilled.cloud/linkedin/pr:2029:8ef285b";

    const pin = parsePin(specifier);

    expect(pin).toEqual({
      commit: "8ef285b",
      kind: "pr",
      name: "@distilled.cloud/linkedin",
      pr: 2029,
      upstream: "distilled",
    });

    if (pin !== undefined) {
      expect(pinUrl(pin)).toBe(specifier);
    }
  });
});

describe("pinnedCommits", () => {
  it("finds one commit per upstream", () => {
    expect(pinnedCommits(pinsOf(manifest))).toEqual({
      alchemy: "449ba5c",
      distilled: "b62da67",
    });
  });

  it("leaves a pull request's build out of main's commit", () => {
    const pins = [
      ...pinsOf(manifest),
      {
        commit: "8ef285b",
        kind: "pr" as const,
        name: "@distilled.cloud/linkedin",
        pr: 2029,
        upstream: "distilled" as const,
      },
    ];

    expect(pinnedCommits(pins).distilled).toBe("b62da67");
  });

  it("refuses two commits for one upstream", () => {
    const pins = [
      ...pinsOf(manifest),
      {
        commit: "1234567",
        kind: "commit" as const,
        name: "@alchemy.run/sql",
        upstream: "alchemy" as const,
      },
    ];

    expect(() => pinnedCommits(pins)).toThrow("several commits");
  });
});

describe("rewriteManifest", () => {
  it("moves pins by commit and by content, and keeps the layout", async () => {
    const after = await rewriteManifest(
      manifest,
      { distilled: "5e629df" },
      resolveContent
    );

    expect(after).toBe(
      manifest
        .replace(`core/-/${content}.tgz`, `core/-/${moved}.tgz`)
        .replace("posthog/b62da67", "posthog/5e629df")
    );
  });

  it("changes nothing when no upstream moves", async () => {
    expect(await rewriteManifest(manifest, {}, resolveContent)).toBe(manifest);
  });
});

const prPin = {
  commit: "8ef285b",
  kind: "pr" as const,
  name: "@distilled.cloud/linkedin",
  pr: 2029,
  upstream: "distilled" as const,
};

const prUrl =
  "https://pkg.distilled.cloud/@distilled.cloud/linkedin/pr:2029:8ef285b";

const withPr = manifest.replace(
  '"effect": "4.1.7"',
  `"@distilled.cloud/linkedin": "${prUrl}",\n    "effect": "4.1.7"`
);

// A preview comment of the registry's bot, as it writes or edits it.
const preview = (commit: string, updated: string) => ({
  body: `<!-- pkg-preview-comment -->\n\npnpm install https://pkg.distilled.cloud/@distilled.cloud/core/pr:2029:${commit}\n`,
  updated_at: updated,
});

const merged = { merged: true, open: false, preview: "8ef285b" };
const open = { merged: false, open: true, preview: "8ef285b" };

describe("a pull request's build", () => {
  it("stays while its pull request is open and has no newer build", () => {
    expect(decidePr(prPin, open, undefined)).toEqual({
      action: "keep",
      note: "@distilled.cloud/linkedin: pull request #2029 is open, on its newest build 8ef285b",
    });
    expect(
      decidePr(
        prPin,
        { ...open, preview: "8ef285ba0c917f8b52f76281b1ca7f7ebdd2b802" },
        undefined
      ).action
    ).toBe("keep");
    expect(
      decidePr(prPin, { ...open, preview: undefined }, undefined).action
    ).toBe("keep");
  });

  it("follows its pull request's newer build", () => {
    expect(decidePr(prPin, { ...open, preview: "c0ffee1" }, undefined)).toEqual(
      {
        action: "move",
        note: "@distilled.cloud/linkedin: pull request #2029 is open, moves to its newer build c0ffee1",
        to: { ...prPin, commit: "c0ffee1" },
      }
    );
  });

  it("moves to main's build once its pull request is merged and main's build has it", () => {
    expect(decidePr(prPin, merged, "5e629df")).toEqual({
      action: "move",
      note: "@distilled.cloud/linkedin: pull request #2029 is merged, moves to main's build 5e629df",
      to: {
        commit: "5e629df",
        kind: "commit",
        name: "@distilled.cloud/linkedin",
        upstream: "distilled",
      },
    });
    expect(decidePr(prPin, merged, undefined)).toEqual({
      action: "keep",
      note: "@distilled.cloud/linkedin: pull request #2029 is merged, waiting for a build of main that has it",
    });
  });

  it("refuses a pull request closed without merging, naming the package and the pull request", () => {
    const decision = decidePr(
      prPin,
      { merged: false, open: false, preview: "8ef285b" },
      "5e629df"
    );

    expect(decision.action).toBe("refuse");
    expect(decision.note).toContain("@distilled.cloud/linkedin");
    expect(decision.note).toContain("#2029");
    expect(decision.note).toContain("closed without merging");
  });

  it("says which pins move and which are refused", () => {
    const entries = [
      { decision: decidePr(prPin, open, undefined), pin: prPin },
      {
        decision: decidePr(prPin, { ...open, preview: "c0ffee1" }, undefined),
        pin: prPin,
      },
      {
        decision: decidePr(
          prPin,
          { merged: false, open: false, preview: undefined },
          undefined
        ),
        pin: prPin,
      },
    ];

    expect(pendingPrs(entries)).toHaveLength(1);
    expect(refusedPrs(entries)).toHaveLength(1);
  });

  it("reads the newest build the registry announced on the pull request", () => {
    expect(
      previewCommit(
        [
          preview("1111111", "2026-12-01T10:00:00Z"),
          preview("2222222", "2026-12-01T12:00:00Z"),
          {
            body: "an install of pr:2029:3333333 in a reviewer's comment",
            updated_at: "2026-12-01T13:00:00Z",
          },
        ],
        2029
      )
    ).toBe("2222222");
    expect(
      previewCommit([preview("1111111", "2026-12-01T10:00:00Z")], 12)
    ).toBeUndefined();
    expect(previewCommit([], 2029)).toBeUndefined();
  });

  it("moves a pull request's build only as its decision says", async () => {
    const decisions = new Map([[prUrl, decidePr(prPin, merged, "5e629df")]]);

    const after = await rewriteManifest(
      withPr,
      { distilled: "5e629df" },
      resolveContent,
      decisions
    );

    expect(after).toContain(
      '"@distilled.cloud/linkedin": "https://pkg.distilled.cloud/@distilled.cloud/linkedin/5e629df"'
    );

    const kept = await rewriteManifest(
      withPr,
      { distilled: "5e629df" },
      resolveContent
    );

    expect(kept).toContain(`"${prUrl}"`);
    expect(kept).toContain("posthog/5e629df");
  });

  it("lists the pull requests' builds that move in the pull request's body", () => {
    const body = summary(
      [],
      ["core"],
      [{ decision: decidePr(prPin, merged, "5e629df"), pin: prPin }]
    );

    expect(body).toContain("## Pull requests' builds");
    expect(body).toContain(
      "[#2029](https://github.com/alchemy-run/distilled/pull/2029)"
    );
    expect(body).toContain("moves to main's build 5e629df");
  });
});

describe("movePin", () => {
  it("asks the registry for the content a new commit serves", async () => {
    const pin = parsePin(
      `https://pkg.distilled.cloud/@distilled.cloud/core/-/${content}.tgz`
    );

    expect(pin).toBeDefined();

    if (pin !== undefined) {
      expect(await movePin(pin, "5e629df", resolveContent)).toEqual({
        kind: "content",
        name: "@distilled.cloud/core",
        sha256: moved,
        upstream: "distilled",
      });
    }
  });
});

describe("newestServed", () => {
  it("walks back from main's head to the newest commit with a build", async () => {
    const asked: string[] = [];

    const served = await newestServed(["c3", "c2", "c1"], async (commit) => {
      await Promise.resolve();
      asked.push(commit);

      return commit === "c2";
    });

    expect(served).toBe("c2");
    expect(asked).toEqual(["c3", "c2"]);
  });

  it("finds nothing when no commit is served", async () => {
    expect(
      await newestServed(["c1"], async () => {
        await Promise.resolve();

        return false;
      })
    ).toBeUndefined();
  });
});

describe("behind", () => {
  it("is empty when the pins are on main's newest build", () => {
    expect(
      behind({
        latest: { alchemy: "449ba5c", distilled: "5e629df" },
        pinned: { alchemy: "449ba5c", distilled: "5e629df" },
      })
    ).toEqual([]);
  });

  it("names each upstream that moved", () => {
    expect(
      behind({
        latest: { alchemy: "449ba5c", distilled: "5e629df" },
        pinned: { alchemy: "449ba5c", distilled: "b62da67" },
      })
    ).toEqual(["distilled"]);
  });
});

describe("the pull request's body", () => {
  const move = {
    commits: [
      {
        sha: "1".repeat(40),
        title: "feat(posthog): update to the latest spec",
      },
      { sha: "2".repeat(40), title: "feat(gcp)!: update to the latest spec" },
      { sha: "3".repeat(40), title: "fix: retry on 429 everywhere" },
    ],
    from: "b62da67",
    to: "5e629df",
    upstream: "distilled" as const,
  };

  it("reads a commit's scope", () => {
    expect(scopeOf("feat(gcp)!: update")).toBe("gcp");
    expect(scopeOf("fix: retry")).toBeUndefined();
  });

  it("lists distilled's commits for the SDKs Peal installs, and counts the others", () => {
    const { listed, others } = relevant(move, ["core", "posthog"]);
    expect(listed.map((commit) => commit.title)).toEqual([
      "feat(posthog): update to the latest spec",
      "fix: retry on 429 everywhere",
    ]);
    expect(others).toBe(1);
  });

  it("says where each upstream moved, with a link to compare", () => {
    const body = summary([move], ["core", "posthog"]);
    expect(body).toContain("## distilled: `b62da67` to `5e629df`");
    expect(body).toContain(
      "https://github.com/alchemy-run/distilled/compare/b62da67...5e629df"
    );
    expect(body).toContain("and 1 commit for SDKs Peal does not install");
    expect(body).not.toContain("gcp");
  });
});

describe("the arguments", () => {
  it("reads --check, --summary and --no-install", () => {
    expect(parseArguments(["--check"])).toStrictEqual({
      check: true,
      install: true,
      summary: undefined,
    });
    expect(parseArguments(["--summary", "body.md", "--no-install"])).toEqual({
      check: false,
      install: false,
      summary: "body.md",
    });
    expect(() => parseArguments(["--summary"])).toThrow("needs a file");
  });
});

describe("the awaited packages", () => {
  const awaited = {
    manifest: "packages/peal-n8n-e2e/package.json",
    name: "@distilled.cloud/n8n",
    upstream: "distilled",
  } as const;

  const before = `{
  "name": "peal-n8n-e2e",
  "private": true,
  "devDependencies": {
    "@alchemy.run/domain": "https://pkg.alchemy.run/@alchemy.run/domain/0cd4236",
    "effect": "4.1.7",
    "typescript": "7.0.2"
  }
}
`;

  it("adds one to its devDependencies, pinned at the commit, in name order", () => {
    expect(addAwaited(before, awaited, "1234abc")).toBe(`{
  "name": "peal-n8n-e2e",
  "private": true,
  "devDependencies": {
    "@alchemy.run/domain": "https://pkg.alchemy.run/@alchemy.run/domain/0cd4236",
    "@distilled.cloud/n8n": "https://pkg.distilled.cloud/@distilled.cloud/n8n/1234abc",
    "effect": "4.1.7",
    "typescript": "7.0.2"
  }
}
`);
  });

  it("leaves a manifest that names it already", () => {
    const added = addAwaited(before, awaited, "1234abc");

    expect(addAwaited(added, awaited, "5678def")).toBe(added);
  });

  it("waits for the n8n run's SDK in a private manifest, which may name it already", async () => {
    const root = path.resolve(import.meta.dirname, "..");

    expect(awaitedPackages.map((entry) => entry.name)).toContain(
      "@distilled.cloud/n8n"
    );

    // The daily update adds each package to its manifest while this list
    // still names it, so the test holds whether the manifest names it or
    // not: that update must pass its own tests.
    const manifests = await Promise.all(
      awaitedPackages.map(
        async (entry) =>
          await readFile(path.join(root, entry.manifest), "utf-8")
      )
    );

    for (const text of manifests) {
      expect(text).toContain('"private": true');
    }
  });
});
