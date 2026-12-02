import { describe, expect, it } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";

import {
  addAwaited,
  awaitedPackages,
  behind,
  movePin,
  newestServed,
  parseArguments,
  parsePin,
  pinnedCommits,
  pinsOf,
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
  });
});

describe("pinnedCommits", () => {
  it("finds one commit per upstream", () => {
    expect(pinnedCommits(pinsOf(manifest))).toEqual({
      alchemy: "449ba5c",
      distilled: "b62da67",
    });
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
