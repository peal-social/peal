import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { isInPerson } from "peal-domain-shared/Credential";
import { signedIn } from "peal-domain-shared/Permission";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { UserId } from "peal-domain-shared/User.id";
import {
  AccountClosed,
  AccountClosing,
  ClosureRefused,
  CloseAccount,
  EndClosing,
  NotYourAccount,
} from "./CloseAccount.command.ts";

/** Where a person's account stands, as access knows it: only its closing. Sign-in is Better Auth's. */
export const AccountState = Schema.Union([
  Schema.TaggedStruct("Open", {}),
  /**
   * `closing`: the place of its `AccountClosing` in the account's history,
   * which names its run. Missing on a closing recorded before runs were
   * named after it, whose run, keyed by the user id, may be one a refusal
   * had already finished.
   */
  Schema.TaggedStruct("Closing", { closing: Schema.optionalKey(Schema.Int) }),
  Schema.TaggedStruct("Closed", {}),
]);
export type AccountState = typeof AccountState.Type;

/**
 * A person's account, keyed by their user id: whether it is being closed.
 * Closing twice starts one run; a refused closing leaves it open, and
 * closing it again starts another. A closing recorded before runs were
 * named after it is recorded again when asked again, so an account whose
 * run never started is not left closing.
 */
export class Account extends Domain.Aggregate(
  "Account",
  {
    id: UserId,
    state: AccountState,
    initial: { _tag: "Open" },
    commands: [CloseAccount, EndClosing],
    keyOf: (command) => command.userId,
    decide: {
      CloseAccount: Effect.fn(function* (s, cmd) {
        const person = yield* signedIn();
        if (person.userId !== cmd.userId) return yield* NotYourAccount.make();
        if (!isInPerson(person.via)) return yield* PersonRequired.make();

        return s._tag === "Open" || (s._tag === "Closing" && s.closing === undefined)
          ? [AccountClosing.make()]
          : [];
      }),
      EndClosing: (s, cmd) => {
        if (s._tag !== "Closing") return [];
        if (cmd.outcome === "closed") return [AccountClosed.make()];
        return [ClosureRefused.make({ reason: cmd.outcome, workspaceIds: cmd.workspaceIds })];
      },
    },
    evolve: {
      AccountClosing: (_, __, { seq }) => ({ _tag: "Closing" as const, closing: seq }),
      AccountClosed: () => ({ _tag: "Closed" as const }),
      ClosureRefused: () => ({ _tag: "Open" as const }),
    },
    reply: {
      CloseAccount: (s) => ({ closing: s._tag !== "Open" }),
    },
  },
  { description: "A person's account, as access knows it: whether it is being closed." },
) {}
