import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Settings } from "./Settings.aggregate.ts";

/**
 * Whether a workspace's new posts go out with their links shortened unless
 * they say, as the server reads it in process when a post is written
 * (publishing's `Known`). Internal: no middleware, served only in process;
 * members read the same through `Default`.
 */
export class Setting extends Domain.View(
  "Setting",
  {
    from: [Settings],
    key: Settings,
    state: Schema.Struct({ byDefault: Schema.Boolean }),
    initial: { byDefault: false },
    evolve: {
      DefaultChosen: (_, e) => ({ byDefault: e.byDefault }),
    },
  },
  {
    description:
      "Whether a workspace's new posts shorten their links unless they say, read in process.",
  },
) {}
