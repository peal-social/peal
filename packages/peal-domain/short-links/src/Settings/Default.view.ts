import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { Settings } from "./Settings.aggregate.ts";

/** Whether a workspace's new posts ask for short links unless they say. */
export class Default extends Domain.View(
  "Default",
  {
    from: [Settings],
    key: Settings,
    middleware: [Session],
    rejects: [MissingPermission],
    state: Schema.Struct({ byDefault: Schema.Boolean }),
    initial: { byDefault: false },
    evolve: {
      DefaultChosen: (_, e) => ({ byDefault: e.byDefault }),
    },
  },
  {
    description:
      "Whether the workspace's new posts ask for short links unless they say otherwise; null until the workspace first chooses, which reads as false. Needs post:read.",
  },
) {}

/** A member of that workspace with post:read. */
export const DefaultLive = Default.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* memberWith("post:read", request.key.id);
    }),
  ),
);
