import * as CliOutput from "effect/cli/CliOutput";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import { peal } from "./Peal.ts";

/** Every command of `peal`, by its path: the root, each domain, each leaf. */
export const commandPaths: ReadonlyArray<ReadonlyArray<string>> = [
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

/** Every help page of `peal`, as `out/help.txt` holds them. */
export const helpPages = Effect.gen(function* () {
  const pages: Array<string> = [];
  const formatter = CliOutput.defaultFormatter({ colors: false });
  const capture = CliOutput.layerPresenter({
    present: (event) =>
      Effect.sync(() => {
        if (event._tag === "Help") pages.push(`$ ${event.commandPath.join(" ")} --help\n${formatter.formatHelpDoc(event.helpDoc)}`);
      }),
  });
  for (const path of commandPaths) {
    yield* Command.runWith(peal, { version: "0.0.0" })([...path, "--help"]).pipe(Effect.provide(capture), Effect.ignore);
  }
  return `${pages.join("\n\n")}\n`;
});
