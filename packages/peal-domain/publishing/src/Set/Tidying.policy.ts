import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { FreeName, Name } from "../Saved/Name.aggregate.ts";
import { Saved, Unshelve } from "../Saved/Saved.aggregate.ts";
import { AccountSet } from "./AccountSet.aggregate.ts";
import { AccountSetChanged } from "./ChangeAccountSet.command.ts";
import { AccountSetRemoved } from "./RemoveAccountSet.command.ts";

/**
 * Whenever an account set is renamed or removed, let its former name go;
 * whenever it is removed, stop counting it. Both are safe to run twice.
 */
export class AccountSetTidying extends Domain.Policy(
  "AccountSetTidying",
  { from: AccountSet, on: [AccountSetChanged, AccountSetRemoved] },
  { description: "Lets a renamed or removed account set's name go, and stops counting a removed set." },
) {}

export const AccountSetTidyingLive = AccountSetTidying.toLayer(
  Effect.gen(function* () {
    const names = yield* Name;
    const saved = yield* Saved;
    const sets = yield* AccountSet;
    return Effect.fn(function* ({ source, event }) {
      if (event.freedName !== null) yield* names.send(new FreeName({ nameKey: event.freedName, itemId: source.id }));
      if (event._tag !== "AccountSetRemoved") return;
      const set = yield* sets.get(source);
      if (set._tag !== "Removed") return;
      yield* saved.send(new Unshelve({ workspaceId: set.workspaceId, kind: "set", itemId: source.id }));
    });
  }),
);
