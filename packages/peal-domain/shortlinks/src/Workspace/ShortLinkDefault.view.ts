import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-kernel/Permission";
import { MissingPermission } from "peal-kernel/MissingPermission.rejection";
import { Session } from "peal-kernel/Session.middleware";
import { WorkspaceShortLinks } from "./WorkspaceShortLinks.aggregate.ts";

/** Whether a workspace's new posts ask for short links unless they say. */
export class ShortLinkDefault extends Domain.View(
  "ShortLinkDefault",
  {
    from: [WorkspaceShortLinks],
    key: WorkspaceShortLinks,
    middleware: [Session],
    rejects: [MissingPermission],
    state: Schema.Struct({ byDefault: Schema.Boolean }),
    initial: { byDefault: false },
    evolve: {
      ShortLinkDefaultChosen: (_, e) => ({ byDefault: e.byDefault }),
    },
  },
  {
    description:
      "Whether the workspace's new posts ask for short links unless they say otherwise; null until the workspace first chooses, which reads as false. Needs post:read.",
  },
) {}

/** A member of that workspace with post:read. */
export const ShortLinkDefaultLive = ShortLinkDefault.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* memberWith("post:read", request.key.id);
    }),
  ),
);
