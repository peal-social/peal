import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { listing } from "../src/PealMcp.ts";

/** Writes every tool the MCP server lists to out/tools.json, as `tools/list` shows it. */
Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const tools = listing();
  yield* fs.makeDirectory("out", { recursive: true });
  yield* fs.writeFileString("out/tools.json", `${JSON.stringify(tools, null, 2)}\n`);
  yield* Effect.log(`Wrote ${tools.length} tools to out/tools.json`);
}).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
