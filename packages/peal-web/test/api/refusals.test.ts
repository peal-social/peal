import { assert, describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit } from "effect";

import { sendOnce, UnknownOutcome } from "#api/atoms.ts";
import { refusalOf, wordedRefusals } from "#api/refusals.ts";
import { loadMessages } from "#i18n/messages.ts";

const rpcClientError = { _tag: "RpcClientError" } as const;

const slugTaken = { _tag: "SlugTaken" } as const;

describe(refusalOf, () => {
  it("words a model's refusal by its tag", () => {
    expect(refusalOf(Cause.fail({ _tag: "LastOwner" }))).toStrictEqual({
      _tag: "Refused",
      key: "LastOwner",
    });
  });

  it("reads a tag the catalogues do not word as the generic refusal", () => {
    expect(refusalOf(Cause.fail({ _tag: "SomethingNew" }))).toStrictEqual({
      _tag: "Refused",
      key: "generic",
    });
    expect(refusalOf(Cause.empty)).toStrictEqual({
      _tag: "Refused",
      key: "generic",
    });
  });

  it("keeps a lost answer's command id, to try again with", () => {
    expect(
      refusalOf(Cause.fail(new UnknownOutcome({ commandId: "command-1" })))
    ).toStrictEqual({ _tag: "Unknown", commandId: "command-1" });
  });

  it("has words for each refusal, in both languages", async () => {
    const catalogues = await Promise.all([
      loadMessages("en"),
      loadMessages("fr"),
    ]);

    for (const { Refusals } of catalogues) {
      expect(Object.keys(Refusals).toSorted()).toStrictEqual(
        [...wordedRefusals, "generic", "unknown"].toSorted()
      );
    }
  });
});

describe(sendOnce, () => {
  it.live("sends again with the same id while the answer is lost", () =>
    Effect.gen(function* lost() {
      const sent: string[] = [];

      const exit = yield* Effect.exit(
        sendOnce(
          (commandId) =>
            Effect.suspend(() => {
              sent.push(commandId);

              return Effect.fail(rpcClientError);
            }),
          "command-1"
        )
      );

      assert.deepStrictEqual(sent, ["command-1", "command-1", "command-1"]);
      assert.deepStrictEqual(
        exit,
        Exit.fail(new UnknownOutcome({ commandId: "command-1" }))
      );
    })
  );

  it.live("leaves a model's refusal as it is, sent once", () =>
    Effect.gen(function* refused() {
      let sends = 0;

      const exit = yield* Effect.exit(
        sendOnce(() =>
          Effect.suspend(() => {
            sends += 1;

            return Effect.fail(slugTaken);
          })
        )
      );

      assert.strictEqual(sends, 1);
      assert.isTrue(Exit.isFailure(exit));
    })
  );
});
