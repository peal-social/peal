#!/usr/bin/env node
import * as Domain from "@alchemy.run/domain";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import * as Command from "effect/cli/Command";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import packageJson from "../package.json" with { type: "json" };
import { pealCli } from "./cli.ts";

const DEFAULT_API_URL = "https://api.peal.social";

const run = Effect.gen(function* () {
  const rawApiUrl = yield* Config.String("PEAL_API_URL").pipe(Config.withDefault(DEFAULT_API_URL));
  const trimmedApiUrl = rawApiUrl.trim();
  const apiUrl = trimmedApiUrl.length > 0 ? trimmedApiUrl : DEFAULT_API_URL;
  const rpcUrl = `${apiUrl.replace(/\/+$/u, "")}/rpc`;

  yield* Command.run(pealCli, { version: packageJson.version }).pipe(
    Effect.provide([
      Domain.protocolHttp(rpcUrl).pipe(Layer.provide(FetchHttpClient.layer)),
      NodeServices.layer,
    ]),
  );
});

NodeRuntime.runMain(run);
