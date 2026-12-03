import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { EmailClosed } from "../src/Email/CloseEmail.command.ts";
import { emailIdOf } from "../src/Email/Email.id.ts";
import { Outbox } from "../src/Email/Outbox.aggregate.ts";
import { NoticeQueued } from "../src/Email/QueueNotice.command.ts";
import { EmailFailed, EmailSent, EmailSkipped } from "../src/Email/RecordEmail.command.ts";
import { idempotencyKeyOf, SendEmail } from "../src/Email/SendEmail.saga.ts";
import { Notice } from "../src/Notice/Notice.aggregate.ts";
import { NoticeId } from "../src/Notice/Notice.id.ts";
import { NoticeResolved, ResolveNotice } from "../src/Notice/ResolveNotice.command.ts";
import {
  ChoosePreferences,
  PreferencesChosen,
} from "../src/Preferences/ChoosePreferences.command.ts";
import { defaultEmail } from "../src/Preferences/Email.ts";
import { Preferences } from "../src/Preferences/Preferences.aggregate.ts";
import { Deferred } from "../src/Systems/Deferred.rejection.ts";
import { Mailer } from "../src/Systems/Mailer.external.ts";
import { Members } from "../src/Systems/Members.external.ts";
import { PartlySent } from "../src/Systems/PartlySent.rejection.ts";
import { Readers } from "../src/Systems/Readers.external.ts";
import { Refused } from "../src/Systems/Refused.rejection.ts";
import {
  addressed,
  as,
  at,
  author,
  failed,
  holding,
  issue,
  issued,
  story,
  ws,
} from "./fixtures.ts";

const first = NoticeId.make("publishing:settled:target-1:1");
const second = NoticeId.make("publishing:settled:target-2:1");
const outbox = Outbox.ref(author);
const email1 = emailIdOf(author, 1);

/** A post that failed, told to its author, who wants it by email, at `iso`. */
const tell = (id: NoticeId, iso: string) =>
  [
    Story.clock(iso),
    Story.when(issue(failed, undefined, id)),
    Story.then(Notice.ref(id), issued(iso, failed)),
    Story.call(Members.list, { workspaceId: ws }),
    Story.succeed(Members.list, holding([author, ["post:read"]])),
    Story.then(Notice.ref(id), addressed({ userId: author, email: true })),
  ] as const;

const opens = (id: NoticeId, closesAt: string) =>
  NoticeQueued.make({ noticeId: id, emailId: email1, closesAt: at(closesAt), opened: true });

/** The first notice, told at 09:00, in an email whose window closes at 09:05. */
const oneQueued = [
  ...tell(first, "2026-11-30T09:00:00Z"),
  Story.then(outbox, opens(first, "2026-11-30T09:05:00Z")),
] as const;

/** The send-time check of the author's membership, then the account system's answer. */
const stillThere = [
  Story.call(Members.member, { workspaceId: ws, userId: author }),
  Story.succeed(Members.member, { permissions: ["post:read"] }),
  Story.call(Readers.find, { userId: author }),
  Story.succeed(Readers.find, { _tag: "Found", locale: "fr", confirmed: true }),
] as const;

const toldInEmail = [{ noticeId: first, workspaceId: ws, kind: failed }];

describe("a notice's email", () => {
  it.effect(
    "goes when its window closes, in the reader's language, to the address the mailer reads then",
    () =>
      story(
        ...oneQueued,
        Story.clock("2026-11-30T09:04:59Z"),
        Story.then(outbox),
        Story.clock("2026-11-30T09:05:00Z"),
        Story.then(outbox, EmailClosed.make({ emailId: email1, noticeIds: [first] })),
        ...stillThere,
        Story.call(Mailer.notices, {
          emailId: email1,
          userId: author,
          locale: "fr",
          notices: toldInEmail,
          idempotencyKey: idempotencyKeyOf(email1, [first]),
        }),
        Story.succeed(Mailer.notices, {}),
        Story.then(outbox, EmailSent.make({ emailId: email1, sent: [first], skipped: [] })),
        Story.saga(SendEmail, email1, { _tag: "Completed", result: undefined }),
      ),
  );

  it.effect("gathers the notices told within its window into one email", () =>
    story(
      ...oneQueued,
      ...tell(second, "2026-11-30T09:03:00Z"),
      Story.then(
        outbox,
        NoticeQueued.make({
          noticeId: second,
          emailId: email1,
          closesAt: at("2026-11-30T09:05:00Z"),
          opened: false,
        }),
      ),
      Story.clock("2026-11-30T09:05:00Z"),
      Story.then(outbox, EmailClosed.make({ emailId: email1, noticeIds: [first, second] })),
      ...stillThere,
      Story.call(Mailer.notices, {
        notices: [...toldInEmail, { noticeId: second, workspaceId: ws, kind: failed }],
      }),
      Story.succeed(Mailer.notices, {}),
      Story.then(outbox, EmailSent.make({ emailId: email1, sent: [first, second], skipped: [] })),
    ),
  );

  it.effect("a notice told after the window closed opens the next email", () =>
    story(
      ...oneQueued,
      Story.clock("2026-11-30T09:05:00Z"),
      Story.then(outbox, EmailClosed.make({ emailId: email1, noticeIds: [first] })),
      ...stillThere,
      Story.call(Mailer.notices, { emailId: email1 }),
      Story.succeed(Mailer.notices, {}),
      Story.then(outbox, EmailSent.make({ emailId: email1, sent: [first], skipped: [] })),
      ...tell(second, "2026-11-30T09:06:00Z"),
      Story.then(
        outbox,
        NoticeQueued.make({
          noticeId: second,
          emailId: emailIdOf(author, 2),
          closesAt: at("2026-11-30T09:11:00Z"),
          opened: true,
        }),
      ),
    ),
  );

  it.effect("refused for now, it is tried again after a minute, under the same key", () =>
    story(
      ...oneQueued,
      Story.clock("2026-11-30T09:05:00Z"),
      Story.then(outbox, EmailClosed.make({ emailId: email1, noticeIds: [first] })),
      ...stillThere,
      Story.call(Mailer.notices, { idempotencyKey: idempotencyKeyOf(email1, [first]) }),
      Story.fail(Mailer.notices, Deferred.make()),
      Story.then(outbox),
      Story.saga(SendEmail, email1, { _tag: "Running" }),
      Story.clock("2026-11-30T09:06:00Z"),
      ...stillThere,
      Story.call(Mailer.notices, { idempotencyKey: idempotencyKeyOf(email1, [first]) }),
      Story.succeed(Mailer.notices, {}),
      Story.then(outbox, EmailSent.make({ emailId: email1, sent: [first], skipped: [] })),
    ),
  );

  it.effect("refused for now through every try, about five hours, it is given up", () =>
    story(
      ...oneQueued,
      Story.clock("2026-11-30T09:05:00Z"),
      Story.then(outbox, EmailClosed.make({ emailId: email1, noticeIds: [first] })),
      ...stillThere,
      Story.call(Mailer.notices, {}),
      Story.fail(Mailer.notices, Deferred.make()),
      Story.advance("1 minute"),
      ...stillThere,
      Story.call(Mailer.notices, {}),
      Story.fail(Mailer.notices, Deferred.make()),
      Story.advance("5 minutes"),
      ...stillThere,
      Story.call(Mailer.notices, {}),
      Story.fail(Mailer.notices, Deferred.make()),
      Story.advance("15 minutes"),
      ...stillThere,
      Story.call(Mailer.notices, {}),
      Story.fail(Mailer.notices, Deferred.make()),
      Story.advance("1 hour"),
      ...stillThere,
      Story.call(Mailer.notices, {}),
      Story.fail(Mailer.notices, Deferred.make()),
      Story.advance("4 hours"),
      ...stillThere,
      Story.call(Mailer.notices, {}),
      Story.fail(Mailer.notices, Deferred.make()),
      Story.then(
        outbox,
        EmailFailed.make({ emailId: email1, reason: "gaveUp", noticeIds: [first] }),
      ),
      Story.saga(SendEmail, email1, { _tag: "Completed", result: undefined }),
    ),
  );

  it.effect("refused for good, it fails at once; the notice stays in the app", () =>
    story(
      ...oneQueued,
      Story.clock("2026-11-30T09:05:00Z"),
      Story.then(outbox, EmailClosed.make({ emailId: email1, noticeIds: [first] })),
      ...stillThere,
      Story.call(Mailer.notices, {}),
      Story.fail(Mailer.notices, Refused.make({ refusedFor: "recipient" })),
      Story.then(
        outbox,
        EmailFailed.make({ emailId: email1, reason: "refused", noticeIds: [first] }),
      ),
    ),
  );
});

/** Both notices in one email, closed at 09:05, and the first try sends the first one's alone. */
const partlySent = [
  ...oneQueued,
  ...tell(second, "2026-11-30T09:01:00Z"),
  Story.then(
    outbox,
    NoticeQueued.make({
      noticeId: second,
      emailId: email1,
      closesAt: at("2026-11-30T09:05:00Z"),
      opened: false,
    }),
  ),
  Story.clock("2026-11-30T09:05:00Z"),
  Story.then(outbox, EmailClosed.make({ emailId: email1, noticeIds: [first, second] })),
  ...stillThere,
  Story.call(Mailer.notices, { idempotencyKey: idempotencyKeyOf(email1, [first, second]) }),
  Story.fail(Mailer.notices, PartlySent.make({ sent: [first] })),
  Story.then(outbox),
] as const;

const secondAlone = [{ noticeId: second, workspaceId: ws, kind: failed }];

describe("an email the transport took in part", () => {
  it.effect("tells only the rest at the next try, and counts both as sent", () =>
    story(
      ...partlySent,
      Story.advance("1 minute"),
      ...stillThere,
      Story.call(Mailer.notices, {
        notices: secondAlone,
        idempotencyKey: idempotencyKeyOf(email1, [second]),
      }),
      Story.succeed(Mailer.notices, {}),
      Story.then(outbox, EmailSent.make({ emailId: email1, sent: [first, second], skipped: [] })),
    ),
  );

  it.effect("never tells again a notice that went, even one resolved since", () =>
    story(
      ...partlySent,
      Story.when(ResolveNotice.make({ noticeId: first })),
      Story.then(
        Notice.ref(first),
        NoticeResolved.make({ resolvedAt: at("2026-11-30T09:05:00Z") }),
      ),
      Story.advance("1 minute"),
      ...stillThere,
      Story.call(Mailer.notices, {
        notices: secondAlone,
        idempotencyKey: idempotencyKeyOf(email1, [second]),
      }),
      Story.succeed(Mailer.notices, {}),
      Story.then(outbox, EmailSent.make({ emailId: email1, sent: [first, second], skipped: [] })),
    ),
  );

  it.effect("ends sent when the rest left the email between tries", () =>
    story(
      ...partlySent,
      Story.when(ResolveNotice.make({ noticeId: second })),
      Story.then(
        Notice.ref(second),
        NoticeResolved.make({ resolvedAt: at("2026-11-30T09:05:00Z") }),
      ),
      Story.advance("1 minute"),
      // Nothing is left to tell: the account system is not asked again.
      Story.call(Members.member, { workspaceId: ws, userId: author }),
      Story.succeed(Members.member, { permissions: ["post:read"] }),
      Story.then(outbox, EmailSent.make({ emailId: email1, sent: [first], skipped: [second] })),
    ),
  );

  it.effect("refused for good after, fails with the rest alone", () =>
    story(
      ...partlySent,
      Story.advance("1 minute"),
      ...stillThere,
      Story.call(Mailer.notices, { notices: secondAlone }),
      Story.fail(Mailer.notices, Refused.make({ refusedFor: "recipient" })),
      Story.then(
        outbox,
        EmailFailed.make({ emailId: email1, reason: "refused", noticeIds: [second] }),
      ),
    ),
  );
});

describe("an email's notices are checked again when it goes", () => {
  it.effect("a category turned off meanwhile is not emailed, and the email is skipped", () =>
    story(
      ...oneQueued,
      as(author),
      Story.when(ChoosePreferences.make({ userId: author, email: { postFailed: false } })),
      Story.then(
        Preferences.ref(author),
        PreferencesChosen.make({ email: { ...defaultEmail, postFailed: false }, everyPost: false }),
      ),
      Story.replied({ email: { ...defaultEmail, postFailed: false }, everyPost: false }),
      Story.clock("2026-11-30T09:05:00Z"),
      Story.then(outbox, EmailClosed.make({ emailId: email1, noticeIds: [first] })),
      Story.then(
        outbox,
        EmailSkipped.make({ emailId: email1, reason: "nothingWanted", skipped: [first] }),
      ),
    ),
  );

  it.effect("a notice resolved meanwhile is left out, and the others go", () =>
    story(
      ...oneQueued,
      ...tell(second, "2026-11-30T09:01:00Z"),
      Story.then(
        outbox,
        NoticeQueued.make({
          noticeId: second,
          emailId: email1,
          closesAt: at("2026-11-30T09:05:00Z"),
          opened: false,
        }),
      ),
      Story.when(ResolveNotice.make({ noticeId: first })),
      Story.then(
        Notice.ref(first),
        NoticeResolved.make({ resolvedAt: at("2026-11-30T09:01:00Z") }),
      ),
      Story.clock("2026-11-30T09:05:00Z"),
      Story.then(outbox, EmailClosed.make({ emailId: email1, noticeIds: [first, second] })),
      ...stillThere,
      Story.call(Mailer.notices, {
        notices: [{ noticeId: second, workspaceId: ws, kind: failed }],
      }),
      Story.succeed(Mailer.notices, {}),
      Story.then(outbox, EmailSent.make({ emailId: email1, sent: [second], skipped: [first] })),
    ),
  );

  it.effect(
    "a notice resolved between two tries leaves the email, which goes under another key",
    () =>
      story(
        ...oneQueued,
        ...tell(second, "2026-11-30T09:01:00Z"),
        Story.then(
          outbox,
          NoticeQueued.make({
            noticeId: second,
            emailId: email1,
            closesAt: at("2026-11-30T09:05:00Z"),
            opened: false,
          }),
        ),
        Story.clock("2026-11-30T09:05:00Z"),
        Story.then(outbox, EmailClosed.make({ emailId: email1, noticeIds: [first, second] })),
        ...stillThere,
        Story.call(Mailer.notices, { idempotencyKey: idempotencyKeyOf(email1, [first, second]) }),
        Story.fail(Mailer.notices, Deferred.make()),
        Story.when(ResolveNotice.make({ noticeId: first })),
        Story.then(
          Notice.ref(first),
          NoticeResolved.make({ resolvedAt: at("2026-11-30T09:05:00Z") }),
        ),
        Story.advance("1 minute"),
        ...stillThere,
        Story.call(Mailer.notices, {
          notices: [{ noticeId: second, workspaceId: ws, kind: failed }],
          idempotencyKey: idempotencyKeyOf(email1, [second]),
        }),
        Story.succeed(Mailer.notices, {}),
        Story.then(outbox, EmailSent.make({ emailId: email1, sent: [second], skipped: [first] })),
      ),
  );

  it.effect("a reader who left the workspace, or may no longer read its posts, gets none", () =>
    story(
      ...oneQueued,
      Story.clock("2026-11-30T09:05:00Z"),
      Story.then(outbox, EmailClosed.make({ emailId: email1, noticeIds: [first] })),
      Story.call(Members.member, { workspaceId: ws, userId: author }),
      Story.succeed(Members.member, { permissions: null }),
      Story.then(
        outbox,
        EmailSkipped.make({ emailId: email1, reason: "nothingWanted", skipped: [first] }),
      ),
    ),
  );

  it.effect("a person whose account is gone gets none", () =>
    story(
      ...oneQueued,
      Story.clock("2026-11-30T09:05:00Z"),
      Story.then(outbox, EmailClosed.make({ emailId: email1, noticeIds: [first] })),
      Story.call(Members.member, { workspaceId: ws, userId: author }),
      Story.succeed(Members.member, { permissions: ["post:read"] }),
      Story.call(Readers.find, { userId: author }),
      Story.succeed(Readers.find, { _tag: "Gone" }),
      Story.then(
        outbox,
        EmailSkipped.make({ emailId: email1, reason: "readerGone", skipped: [first] }),
      ),
    ),
  );
});
