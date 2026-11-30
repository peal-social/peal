import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, layer } from "@effect/vitest";
import { readFileSync } from "node:fs";
import * as Effect from "effect/Effect";
import { helpPages } from "../src/HelpPages.ts";

// The CLI against the whole server is peal-server's test/Cli.test.ts:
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
      for (const command of [
        "choose-default",
        "list",
        "default",
        "clicks",
        "$ peal billing usage get",
        "$ peal social-accounts roster get",
        "$ peal social-accounts disconnect-account",
        "$ peal media create-upload",
        "$ peal media target",
        "$ peal publishing send-post",
        "$ peal publishing list",
      ]) {
        assert.include(pages, command);
      }
      // Never the staff's or the server's own calls.
      for (const left of [
        "disable-link",
        "record-click",
        "record-entry",
        "claim-usage",
        "$ peal social-accounts connect-account",
        "hold-asset",
        "require-payment-method",
        "outgoing",
      ]) {
        assert.notInclude(pages, left);
      }
    }),
  );
});
