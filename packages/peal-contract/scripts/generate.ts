import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { PublicApi } from "../src/PublicApi.ts";

/** JSON indented by two spaces, as `JSON.stringify(value, null, 2)` writes it. */
const encodePretty = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown, { space: 2 }));

/**
 * Writes the public API's OpenAPI document to out/openapi.json: the
 * hand-shaped contract an SDK would be generated from.
 */
Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory("out", { recursive: true });
  const document = yield* encodePretty(OpenApi.fromApi(PublicApi));
  yield* fs.writeFileString("out/openapi.json", `${document}\n`);
  yield* Effect.log("Wrote out/openapi.json");
}).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
