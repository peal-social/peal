// The images that build a front (the web app, the site and the docs, the
// docs server, the blog) install the workspace with `--filter`: Bun then
// needs the manifest of every workspace package the filtered ones depend
// on, however far down, and refuses the install without one ("workspace
// … depends on … not on disk"). These tests follow each image's filters
// through the packages' manifests, so a package that gains a workspace
// dependency fails here, not in a deploy.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { Schema } from "effect";
import { describe, expect, it } from "vitest";

const root = path.join(import.meta.dirname, "..", "..", "..");

const ManifestSchema = Schema.Struct({
  name: Schema.String,
  dependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});

const decodeManifest = Schema.decodeUnknownSync(
  Schema.fromJsonString(ManifestSchema)
);

/** Every workspace package, by name: its folder and the workspace packages it names. */
const workspace = new Map(
  ["packages", "packages/peal-domain", "packages/peal-stacks"].flatMap(
    (parent) =>
      readdirSync(path.join(root, parent), { withFileTypes: true }).flatMap(
        (entry) => {
          const folder = `${parent}/${entry.name}`;
          const file = path.join(root, folder, "package.json");

          if (!(entry.isDirectory() && existsSync(file))) {
            return [];
          }

          const manifest = decodeManifest(readFileSync(file, "utf-8"));

          const named = Object.entries({
            ...manifest.dependencies,
            ...manifest.devDependencies,
          })
            .filter(([, version]) => version.startsWith("workspace:"))
            .map(([name]) => name);

          return [[manifest.name, { folder, named }] as const];
        }
      )
  )
);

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

  return [...seen].flatMap((name) => {
    const folder = workspace.get(name)?.folder;

    return folder === undefined ? [] : [folder];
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

  it("copies the manifest of every workspace package it installs, before each install", () => {
    expect(
      foldersOf(filtered).filter(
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
