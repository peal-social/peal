import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

/**
 * While a deploy evaluates the server on the operator's machine, the
 * stand-in of each secret the stack generates, by setting name
 * (`Docker/StageSecrets.ts`): the generated value is an Output, known only
 * once applied. Empty everywhere else.
 *
 * A service, never a source of `Config`: Alchemy binds onto a process
 * every value a `Config` read returns while the process is built, nested
 * processes included (an object host, a cron), so a stand-in a read could
 * see would reach the runners as a value anyone can compute. Only the
 * checks that refuse a public address without their secret read it,
 * through {@link secretOrStandIn}.
 */
export const DeployStandIns = Context.Reference<ReadonlyMap<string, string>>(
  "peal/DeployStandIns",
  {
    defaultValue: () => new Map(),
  },
);

/** A secret setting as `Config` gives it, else its deploy's stand-in, else none. */
export const secretOrStandIn = (name: string) =>
  Effect.gen(function* () {
    const value = yield* Config.option(Config.Redacted(name));
    if (Option.isSome(value)) return value;
    const standIn = (yield* DeployStandIns).get(name);

    return standIn === undefined
      ? Option.none<Redacted.Redacted<string>>()
      : Option.some(Redacted.make(standIn));
  });
