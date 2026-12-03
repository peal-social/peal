import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { UserId } from "peal-domain-shared/User.id";
import { Account, AccountState } from "../src/Account/Account.aggregate.ts";
import { AccountClosing, CloseAccount } from "../src/Account/CloseAccount.command.ts";
import { closingIdOf, closingUserOf, ForgetAccount } from "../src/Account/ForgetAccount.saga.ts";
import { owner, someone } from "./fixtures.ts";

// What was stored before each closing had a run of its own: a run keyed by
// the user id with no input, and an account closing with no closing named.
// Synthetic ids only.

const userId = UserId.make(owner);
const decide = Account.definition.decide.CloseAccount;
const ctx = {
  id: userId,
  commandId: "close-1",
  stream: `Account/${owner}`,
  version: 3,
  now: DateTime.makeUnsafe(0),
};

/** What closing an account in `state` records, as its owner in person. */
const closed = (state: AccountState) => {
  const decided = decide(state, CloseAccount.make({ userId }), ctx);
  return (Effect.isEffect(decided) ? decided : Effect.succeed(decided)).pipe(
    Effect.provideService(CurrentActor, someone(owner)),
  );
};

describe("a closing stored before closings had ids of their own", () => {
  it("a run keyed by the user id, with no input, still decodes, and forgets that user", () => {
    const payload = Schema.decodeSync(ForgetAccount.workflow.payloadSchema)({ key: owner });
    assert.strictEqual(closingUserOf(payload), userId);
    const fresh = Schema.decodeSync(ForgetAccount.workflow.payloadSchema)({
      key: closingIdOf(userId, 3),
      userId: owner,
    });
    assert.strictEqual(closingUserOf(fresh), userId);
  });

  it.effect(
    "an account closing with no closing named is closed again when asked, so a run starts; a named one is not",
    () =>
      Effect.gen(function* () {
        const again = yield* closed(Schema.decodeSync(AccountState)({ _tag: "Closing" }));
        assert.deepStrictEqual(again, [AccountClosing.make()]);
        const named = yield* closed({ _tag: "Closing", closing: 3 });
        assert.deepStrictEqual(named, []);
      }),
  );
});
