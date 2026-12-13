import * as CliOutput from "effect/cli/CliOutput";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import { exposed, peal } from "./Peal.ts";

/** A call's name as a subcommand: `ChooseDefault` is `choose-default`. */
const kebab = (name: string) => name.replace(/([a-z0-9])([A-Z])/gu, "$1-$2").toLowerCase();

/** Every command of `peal`, by its path: the root, each domain, each leaf, from what each domain exposes. */
export const commandPaths: ReadonlyArray<ReadonlyArray<string>> = [
  [],
  ["login"],
  ["logout"],
  ...Object.entries(exposed).flatMap(([domain, calls]) => [
    [domain],
    ...calls.flatMap((call: string) => {
      const [name = call, operation] = call.split(".");
      return operation === undefined
        ? [[domain, kebab(name)]]
        : [
            [domain, kebab(name)],
            [domain, kebab(name), operation],
          ];
    }),
  ]),
].filter(
  (path, index, all) => all.findIndex((other) => other.join(" ") === path.join(" ")) === index,
);

/** Every help page of `peal`, as `out/help.txt` holds them. */
export const helpPages = Effect.gen(function* () {
  const pages: Array<string> = [];
  const formatter = CliOutput.defaultFormatter({ colors: false });
  const capture = CliOutput.layerPresenter({
    present: (event) =>
      Effect.sync(() => {
        if (event._tag === "Help")
          pages.push(
            `$ ${event.commandPath.join(" ")} --help\n${formatter.formatHelpDoc(event.helpDoc)}`,
          );
      }),
  });
  for (const path of commandPaths) {
    yield* Command.runWith(peal, { version: "0.0.0" })([...path, "--help"]).pipe(
      Effect.provide(capture),
      Effect.ignore,
    );
  }

  return `${pages.join("\n\n")}\n`;
});
