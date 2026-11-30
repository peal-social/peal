import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readPosts } from "../Permissions.ts";
import { AccountSet, AccountSetState, setFold } from "./AccountSet.aggregate.ts";
import { AccountSetNotFound } from "./AccountSetNotFound.rejection.ts";

/** An account set as its workspace's members read it: its name, its accounts and their options. */
export class SetCard extends Domain.View(
  "SetCard",
  {
    from: [AccountSet],
    key: AccountSet,
    middleware: [Session],
    rejects: [MissingPermission, AccountSetNotFound],
    state: AccountSetState,
    initial: { _tag: "Absent" },
    evolve: {
      AccountSetCreated: (s, e) => setFold.AccountSetCreated(s, e),
      AccountSetChanged: (s, e) => setFold.AccountSetChanged(s, e),
      AccountSetRemoved: (s, e) => setFold.AccountSetRemoved(s, e),
    },
  },
  { description: "An account set: its name, its accounts and the options posts take on some. Needs post:read." },
) {}

/** A member of the set's workspace with post:read; a set removed or never saved is not found. */
export const SetCardLive = SetCard.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Kept") return yield* new AccountSetNotFound({ setId: request.key.id });
      yield* memberWith(readPosts, state.workspaceId);
    }),
  ),
);
