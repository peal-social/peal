// The images that build a front (the web app, the site and the docs, the
// docs server, the blog) install the workspace with `--filter`: Bun then
// needs the manifest of every workspace package the root and the filtered
// ones depend on, however far down, and refuses the install without one
// ("workspace … depends on … not on disk"). These tests follow each image's
// filters, and the root, which every install includes, through the
// workspaces `bun.lock` names, so a package that gains a workspace
// dependency, the root's included, fails here, not in a deploy.

import { readFileSync } from "node:fs";
import path from "node:path";

import { Schema } from "effect";
import { describe, expect, it } from "vitest";

const root = path.join(import.meta.dirname, "..", "..", "..");

const DependenciesSchema = Schema.optional(
  Schema.Record(Schema.String, Schema.String)
);

const LockfileSchema = Schema.Struct({
  workspaces: Schema.Record(
    Schema.String,
    Schema.Struct({
      name: Schema.String,
      dependencies: DependenciesSchema,
      devDependencies: DependenciesSchema,
      optionalDependencies: DependenciesSchema,
      peerDependencies: DependenciesSchema,
    })
  ),
});

// `bun.lock` is JSON with trailing commas.
const lockfile = Schema.decodeUnknownSync(
  Schema.fromJsonString(LockfileSchema)
)(
  readFileSync(path.join(root, "bun.lock"), "utf-8").replaceAll(
    /,(?<close>\s*[\]}])/gu,
    "$<close>"
  )
);

/** Every workspace the lockfile names, by name: its folder and the workspace packages it names. */
const workspace = new Map(
  Object.entries(lockfile.workspaces).map(([folder, entry]) => [
    entry.name,
    {
      folder,
      named: Object.entries({
        ...entry.dependencies,
        ...entry.devDependencies,
        ...entry.optionalDependencies,
        ...entry.peerDependencies,
      })
        .filter(([, version]) => version.startsWith("workspace:"))
        .map(([name]) => name),
    },
  ])
);

const rootName = lockfile.workspaces[""]?.name ?? "";

/** The folders of `names` and of every workspace package they depend on. */
const foldersOf = (names: readonly string[]): string[] => {
  const seen = new Set<string>();
  const waiting = [...names];

  for (let name = waiting.pop(); name !== undefined; name = waiting.pop()) {
    if (!seen.has(name)) {
      seen.add(name);
      waiting.push(...(workspace.get(name)?.named ?? []));
    }
  }

  // The root is the build context itself, copied with `bun.lock`.
  return [...seen].flatMap((name) => {
    const folder = workspace.get(name)?.folder;

    return folder === undefined || folder === "" ? [] : [folder];
  });
};

const dockerfileOf = (file: string): string =>
  readFileSync(path.join(import.meta.dirname, "..", file), "utf-8");

const instructionsOf = (dockerfile: string, keyword: string): string[] =>
  dockerfile
    .replaceAll("\\\n", " ")
    .split("\n")
    .filter((line) => line.startsWith(`${keyword} `))
    .map((line) => line.slice(keyword.length + 1).trim());

describe.each([
  "web.Dockerfile",
  "static.Dockerfile",
  "docs.Dockerfile",
  "blog.Dockerfile",
])("%s", (file) => {
  const dockerfile = dockerfileOf(file);

  const installs = instructionsOf(dockerfile, "RUN").filter((run) =>
    run.includes("bun install")
  );

  const filtered = [
    ...new Set(
      installs.flatMap((run) =>
        [...run.matchAll(/--filter (?<name>\S+)/gu)].flatMap(
          (match) => match.groups?.["name"] ?? []
        )
      )
    ),
  ];

  const copies = instructionsOf(dockerfile, "COPY");

  const times = (copy: string): number =>
    copies.filter((other) => other === copy).length;

  it("installs named workspace packages", () => {
    expect(installs.length).toBeGreaterThan(0);
    expect(filtered.length).toBeGreaterThan(0);
  });

  it("names workspaces the lockfile has", () => {
    expect(workspace.has(rootName)).toBeTruthy();
    expect(filtered.filter((name) => !workspace.has(name))).toStrictEqual([]);
  });

  it("copies the manifest of every workspace package the root and its filters install, before each install", () => {
    expect(
      foldersOf([rootName, ...filtered]).filter(
        (folder) =>
          times(`${folder}/package.json ${folder}/`) !== installs.length
      )
    ).toStrictEqual([]);
  });

  it("copies the sources of every workspace package it builds, once", () => {
    expect(
      foldersOf(filtered).filter((folder) => times(`${folder} ${folder}`) !== 1)
    ).toStrictEqual([]);
  });
});
