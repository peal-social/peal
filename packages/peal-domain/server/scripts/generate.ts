import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as OpenApi from "effect/http-api/OpenApi";
import { PublicApi } from "../src/Public/PublicApi.ts";

/**
 * Writes the public API's OpenAPI document to out/public-openapi.json: the
 * hand-shaped contract an SDK would be generated from.
 */
Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory("out", { recursive: true });
  yield* fs.writeFileString("out/public-openapi.json", `${JSON.stringify(OpenApi.fromApi(PublicApi), null, 2)}\n`);
  yield* Effect.log("Wrote out/public-openapi.json");
}).pipe(Effect.provide(BunServices.layer), BunRuntime.runMain);
