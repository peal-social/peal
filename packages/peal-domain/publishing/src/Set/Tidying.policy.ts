import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { FreeName, Name } from "../Saved/Name.aggregate.ts";
import { Saved, Unshelve } from "../Saved/Saved.aggregate.ts";
import { SocialAccountSetChanged } from "./ChangeSocialAccountSet.command.ts";
import { SocialAccountSetRemoved } from "./RemoveSocialAccountSet.command.ts";
import { SocialAccountSet } from "./SocialAccountSet.aggregate.ts";

/**
 * Whenever a social account set is renamed or removed, let its former name go;
 * whenever it is removed, stop counting it. Both are safe to run twice.
 */
export class SocialAccountSetTidying extends Domain.Policy(
  "SocialAccountSetTidying",
  { from: SocialAccountSet, on: [SocialAccountSetChanged, SocialAccountSetRemoved] },
  {
    description:
      "Lets a renamed or removed social account set's name go, and stops counting a removed set.",
  },
) {}

export const SocialAccountSetTidyingLive = SocialAccountSetTidying.toLayer(
  Effect.gen(function* () {
    const names = yield* Name;
    const saved = yield* Saved;
    const sets = yield* SocialAccountSet;

    return Effect.fn(function* ({ source, event }) {
      if (event.freedName !== null)
        yield* names.send(FreeName.make({ nameKey: event.freedName, itemId: source.id }));
      if (event._tag !== "SocialAccountSetRemoved") return;
      const set = yield* sets.get(source);
      if (set._tag !== "Removed") return;
      yield* saved.send(
        Unshelve.make({ workspaceId: set.workspaceId, kind: "set", itemId: source.id }),
      );
    });
  }),
);
