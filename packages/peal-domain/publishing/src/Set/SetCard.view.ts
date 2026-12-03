import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readPosts } from "../Permissions.ts";
import { SocialAccountSet, SocialAccountSetState, setFold } from "./SocialAccountSet.aggregate.ts";
import { SocialAccountSetNotFound } from "./SocialAccountSetNotFound.rejection.ts";

/** A social account set as its workspace's members read it: its name, its social accounts and their options. */
export class SetCard extends Domain.View(
  "SetCard",
  {
    from: [SocialAccountSet],
    key: SocialAccountSet,
    middleware: [Session],
    rejects: [MissingPermission, SocialAccountSetNotFound],
    state: SocialAccountSetState,
    initial: { _tag: "Absent" },
    evolve: {
      SocialAccountSetCreated: (s, e) => setFold.SocialAccountSetCreated(s, e),
      SocialAccountSetChanged: (s, e) => setFold.SocialAccountSetChanged(s, e),
      SocialAccountSetRemoved: (s, e) => setFold.SocialAccountSetRemoved(s, e),
    },
  },
  {
    description:
      "A social account set: its name, its social accounts and the options posts take on some. Needs post:read.",
  },
) {}

/** A member of the set's workspace with post:read; a set removed or never saved is not found. */
export const SetCardLive = SetCard.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Kept")
        return yield* SocialAccountSetNotFound.make({ setId: request.key.id });
      yield* memberWith(readPosts, state.workspaceId);
    }),
  ),
);
