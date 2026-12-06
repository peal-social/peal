import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { Deferred } from "../src/Systems/Deferred.rejection.ts";
import { Mailer } from "../src/Systems/Mailer.external.ts";
import { Readers } from "../src/Systems/Readers.external.ts";
import { Refused } from "../src/Systems/Refused.rejection.ts";
import { WelcomeOff } from "../src/Systems/WelcomeOff.rejection.ts";
import { WelcomeDue } from "../src/Welcome/CheckWelcome.command.ts";
import {
  WelcomeExpired,
  WelcomePostponed,
  WelcomeSent,
  WelcomeSkipped,
} from "../src/Welcome/RecordWelcome.command.ts";
import {
  StartWelcome,
  startWelcomeCommandId,
  WelcomeStarted,
} from "../src/Welcome/StartWelcome.command.ts";
import { Welcome } from "../src/Welcome/Welcome.aggregate.ts";
import { welcomeCommandId } from "../src/Welcome/WelcomeTiming.policy.ts";
import { author, story } from "./fixtures.ts";

const welcome = Welcome.ref(author);

const started = [
  Story.clock("2026-11-30T09:00:00Z"),
  Story.when(StartWelcome.make({ userId: author }), {
    commandId: startWelcomeCommandId(author),
  }),
  Story.then(welcome, WelcomeStarted.make()),
] as const;

const unconfirmed = [
  Story.call(Readers.find, { userId: author }),
  Story.succeed(Readers.find, { _tag: "Found", locale: "fr", confirmed: false }),
] as const;

const confirmed = [
  Story.call(Readers.find, { userId: author }),
  Story.succeed(Readers.find, { _tag: "Found", locale: "fr", confirmed: true }),
] as const;

describe("a new account's welcome", () => {
  it("schedules CheckWelcome under a command id distinct from StartWelcome", () => {
    assert.notStrictEqual(welcomeCommandId(author), startWelcomeCommandId(author));
  });

  it.effect("goes at the first check, five minutes on, once the address is confirmed", () =>
    story(
      ...started,
      Story.clock("2026-11-30T09:04:59Z"),
      Story.then(welcome),
      Story.clock("2026-11-30T09:05:00Z"),
      Story.then(welcome, WelcomeDue.make({ check: 1 })),
      ...confirmed,
      Story.call(Mailer.welcome, {
        userId: author,
        locale: "fr",
        idempotencyKey: `welcome:${author}`,
      }),
      Story.succeed(Mailer.welcome, {}),
      Story.then(welcome, WelcomeSent.make({ check: 1 })),
    ),
  );

  it.effect(
    "waits for the address to be confirmed, checking 15 minutes after the first check",
    () =>
      story(
        ...started,
        Story.clock("2026-11-30T09:05:00Z"),
        Story.then(welcome, WelcomeDue.make({ check: 1 })),
        ...unconfirmed,
        Story.then(welcome, WelcomePostponed.make({ check: 2 })),
        Story.clock("2026-11-30T09:19:59Z"),
        Story.then(welcome),
        Story.clock("2026-11-30T09:20:00Z"),
        Story.then(welcome, WelcomeDue.make({ check: 2 })),
        ...confirmed,
        Story.call(Mailer.welcome, {}),
        Story.succeed(Mailer.welcome, {}),
        Story.then(welcome, WelcomeSent.make({ check: 2 })),
      ),
  );

  it.effect("never confirmed through the six checks, about four days on, it is given up", () =>
    story(
      ...started,
      Story.advance("5 minutes"),
      Story.then(welcome, WelcomeDue.make({ check: 1 })),
      ...unconfirmed,
      Story.then(welcome, WelcomePostponed.make({ check: 2 })),
      Story.advance("15 minutes"),
      Story.then(welcome, WelcomeDue.make({ check: 2 })),
      ...unconfirmed,
      Story.then(welcome, WelcomePostponed.make({ check: 3 })),
      Story.advance("1 hour"),
      Story.then(welcome, WelcomeDue.make({ check: 3 })),
      ...unconfirmed,
      Story.then(welcome, WelcomePostponed.make({ check: 4 })),
      Story.advance("6 hours"),
      Story.then(welcome, WelcomeDue.make({ check: 4 })),
      ...unconfirmed,
      Story.then(welcome, WelcomePostponed.make({ check: 5 })),
      Story.advance("24 hours"),
      Story.then(welcome, WelcomeDue.make({ check: 5 })),
      ...unconfirmed,
      Story.then(welcome, WelcomePostponed.make({ check: 6 })),
      Story.advance("72 hours"),
      Story.then(welcome, WelcomeDue.make({ check: 6 })),
      ...unconfirmed,
      Story.then(welcome, WelcomeExpired.make()),
      Story.advance("72 hours"),
      Story.then(welcome),
    ),
  );

  it.effect("started again, nothing more is started", () =>
    story(
      ...started,
      Story.when(StartWelcome.make({ userId: author }), { commandId: "again" }),
      Story.then(welcome),
    ),
  );

  it.effect("an account gone is not welcomed", () =>
    story(
      ...started,
      Story.clock("2026-11-30T09:05:00Z"),
      Story.then(welcome, WelcomeDue.make({ check: 1 })),
      Story.call(Readers.find, { userId: author }),
      Story.succeed(Readers.find, { _tag: "Gone" }),
      Story.then(welcome, WelcomeSkipped.make({ check: 1, reason: "readerGone" })),
    ),
  );

  it.effect("a server with nobody to sign it sends none", () =>
    story(
      ...started,
      Story.clock("2026-11-30T09:05:00Z"),
      Story.then(welcome, WelcomeDue.make({ check: 1 })),
      ...confirmed,
      Story.call(Mailer.welcome, {}),
      Story.fail(Mailer.welcome, WelcomeOff.make()),
      Story.then(welcome, WelcomeSkipped.make({ check: 1, reason: "off" })),
    ),
  );

  it.effect("a refusal that may be put right, or for now, waits for the next check", () =>
    story(
      ...started,
      Story.clock("2026-11-30T09:05:00Z"),
      Story.then(welcome, WelcomeDue.make({ check: 1 })),
      ...confirmed,
      Story.call(Mailer.welcome, {}),
      Story.fail(Mailer.welcome, Refused.make({ refusedFor: null })),
      Story.then(welcome, WelcomePostponed.make({ check: 2 })),
      Story.clock("2026-11-30T09:20:00Z"),
      Story.then(welcome, WelcomeDue.make({ check: 2 })),
      ...confirmed,
      Story.call(Mailer.welcome, {}),
      Story.fail(Mailer.welcome, Deferred.make()),
      Story.then(welcome, WelcomePostponed.make({ check: 3 })),
    ),
  );

  it.effect(
    "a refusal no later try may get past ends it: its recipient, or another email under its key",
    () =>
      story(
        ...started,
        Story.clock("2026-11-30T09:05:00Z"),
        Story.then(welcome, WelcomeDue.make({ check: 1 })),
        ...confirmed,
        Story.call(Mailer.welcome, {}),
        Story.fail(Mailer.welcome, Refused.make({ refusedFor: "duplicate" })),
        Story.then(welcome, WelcomeSkipped.make({ check: 1, reason: "refused" })),
      ),
  );
});
