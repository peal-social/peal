import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { listing } from "../src/PealMcp.ts";

/** JSON indented by two spaces, as `JSON.stringify(value, null, 2)` writes it. */
const encodePretty = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown, { space: 2 }));

/** Writes every tool the MCP server lists to out/tools.json, as `tools/list` shows it. */
Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const tools = listing();
  yield* fs.makeDirectory("out", { recursive: true });
  const document = yield* encodePretty(tools);
  yield* fs.writeFileString("out/tools.json", `${document}\n`);
  yield* Effect.log(`Wrote ${tools.length} tools to out/tools.json`);
}).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
