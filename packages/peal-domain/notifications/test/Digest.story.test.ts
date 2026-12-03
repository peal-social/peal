import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { digestIdOf } from "../src/Digest/Digest.id.ts";
import { DigestTurnedOff } from "../src/Digest/DigestTurnedOff.event.ts";
import { DigestOpened } from "../src/Digest/OpenDigest.command.ts";
import { DigestFailed, DigestSent, DigestSkipped } from "../src/Digest/RecordDigest.command.ts";
import { SendDigest } from "../src/Digest/SendDigest.saga.ts";
import { StopDigest } from "../src/Digest/StopDigest.command.ts";
import { digestAt, spreadOf, Week, weekOf } from "../src/Digest/Week.ts";
import {
  ChoosePreferences,
  DigestTurnedOn,
  PreferencesChosen,
} from "../src/Preferences/ChoosePreferences.command.ts";
import { defaultEmail } from "../src/Preferences/Email.ts";
import { Preferences } from "../src/Preferences/Preferences.aggregate.ts";
import { Deferred } from "../src/Systems/Deferred.rejection.ts";
import { Mailer } from "../src/Systems/Mailer.external.ts";
import { Readers } from "../src/Systems/Readers.external.ts";
import { Refused } from "../src/Systems/Refused.rejection.ts";
import { as, at, author, story } from "./fixtures.ts";

const preferences = Preferences.ref(author);
const withDigest = { ...defaultEmail, weeklyDigest: true };

// Thursday 26 November 2026; the next Monday is the 30th.
const thursday = "2026-11-26T15:00:00Z";
const firstDigest = digestAt(author, at(thursday));
const secondDigest = DateTime.add(firstDigest, { days: 7 });
const lastWeek = Week.make("2026-11-23");
const thisWeek = Week.make("2026-11-30");

const turnOn = [
  Story.clock(thursday),
  as(author),
  Story.when(ChoosePreferences.make({ userId: author, email: { weeklyDigest: true } })),
  Story.then(
    preferences,
    PreferencesChosen.make({ email: withDigest, everyPost: false }),
    DigestTurnedOn.make({ generation: 1 }),
  ),
  Story.replied({ email: withDigest, everyPost: false }),
] as const;

const found = [
  Story.call(Readers.find, { userId: author }),
  Story.succeed(Readers.find, { _tag: "Found", locale: "en", confirmed: true }),
] as const;

describe("the week a digest tells", () => {
  it("is the one that ended at the last Monday's midnight, in UTC", () => {
    assert.strictEqual(weekOf(at("2026-11-30T06:00:00Z")), "2026-11-23");
    assert.strictEqual(weekOf(at("2026-12-06T23:59:59Z")), "2026-11-23");
    assert.strictEqual(weekOf(at("2026-12-07T00:00:00Z")), "2026-11-30");
  });

  it("goes on Monday between 06:00 and 11:59 UTC, at a minute of the person's own", () => {
    const due = digestAt(author, at(thursday));
    assert.strictEqual(DateTime.formatIsoDateUtc(due), "2026-11-30");
    assert.strictEqual(
      DateTime.toEpochMillis(due) - Date.parse("2026-11-30T06:00:00Z"),
      spreadOf(author) * 60_000,
    );
    assert.isTrue(spreadOf(author) >= 0 && spreadOf(author) < 360);
    assert.strictEqual(
      DateTime.toEpochMillis(digestAt(author, due)),
      DateTime.toEpochMillis(due) + 7 * 86_400_000,
    );
  });
});

describe("the weekly digest", () => {
  it.effect("turned on, it goes the next Monday, then every Monday after", () =>
    story(
      ...turnOn,
      Story.clock(DateTime.subtract(firstDigest, { seconds: 1 })),
      Story.then(preferences),
      Story.clock(firstDigest),
      Story.then(preferences, DigestOpened.make({ week: lastWeek })),
      ...found,
      Story.call(Mailer.digest, {
        userId: author,
        locale: "en",
        week: lastWeek,
        generation: 1,
        idempotencyKey: `weekly-digest:${author}:${lastWeek}`,
      }),
      Story.succeed(Mailer.digest, "Sent"),
      Story.then(preferences, DigestSent.make({ week: lastWeek })),
      Story.saga(SendDigest, digestIdOf(author, lastWeek), {
        _tag: "Completed",
        result: undefined,
      }),
      Story.clock(secondDigest),
      Story.then(preferences, DigestOpened.make({ week: thisWeek })),
      ...found,
      Story.call(Mailer.digest, { week: thisWeek }),
      Story.succeed(Mailer.digest, "Empty"),
      Story.then(preferences, DigestSkipped.make({ week: thisWeek, reason: "nothingToTell" })),
    ),
  );

  it.effect("turned off, its next one is called off", () =>
    story(
      ...turnOn,
      Story.when(ChoosePreferences.make({ userId: author, email: { weeklyDigest: false } })),
      Story.then(
        preferences,
        PreferencesChosen.make({ email: defaultEmail, everyPost: false }),
        DigestTurnedOff.make(),
      ),
      Story.replied({ email: defaultEmail, everyPost: false }),
      Story.clock(secondDigest),
      Story.then(preferences),
    ),
  );

  it.effect("its unsubscribe link stops it, but not one made before it was last turned on", () =>
    story(
      ...turnOn,
      Story.when(ChoosePreferences.make({ userId: author, email: { weeklyDigest: false } })),
      Story.then(
        preferences,
        PreferencesChosen.make({ email: defaultEmail, everyPost: false }),
        DigestTurnedOff.make(),
      ),
      Story.replied({ email: defaultEmail, everyPost: false }),
      Story.when(ChoosePreferences.make({ userId: author, email: { weeklyDigest: true } })),
      Story.then(
        preferences,
        PreferencesChosen.make({ email: withDigest, everyPost: false }),
        DigestTurnedOn.make({ generation: 2 }),
      ),
      Story.replied({ email: withDigest, everyPost: false }),
      Story.when(StopDigest.make({ userId: author, generation: 1 })),
      Story.then(preferences),
      Story.when(StopDigest.make({ userId: author, generation: 2 })),
      Story.then(preferences, DigestTurnedOff.make()),
      Story.clock(secondDigest),
      Story.then(preferences),
    ),
  );

  it.effect("refused for now, it is tried again later that Monday", () =>
    story(
      ...turnOn,
      Story.clock(firstDigest),
      Story.then(preferences, DigestOpened.make({ week: lastWeek })),
      ...found,
      Story.call(Mailer.digest, { week: lastWeek }),
      Story.fail(Mailer.digest, Deferred.make()),
      Story.advance("5 minutes"),
      ...found,
      Story.call(Mailer.digest, { week: lastWeek }),
      Story.succeed(Mailer.digest, "Sent"),
      Story.then(preferences, DigestSent.make({ week: lastWeek })),
    ),
  );

  it.effect("refused for good, it fails for the week, and the next week's goes", () =>
    story(
      ...turnOn,
      Story.clock(firstDigest),
      Story.then(preferences, DigestOpened.make({ week: lastWeek })),
      ...found,
      Story.call(Mailer.digest, { week: lastWeek }),
      Story.fail(Mailer.digest, Refused.make({ refusedFor: null })),
      Story.then(preferences, DigestFailed.make({ week: lastWeek, reason: "refused" })),
      Story.clock(secondDigest),
      Story.then(preferences, DigestOpened.make({ week: thisWeek })),
      ...found,
      Story.call(Mailer.digest, { week: thisWeek }),
      Story.succeed(Mailer.digest, "Sent"),
      Story.then(preferences, DigestSent.make({ week: thisWeek })),
    ),
  );

  it.effect("a person whose account is gone gets none", () =>
    story(
      ...turnOn,
      Story.clock(firstDigest),
      Story.then(preferences, DigestOpened.make({ week: lastWeek })),
      Story.call(Readers.find, { userId: author }),
      Story.succeed(Readers.find, { _tag: "Gone" }),
      Story.then(preferences, DigestSkipped.make({ week: lastWeek, reason: "readerGone" })),
    ),
  );
});
