import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { updatePosts } from "../Permissions.ts";
import { isFreeFor, Name, NameInUse, NameTaken } from "../Saved/Name.aggregate.ts";
import { nameKeyOf } from "../Saved/Name.id.ts";
import { hasRoom, LimitReached, limits, Saved, Shelved } from "../Saved/Saved.aggregate.ts";
import { AccountSet, checkSet, nameOfSet } from "./AccountSet.aggregate.ts";
import { AccountSetCreated, AccountSetExists, CreateAccountSet } from "./CreateAccountSet.command.ts";

/**
 * Save an account set as one decision across the set, its name and the
 * workspace's saved things: a name no other set has, room under the limit,
 * and options for its accounts only, naming no file of the library.
 */
export class CreatingAccountSet extends Domain.Decision(CreateAccountSet, {
  reads: { set: AccountSet, name: Name, saved: Saved },
  keyOf: (cmd) => ({ set: cmd.setId, name: nameKeyOf(cmd.workspaceId, "set", cmd.name), saved: cmd.workspaceId }),
  decide: Effect.fn(function* ({ set, name, saved }, cmd) {
    yield* memberWith(updatePosts, cmd.workspaceId);
    if (set.state._tag !== "Absent") return yield* new AccountSetExists({ setId: cmd.setId });
    if (!isFreeFor(name.state, cmd.setId)) return yield* new NameInUse({ name: cmd.name });
    if (!hasRoom(saved.state, "set", cmd.setId)) return yield* new LimitReached({ kind: "set", maximum: limits.set });
    yield* checkSet(cmd.accountIds, cmd.options);
    return [
      set.record(
        new AccountSetCreated({
          workspaceId: cmd.workspaceId,
          name: cmd.name,
          accountIds: cmd.accountIds,
          options: cmd.options,
        }),
      ),
      name.record(new NameTaken({ itemId: cmd.setId })),
      saved.record(new Shelved({ kind: "set", itemId: cmd.setId })),
    ];
  }),
  reply: ({ set }) => ({ name: nameOfSet(set) }),
}) {}
