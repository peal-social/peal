import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { commandPaths, helpPages } from "../src/HelpPages.ts";

/** Writes every help page of `peal` to out/help.txt. */
Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory("out", { recursive: true });
  const pages = yield* helpPages;
  yield* fs.writeFileString("out/help.txt", pages);
  yield* Effect.log(`Wrote ${commandPaths.length} help pages to out/help.txt`);
}).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
