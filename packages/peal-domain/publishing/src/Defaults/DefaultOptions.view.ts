import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readPosts } from "../Permissions.ts";
import { Defaults, defaultsFold, DefaultsState } from "./Defaults.aggregate.ts";
import { DefaultsNotFound } from "./DefaultsNotFound.rejection.ts";

/** An account's default options, as the members of the workspace that keeps them read them. */
export class DefaultOptions extends Domain.View(
  "DefaultOptions",
  {
    from: [Defaults],
    key: Defaults,
    middleware: [Session],
    rejects: [MissingPermission, DefaultsNotFound],
    state: DefaultsState,
    initial: { _tag: "None" },
    evolve: {
      DefaultsSet: (s, e) => defaultsFold.DefaultsSet(s, e),
      DefaultsCleared: (s, e) => defaultsFold.DefaultsCleared(s, e),
    },
  },
  { description: "The options new posts take on an account when they ask for its defaults. Needs post:read." },
) {}

/** A member of the workspace that keeps them, with post:read; an account without defaults has none to read. */
export const DefaultOptionsLive = DefaultOptions.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Kept") return yield* new DefaultsNotFound({ accountId: request.key.id });
      yield* memberWith(readPosts, state.workspaceId);
    }),
  ),
);
