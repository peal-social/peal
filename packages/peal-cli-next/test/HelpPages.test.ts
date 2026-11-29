import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, layer } from "@effect/vitest";
import { readFileSync } from "node:fs";
import * as Effect from "effect/Effect";
import { helpPages } from "../src/HelpPages.ts";

// The CLI against the whole server is peal-server-next's test/Cli.test.ts:
// this package depends on the models and shared only.
layer(NodeServices.layer)("peal --help", (it) => {
  it.effect("every page is what out/help.txt holds (bun run generate)", () =>
    Effect.gen(function* () {
      const committed = readFileSync(new URL("../out/help.txt", import.meta.url), "utf8");
      assert.strictEqual(yield* helpPages, committed);
    }),
  );

  it.effect("names the commands each domain exposes, and no other", () =>
    Effect.gen(function* () {
      const pages = yield* helpPages;
      for (const command of ["choose-short-link-default", "short-link-report", "short-link-default", "short-link-clicks", "audit-log-list"]) {
        assert.include(pages, command);
      }
      for (const left of ["disable-short-link", "count-visit", "issue-short-link", "record-audit-log"]) {
        assert.notInclude(pages, left);
      }
    }),
  );
});
