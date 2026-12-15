import * as Domain from "@alchemy.run/domain";
import { BunRuntime, BunServices } from "@effect/platform-bun";
import * as Command from "effect/cli/Command";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import { pealCli } from "./cli.ts";

const run = Effect.gen(function* () {
  const apiUrl = yield* Config.String("PEAL_API_URL").pipe(
    Config.withDefault("https://app.peal.social"),
  );
  const rpcUrl = `${apiUrl.replace(/\/+$/u, "")}/rpc`;

  yield* Command.run(pealCli, { version: "2.0.0" }).pipe(
    Effect.provide([
      Domain.protocolHttp(rpcUrl).pipe(Layer.provide(FetchHttpClient.layer)),
      BunServices.layer,
    ]),
  );
});

BunRuntime.runMain(run);
