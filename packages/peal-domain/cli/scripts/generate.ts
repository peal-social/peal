import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as CliOutput from "effect/cli/CliOutput";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { peal } from "../src/Peal.ts";

/** Every command of `peal`, by its path: the root, each domain, each leaf. */
const paths = [
  [],
  ["shortlinks"],
  ["shortlinks", "choose-short-link-default"],
  ["shortlinks", "short-link-report"],
  ["shortlinks", "short-link-default"],
  ["shortlinks", "short-link-default", "get"],
  ["shortlinks", "short-link-clicks"],
  ["shortlinks", "short-link-clicks", "get"],
  ["audit-logs"],
  ["audit-logs", "audit-log-list"],
];

/** Writes every help page of `peal` to out/help.txt. */
Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pages: Array<string> = [];
  const formatter = CliOutput.defaultFormatter({ colors: false });
  const capture = CliOutput.layerPresenter({
    present: (event) =>
      Effect.sync(() => {
        if (event._tag === "Help") pages.push(`$ ${event.commandPath.join(" ")} --help\n${formatter.formatHelpDoc(event.helpDoc)}`);
      }),
  });
  for (const path of paths) {
    yield* Command.runWith(peal, { version: "0.0.0" })([...path, "--help"]).pipe(Effect.provide(capture), Effect.ignore);
  }
  yield* fs.makeDirectory("out", { recursive: true });
  yield* fs.writeFileString("out/help.txt", `${pages.join("\n\n")}\n`);
  yield* Effect.log(`Wrote ${pages.length} help pages to out/help.txt`);
}).pipe(Effect.provide(BunServices.layer), BunRuntime.runMain);
