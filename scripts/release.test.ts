import { describe, expect, it } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";

import {
  changesFrom,
  parseReleaseArguments,
  pending,
  releasables,
  releasableNamed,
} from "./release.ts";
import { nextVersion, sectionOf, withSection } from "./semver.ts";

const changelog = `# peal-sdk

What changed in each release of the TypeScript SDK.

## 1.1.0

- Lists take a cursor.

## 1.0.0

- The first release.
`;

describe("nextVersion", () => {
  it("bumps a part, from the version package.json holds", () => {
    expect(nextVersion("1.2.3", "patch")).toBe("1.2.4");
    expect(nextVersion("1.2.3", "minor")).toBe("1.3.0");
    expect(nextVersion("1.2.3", "major")).toBe("2.0.0");
  });

  it("takes an exact version that is newer", () => {
    expect(nextVersion("0.9.9", "1.0.0")).toBe("1.0.0");
  });

  it("refuses a version that is not newer, and any other spec", () => {
    expect(() => nextVersion("1.2.3", "1.2.3")).toThrow("not newer");
    expect(() => nextVersion("1.2.3", "1.0.0")).toThrow("not newer");
    expect(() => nextVersion("1.2.3", "beta")).toThrow(
      "patch, minor, major or x.y.z"
    );
    expect(() => nextVersion("1.2", "patch")).toThrow("is not x.y.z");
  });
});

describe("sectionOf", () => {
  it("reads one version's entry, without its heading", () => {
    expect(sectionOf(changelog, "1.1.0")).toBe("- Lists take a cursor.");
    expect(sectionOf(changelog, "1.0.0")).toBe("- The first release.");
  });

  it("finds no entry for a version the changelog does not list", () => {
    expect(sectionOf(changelog, "1.2.0")).toBeUndefined();
    expect(sectionOf(changelog, "1.1")).toBeUndefined();
  });
});

describe("withSection", () => {
  it("puts the new entry above the newest one", () => {
    const next = withSection(changelog, "1.2.0", ["- Posts take a tag."]);

    expect(sectionOf(next, "1.2.0")).toBe("- Posts take a tag.");
    expect(next.indexOf("## 1.2.0")).toBeLessThan(next.indexOf("## 1.1.0"));
    expect(next.startsWith("# peal-sdk\n")).toBe(true);
  });

  it("starts the list of a changelog that has none", () => {
    const next = withSection("# peal-cli\n\nIntro.\n", "0.1.0", ["- First."]);

    expect(next).toBe("# peal-cli\n\nIntro.\n\n## 0.1.0\n\n- First.\n");
  });

  it("refuses a version the changelog lists already", () => {
    expect(() => withSection(changelog, "1.1.0", ["- Again."])).toThrow(
      "already"
    );
  });
});

describe("changesFrom", () => {
  it("lists the commits' subjects, features then fixes then the rest", () => {
    expect(
      changesFrom([
        "fix(sdk): the client keeps its base URL",
        "docs: the SDK's page",
        "feat(sdk)!: posts take a tag",
        "chore(deps): Alchemy at its latest release",
      ])
    ).toEqual([
      "- feat(sdk)!: posts take a tag",
      "- fix(sdk): the client keeps its base URL",
      "- docs: the SDK's page",
      "- chore(deps): Alchemy at its latest release",
    ]);
  });
});

describe("pending", () => {
  it("releases each package whose version has no tag yet", () => {
    expect(
      pending(
        [
          { name: "peal-sdk", version: "1.1.0" },
          { name: "peal-cli", version: "0.1.0" },
        ],
        new Set(["peal-sdk-v1.0.0", "peal-cli-v0.1.0"])
      )
    ).toEqual(["peal-sdk"]);
  });
});

describe("parseReleaseArguments", () => {
  it("reads each command", () => {
    expect(parseReleaseArguments(["plan"])).toEqual({ command: "plan" });
    expect(parseReleaseArguments(["notes", "peal-sdk"])).toEqual({
      command: "notes",
      name: "peal-sdk",
    });
    expect(parseReleaseArguments(["version", "peal-cli", "minor"])).toEqual({
      command: "version",
      name: "peal-cli",
      spec: "minor",
    });
    expect(parseReleaseArguments(["version", "peal-n8n", "patch"])).toEqual({
      command: "version",
      name: "peal-n8n",
      spec: "patch",
    });
    expect(parseReleaseArguments(["version", "peal-skills", "patch"])).toEqual({
      command: "version",
      name: "peal-skills",
      spec: "patch",
    });
  });

  it("refuses an unknown package or command", () => {
    expect(() => parseReleaseArguments(["notes", "peal-web"])).toThrow(
      "peal-sdk, peal-cli, peal-n8n or peal-skills"
    );
    expect(() => parseReleaseArguments(["publish"])).toThrow("Usage");
  });
});

describe("the released packages", () => {
  it("each have a version and a changelog entry for it", async () => {
    const root = path.resolve(import.meta.dirname, "..");

    const read = async (directory: string, file: string) =>
      await readFile(path.join(root, directory, file), "utf-8");

    const packages = await Promise.all(
      releasables.map(async ({ directory, manifest, name }) => ({
        directory,
        entries: await read(directory, "CHANGELOG.md"),
        manifest: await read(directory, manifest ?? "package.json"),
        name,
      }))
    );

    for (const { directory, entries, manifest, name } of packages) {
      const version = /"version": "(?<version>[^"]+)"/u.exec(manifest)
        ?.groups?.["version"];

      expect(version, name).toMatch(/^\d+\.\d+\.\d+$/u);
      expect(sectionOf(entries, version ?? ""), name).toBeString();
      expect(releasableNamed(name).directory).toBe(directory);
    }
  });

  it("keep each source that names their version in step with it", async () => {
    const root = path.resolve(import.meta.dirname, "..");

    const read = async (directory: string, file: string) =>
      await readFile(path.join(root, directory, file), "utf-8");

    const mirrored = releasables.filter(
      ({ mirrorSources }) => (mirrorSources ?? []).length > 0
    );

    expect(mirrored.map(({ name }) => name)).toContain("peal-sdk");

    const sources = await Promise.all(
      mirrored.flatMap(({ directory, manifest, mirrorSources, name }) =>
        (mirrorSources ?? []).map(async (relative) => ({
          label: `${name} ${relative}`,
          manifest: await read(directory, manifest ?? "package.json"),
          source: await read(directory, relative),
        }))
      )
    );

    for (const { label, manifest, source } of sources) {
      const version = /"version": "(?<version>[^"]+)"/u.exec(manifest)
        ?.groups?.["version"];

      expect(source, label).toContain(`"${version}"`);
    }
  });
});
