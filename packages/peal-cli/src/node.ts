import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import { peal } from "./Peal.ts";
import { version } from "./Version.ts";

/**
 * `peal`, on Node.js: the same command as `bin.ts`, which runs on Bun and is
 * compiled into the release's executables. `scripts/npm.ts` bundles this
 * entry into the npm package `@peal-social/cli`.
 */
Command.run(peal, { version }).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
