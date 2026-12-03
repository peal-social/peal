import * as Domain from "@alchemy.run/domain";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity, DurableClock } from "effect/workflow";
import { UserId } from "peal-domain-shared/User.id";
import { Preferences } from "../Preferences/Preferences.aggregate.ts";
import { Mailer } from "../Systems/Mailer.external.ts";
import { Readers, Standing } from "../Systems/Readers.external.ts";
import { DigestId } from "./Digest.id.ts";
import { type DigestOutcome, RecordDigest } from "./RecordDigest.command.ts";
import { Week } from "./Week.ts";

/**
 * The waits before each new try while the transport refuses the digest
 * for now: it may still go on Monday evening, as the old hourly runs did.
 */
export const retries: ReadonlyArray<Duration.Duration> = [
  Duration.minutes(5),
  Duration.minutes(15),
  Duration.hours(1),
  Duration.hours(4),
];

/** How a try with the transport ended. */
const Attempt = Schema.Literals(["sent", "empty", "deferred", "refused"]);

/** The key the transport keeps for a digest, the same on every try. */
export const digestKeyOf = (userId: UserId, week: Week): string =>
  `weekly-digest:${userId}:${week}`;

/**
 * Sends one person's digest of one week:
 *
 * 1. `reader/<n>`: gone, it is skipped; `choice/<n>`: turned off meanwhile,
 *    it is skipped.
 * 2. `send/<n>`: the mailer gathers the week of every workspace whose posts
 *    the person may read now, and sends it, or answers there is nothing to
 *    tell. Refused for now, it waits `retry/<n>` and tries again, up to
 *    `retries`; refused for good, it fails.
 *
 * The outcome is recorded on the person's `Preferences` (`record`). It is
 * at least once: a run that dies after the transport took the email and
 * before `send/<n>` was stored sends again under the same key, which a
 * transport that keeps keys drops.
 */
/** Whether the person still wants the digest, and its generation, which its unsubscribe link names. */
const Choice = Schema.Struct({ wanted: Schema.Boolean, generation: Schema.Int });

export class SendDigest extends Domain.Saga(
  "SendDigest",
  { key: DigestId, input: { userId: UserId, week: Week } },
  { description: "Sends one person's weekly digest of one week." },
) {}

export const SendDigestLive = SendDigest.toLayer(
  Effect.gen(function* () {
    const preferences = yield* Preferences;
    const readers = yield* Readers;
    const mailer = yield* Mailer;

    return Effect.fn(function* ({ userId, week }) {
      const record = (outcome: DigestOutcome) =>
        Activity.make({
          name: "record",
          execute: preferences
            .send(RecordDigest.make({ userId, week, outcome }))
            .pipe(Effect.asVoid),
        });

      for (let attempt = 1; ; attempt++) {
        const standing = yield* Activity.make({
          name: `reader/${attempt}`,
          success: Standing,
          execute: readers.find({ userId }),
        });
        if (standing._tag === "Gone")
          return yield* record({ _tag: "Skipped", reason: "readerGone" });
        const choice = yield* Activity.make({
          name: `choice/${attempt}`,
          success: Choice,
          execute: preferences
            .get(userId)
            .pipe(Effect.map((s) => ({ wanted: s.email.weeklyDigest, generation: s.generation }))),
        });
        if (!choice.wanted) return yield* record({ _tag: "Skipped", reason: "turnedOff" });
        const tried = yield* Activity.make({
          name: `send/${attempt}`,
          success: Attempt,
          execute: mailer
            .digest({
              userId,
              locale: standing.locale,
              week,
              generation: choice.generation,
              idempotencyKey: digestKeyOf(userId, week),
            })
            .pipe(
              Effect.map((answer) => (answer === "Sent" ? ("sent" as const) : ("empty" as const))),
              Effect.catchTags({
                Deferred: () => Effect.succeed("deferred" as const),
                Refused: () => Effect.succeed("refused" as const),
              }),
            ),
        });
        if (tried === "sent") return yield* record({ _tag: "Sent" });
        if (tried === "empty") return yield* record({ _tag: "Skipped", reason: "nothingToTell" });
        if (tried === "refused") return yield* record({ _tag: "Failed", reason: "refused" });
        const wait = retries[attempt - 1];
        if (wait === undefined) return yield* record({ _tag: "Failed", reason: "gaveUp" });
        yield* DurableClock.sleep({
          name: `retry/${attempt}`,
          duration: wait,
          inMemoryThreshold: Duration.zero,
        });
      }
    });
  }),
);
