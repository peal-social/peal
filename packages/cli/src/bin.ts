import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { runPealCli } from "./cli.ts";

const program = Effect.gen(function* () {
  const baseUrl = yield* Config.String("PEAL_API_URL").pipe(
    Config.withDefault("https://app.peal.social"),
  );
  const apiKeyOpt = yield* Config.option(Config.Redacted("PEAL_API_KEY"));
  const apiKey = Option.isSome(apiKeyOpt) ? Redacted.value(apiKeyOpt.value) : undefined;
  const argv = Bun.argv.slice(2);
  const output = yield* runPealCli(argv, {
    ...(apiKey !== undefined ? { apiKey } : {}),
    baseUrl,
  });

  yield* Effect.promise(async () => {
    await Bun.write(Bun.stdout, `${output}\n`);
  });
});

const exit = await Effect.runPromiseExit(program);
if (Exit.isFailure(exit)) {
  await Bun.write(Bun.stderr, `${String(exit.cause)}\n`);
  process.exitCode = 1;
}
