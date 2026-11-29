import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { commandPaths, helpPages } from "../src/HelpPages.ts";

/** Writes every help page of `peal` to out/help.txt. */
Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory("out", { recursive: true });
  yield* fs.writeFileString("out/help.txt", yield* helpPages);
  yield* Effect.log(`Wrote ${commandPaths.length} help pages to out/help.txt`);
}).pipe(Effect.provide(BunServices.layer), BunRuntime.runMain);
