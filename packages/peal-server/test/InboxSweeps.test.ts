import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { InboxRefused } from "../src/Inbox/InboxPlatforms.ts";
import { dueBefore, messagesReadRefused } from "../src/Inbox/Sweeps.ts";

describe("the inbox's sweeps", () => {
  it("record a refused sign-in apart from the platform's hold, which alone keeps the platform's events from reading", () => {
    const of = (reason: InboxRefused["reason"]) =>
      messagesReadRefused(InboxRefused.make({ reason }))._tag;
    assert.deepStrictEqual(
      [
        of("reconnectNeeded"),
        of("socialAccountUnavailable"),
        of("rateLimited"),
        of("platformUnavailable"),
      ],
      ["Refused", "Refused", "PutOff", "PutOff"],
    );
  });

  it("read a thread due within the run's minute: one read a few seconds after a run is due again at the run ten minutes later", () => {
    // Read at 14:22:04 by the run of 14:22, due again at 14:32:04: the run of 14:32 reads it.
    const run = DateTime.makeUnsafe("2026-12-02T14:32:00Z");
    const due = DateTime.makeUnsafe("2026-12-02T14:32:04.161Z");
    assert.isTrue(DateTime.toEpochMillis(due) < run.pipe(dueBefore, DateTime.toEpochMillis));
    assert.isFalse(
      DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-02T14:42:00Z")) <
        run.pipe(dueBefore, DateTime.toEpochMillis),
    );
  });
});
