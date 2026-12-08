import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "@effect/vitest";
import { PlatformServices } from "alchemy/Util/PlatformServices";
import * as Effect from "effect/Effect";
import { copiedPaths, imageSources, treeTag, uncommittedPaths } from "../src/RepositoryImage.ts";

/** Runs one of the image's effects with the machine's files and processes. */
const run = <A>(effect: Effect.Effect<A, never, PlatformServices>) =>
  Effect.runPromise(effect.pipe(Effect.provide(PlatformServices)));

/** The images a server's stage builds from the repository (`Web.ts`, `Site.ts`, `DocsServer.ts`, `Blog.ts`). */
const images = ["web", "static", "docs", "blog"];

/** What every one of them copies from the root: an install's inputs and the compiler's settings. */
const rootInputs = ["package.json", "bun.lock", "patches", "tsconfig.base.json"];

describe("what an image's tag hashes", () => {
  it.each(images)(
    "the %s image's tag covers the root files its Dockerfile copies",
    async (name) => {
      const sources = await run(imageSources(name));
      expect(sources).toEqual(
        expect.arrayContaining([
          `packages/peal-stacks/stages/app/docker/${name}.Dockerfile`,
          ".dockerignore",
          ...rootInputs,
        ]),
      );
    },
  );

  it("reads every plain COPY, its sources and not its destination, and leaves out what comes from a stage", () => {
    const dockerfile = [
      "# syntax=docker/dockerfile:1",
      "FROM node AS build",
      "COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun",
      "COPY package.json bun.lock ./",
      "COPY --chown=node:node patches patches",
      "COPY packages/peal-ui/package.json \\",
      "  packages/peal-ui/",
      "COPY packages/peal-ui packages/peal-ui",
      "FROM nginx",
      "COPY --from=build /app/dist /usr/share/nginx/site",
      "COPY packages/peal-stacks/stages/app/docker/config/static/default.conf /etc/nginx/conf.d/default.conf",
    ].join("\n");
    expect(copiedPaths(dockerfile)).toEqual([
      "bun.lock",
      "package.json",
      "packages/peal-stacks/stages/app/docker/config/static/default.conf",
      "packages/peal-ui",
      "packages/peal-ui/package.json",
      "patches",
    ]);
  });

  it("refuses what it cannot read: ADD, and COPY in JSON form", () => {
    expect(() => copiedPaths("FROM node\nADD https://example.test/x.tar.gz /x\n")).toThrow(/ADD/u);
    expect(() => copiedPaths('FROM node\nCOPY ["a b", "/c"]\n')).toThrow(/COPY/u);
  });
});

describe("a tag names the commit, and a change not committed is seen", () => {
  const root = mkdtempSync(path.join(tmpdir(), "peal-repository-image-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=Synthetic", "-c", "user.email=synthetic@example.test", ...args],
      {
        cwd: root,
        encoding: "utf8",
      },
    );
  const repository = `${root}/`;
  git("init", "--quiet");
  mkdirSync(path.join(root, "packages", "app"), { recursive: true });
  writeFileSync(path.join(root, "bun.lock"), "lock 1\n");
  writeFileSync(path.join(root, "packages", "app", "index.ts"), "export {};\n");
  writeFileSync(path.join(root, "elsewhere.txt"), "unrelated\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "first");
  const paths = ["bun.lock", "packages/app"];

  it("a commit of the lockfile alone moves the tag", async () => {
    const before = await run(treeTag(paths, {}, repository));
    writeFileSync(path.join(root, "bun.lock"), "lock 2\n");
    git("commit", "--quiet", "-am", "lockfile");
    expect(await run(treeTag(paths, {}, repository))).not.toBe(before);
  });

  it("an edit, a staged change or a new file under the paths is uncommitted; one elsewhere is not", async () => {
    expect(await run(uncommittedPaths(paths, repository))).toEqual([]);
    writeFileSync(path.join(root, "elsewhere.txt"), "changed\n");
    expect(await run(uncommittedPaths(paths, repository))).toEqual([]);
    writeFileSync(path.join(root, "bun.lock"), "lock 3\n");
    expect(await run(uncommittedPaths(paths, repository))).toEqual(["bun.lock"]);
    git("add", "bun.lock");
    expect(await run(uncommittedPaths(paths, repository))).toEqual(["bun.lock"]);
    git("commit", "--quiet", "-m", "lockfile again");
    writeFileSync(path.join(root, "packages", "app", "new.ts"), "export {};\n");
    expect(await run(uncommittedPaths(paths, repository))).toEqual(["packages/app/new.ts"]);
  });
});
