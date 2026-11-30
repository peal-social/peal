import * as Domain from "@alchemy.run/domain";
import { UserId } from "peal-domain-shared/User.id";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity, DurableClock } from "effect/workflow";
import { fnv1a } from "../Hash.ts";
import { readerPermissionOf } from "../Notice/Audience.ts";
import { Notice } from "../Notice/Notice.aggregate.ts";
import { NoticeId } from "../Notice/Notice.id.ts";
import { wantsEmail } from "../Preferences/Email.ts";
import { Preferences } from "../Preferences/Preferences.aggregate.ts";
import { Mailer, Told } from "../Systems/Mailer.external.ts";
import { Members } from "../Systems/Members.external.ts";
import { Readers, Standing } from "../Systems/Readers.external.ts";
import { EmailId } from "./Email.id.ts";
import { Outbox } from "./Outbox.aggregate.ts";
import { type EmailOutcome, RecordEmail } from "./RecordEmail.command.ts";

/**
 * The waits before each new try while the transport refuses the email for
 * now: about five hours in all, then it is given up.
 */
export const retries: ReadonlyArray<Duration.Duration> = [
  Duration.minutes(1),
  Duration.minutes(5),
  Duration.minutes(15),
  Duration.hours(1),
  Duration.hours(4),
];

/** What an email still tells when a try begins, and what it no longer does. */
const Plan = Schema.Struct({ wanted: Schema.Array(Told), skipped: Schema.Array(NoticeId) });

/** How a try with the transport ended. */
const Attempt = Schema.Literals(["sent", "deferred", "refused"]);

/**
 * The key the transport keeps for this email: the same on every try that
 * tells the same notices, so a try whose answer was lost is dropped by a
 * transport that keeps keys; another when a notice left the email between
 * tries, as a transport refuses a key it keeps for another message. A try
 * refused for now sent nothing, so its key needs no keeping.
 */
export const idempotencyKeyOf = (emailId: EmailId, noticeIds: ReadonlyArray<string>): string =>
  `notices:${emailId}:${fnv1a(noticeIds.join("\n")).toString(36)}`;

/**
 * Sends one email of notices to one person, as their choices, their
 * workspaces and their notices stand at each try:
 *
 * 1. `check/<n>` keeps each notice still wanted: not resolved, emailed to
 *    this reader when told, its category still on, and the reader still a
 *    member who may read what it is about. Nothing left: skipped.
 * 2. `reader/<n>` asks the account system whether the person is still there
 *    and in which language they read. Gone: skipped.
 * 3. `send/<n>` hands the email to the mailer, which reads the address the
 *    person has then. Refused for now, it waits `retry/<n>` and tries again,
 *    up to `retries`; refused for good, it fails.
 *
 * The outcome is recorded on the person's `Outbox` (`record`).
 */
export class SendEmail extends Domain.Saga(
  "SendEmail",
  { key: EmailId, input: { userId: UserId, noticeIds: Schema.Array(NoticeId) } },
  { description: "Sends one email of notices to one person, rechecking each notice and choice at every try." },
) {}

export const SendEmailLive = SendEmail.toLayer(
  Effect.gen(function* () {
    const notices = yield* Notice;
    const preferences = yield* Preferences;
    const outboxes = yield* Outbox;
    const members = yield* Members;
    const readers = yield* Readers;
    const mailer = yield* Mailer;

    const check = (userId: UserId, noticeIds: ReadonlyArray<NoticeId>) =>
      Effect.gen(function* () {
        const choices = yield* preferences.get(userId);
        const permissions = new Map<string, ReadonlyArray<string> | null>();
        const wanted: Array<Told> = [];
        const skipped: Array<NoticeId> = [];
        for (const noticeId of noticeIds) {
          const s = yield* notices.get(noticeId);
          const emailed =
            s._tag === "Issued" &&
            s.resolvedAt === null &&
            (s.readers ?? []).some((reader) => reader.userId === userId && reader.email) &&
            wantsEmail(choices.email, s.kind);
          if (s._tag !== "Issued" || !emailed) {
            skipped.push(noticeId);
            continue;
          }
          if (!permissions.has(s.workspaceId)) {
            const found = yield* members.member({ workspaceId: s.workspaceId, userId });
            permissions.set(s.workspaceId, found.permissions);
          }
          const held = permissions.get(s.workspaceId) ?? null;
          if (held !== null && held.includes(readerPermissionOf(s.kind))) {
            wanted.push({ noticeId, workspaceId: s.workspaceId, kind: s.kind });
          } else {
            skipped.push(noticeId);
          }
        }
        return { wanted, skipped };
      });

    return Effect.fn(function* ({ key, userId, noticeIds }) {
      const record = (outcome: EmailOutcome) =>
        Activity.make({
          name: "record",
          execute: outboxes.send(new RecordEmail({ userId, emailId: key, outcome })).pipe(Effect.asVoid),
        });

      for (let attempt = 1; ; attempt++) {
        const plan = yield* Activity.make({ name: `check/${attempt}`, success: Plan, execute: check(userId, noticeIds) });
        if (plan.wanted.length === 0) {
          return yield* record({ _tag: "Skipped", reason: "nothingWanted", skipped: plan.skipped });
        }
        const standing = yield* Activity.make({
          name: `reader/${attempt}`,
          success: Standing,
          execute: readers.find({ userId }),
        });
        if (standing._tag === "Gone") {
          return yield* record({ _tag: "Skipped", reason: "readerGone", skipped: [...noticeIds] });
        }
        const tried = yield* Activity.make({
          name: `send/${attempt}`,
          success: Attempt,
          execute: mailer
            .notices({
              emailId: key,
              userId,
              locale: standing.locale,
              notices: plan.wanted,
              idempotencyKey: idempotencyKeyOf(
                key,
                plan.wanted.map((told) => told.noticeId),
              ),
            })
            .pipe(
              Effect.as("sent" as const),
              Effect.catchTag("Deferred", () => Effect.succeed("deferred" as const)),
              Effect.catchTag("Refused", () => Effect.succeed("refused" as const)),
            ),
        });
        const sent = plan.wanted.map((told) => told.noticeId);
        if (tried === "sent") return yield* record({ _tag: "Sent", sent, skipped: plan.skipped });
        if (tried === "refused") return yield* record({ _tag: "Failed", reason: "refused", noticeIds: sent });
        const wait = retries[attempt - 1];
        if (wait === undefined) return yield* record({ _tag: "Failed", reason: "gaveUp", noticeIds: sent });
        yield* DurableClock.sleep({ name: `retry/${attempt}`, duration: wait, inMemoryThreshold: Duration.zero });
      }
    });
  }),
);
