// The entry `scripts/npm-launcher.ts` compiles into the `peal` npm package's
// bin/peal.js: runs the launcher on Node.js and exits with the executable's
// exit code.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";

import { launch } from "./Launcher.ts";

const isCode = Schema.is(Schema.Int);

launch.pipe(
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain({
    teardown: (exit, onExit) =>
      Exit.isSuccess(exit) && isCode(exit.value)
        ? onExit(exit.value)
        : Runtime.defaultTeardown(exit, onExit),
  })
);
