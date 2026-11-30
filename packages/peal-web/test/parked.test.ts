import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "@effect/vitest";
import { Option, Schema } from "effect";

import { isParkedPage, isParkedRootPage } from "#shell/parked-pages.ts";

import { parkedFolders, parkedPages } from "../parked.ts";

const root = path.join(import.meta.dirname, "..");

// tsconfig.json is JSON with comments: its `exclude` is read past them.
const decodeConfig = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ exclude: Schema.Array(Schema.String) }))
);

const tsconfigExclude = (): readonly string[] => {
  const text = readFileSync(path.join(root, "tsconfig.json"), "utf-8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");

  return Option.match(decodeConfig(text), {
    onNone: () => [],
    onSome: ({ exclude }) => exclude,
  });
};

const exists = (relative: string): boolean => {
  try {
    statSync(path.join(root, relative));

    return true;
  } catch {
    return false;
  }
};

describe("the screens not yet ported", () => {
  it("are left out of typecheck as parked.ts lists them", () => {
    expect(tsconfigExclude()).toStrictEqual(["node_modules", ...parkedFolders]);
  });

  it("each name a folder or a file that exists", () => {
    expect(parkedFolders.filter((folder) => !exists(folder))).toStrictEqual([]);
  });

  it("route nothing: Next routes no page under a private folder", () => {
    const pages = readdirSync(path.join(root, "src/app"), {
      recursive: true,
    })
      .map(String)
      .filter((file) => file.endsWith("page.tsx"));

    // Every page under a private folder is under `_parked`, and only there.
    expect(
      pages
        .filter((page) => page.split("/").some((part) => part.startsWith("_")))
        .every((page) => page.startsWith("_parked/"))
    ).toBeTruthy();
  });

  it("show not available yet under a workspace, and nothing else does", () => {
    expect(
      [[], ["posts"], ["posts", "new"], ["settings", "webhooks"]].map(
        isParkedPage
      )
    ).toStrictEqual([true, true, true, true]);
    expect(
      [["postsx"], ["settings", "members"], ["settings"]].map(isParkedPage)
    ).toStrictEqual([false, false, false]);
    expect(parkedPages).not.toContain("settings/members");
  });

  it("show not available yet outside a workspace for the parked roots only", () => {
    expect(isParkedRootPage(["admin", "users"])).toBeTruthy();
    expect(isParkedRootPage(["connect", "link"])).toBeTruthy();
    expect(isParkedRootPage(["nowhere"])).toBeFalsy();
  });
});
