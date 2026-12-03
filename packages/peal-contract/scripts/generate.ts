import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as OpenApi from "effect/http-api/OpenApi";
import { PublicApi } from "../src/PublicApi.ts";

/**
 * Writes the public API's OpenAPI document to out/openapi.json: the
 * hand-shaped contract an SDK would be generated from.
 */
Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory("out", { recursive: true });
  yield* fs.writeFileString(
    "out/openapi.json",
    `${JSON.stringify(OpenApi.fromApi(PublicApi), null, 2)}\n`,
  );
  yield* Effect.log("Wrote out/openapi.json");
}).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
