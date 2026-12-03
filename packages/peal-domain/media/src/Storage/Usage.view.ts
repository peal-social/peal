import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { Storage } from "./Storage.aggregate.ts";

/**
 * What a workspace's files count against its storage, uploads not finished
 * yet included. The server reads it, for the pool's other workspaces, when
 * it provides the `CurrentAllowance`, and billing reads it for its usage.
 */
export class Usage extends Domain.View(
  "Usage",
  {
    from: [Storage],
    key: Storage,
    middleware: [Session],
    rejects: [MissingPermission],
    state: Schema.Struct({ bytes: Schema.Int }),
    initial: { bytes: 0 },
    evolve: {
      RoomTaken: (_, e) => ({ bytes: e.usedAfter }),
      RoomReleased: (_, e) => ({ bytes: e.usedAfter }),
      FolderErased: () => ({ bytes: 0 }),
    },
  },
  {
    description:
      "The bytes a workspace's files count against its storage, uploads not finished yet included. Needs media:read.",
  },
) {}

/** A member of that workspace with media:read, or the server itself (billing, the allowance). */
export const UsageLive = Usage.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      if ((yield* CurrentActor)._tag === "System") return;
      yield* memberWith("media:read", request.key.id);
    }),
  ),
);
