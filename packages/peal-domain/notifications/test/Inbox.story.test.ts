import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { staff } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { NotSignedIn } from "peal-domain-shared/NotSignedIn.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Inbox } from "../src/Inbox/Inbox.aggregate.ts";
import { InvalidCursor, List } from "../src/Inbox/List.query.ts";
import { AllRead, MarkAllRead } from "../src/Inbox/MarkAllRead.command.ts";
import { MarkRead, NoticeRead } from "../src/Inbox/MarkRead.command.ts";
import { NoticeNotFound } from "../src/Inbox/NoticeNotFound.rejection.ts";
import { Unread } from "../src/Inbox/Unread.query.ts";
import { Notice } from "../src/Notice/Notice.aggregate.ts";
import { NoticeId } from "../src/Notice/Notice.id.ts";
import { NoticeResolved, ResolveNotice } from "../src/Notice/ResolveNotice.command.ts";
import { NotYours } from "../src/NotYours.rejection.ts";
import { Members } from "../src/Systems/Members.external.ts";
import {
  addressed,
  as,
  asKey,
  at,
  author,
  holding,
  issue,
  issued,
  published,
  scheduler,
  story,
  ws,
} from "./fixtures.ts";

const first = NoticeId.make("publishing:settled:target-1:1");
const second = NoticeId.make("publishing:settled:target-2:1");
const third = NoticeId.make("publishing:settled:target-3:1");
const inbox = Inbox.ref(author);

/** A post published, told to its author in the app, at `iso`. */
const tell = (id: NoticeId, iso: string) =>
  [
    Story.clock(iso),
    Story.when(issue(published, undefined, id)),
    Story.then(Notice.ref(id), issued(iso, published)),
    Story.call(Members.list, { workspaceId: ws }),
    Story.succeed(Members.list, holding([author, ["post:read"]])),
    Story.then(Notice.ref(id), addressed({ userId: author, email: false })),
  ] as const;

describe("reading one's notices", () => {
  it.effect("the person lists their notices newest first, and marks one read", () =>
    story(
      ...tell(first, "2026-11-30T09:00:00Z"),
      ...tell(second, "2026-11-30T10:00:00Z"),
      as(author),
      Story.query(List, { userId: author }, [
        { noticeId: second, read: false, kind: published },
        { noticeId: first, read: false },
      ]),
      Story.query(Unread, { userId: author }, { count: 2 }),
      Story.when(MarkRead.make({ userId: author, noticeId: first })),
      Story.then(inbox, NoticeRead.make({ noticeId: first, issuedAt: at("2026-11-30T09:00:00Z") })),
      Story.replied({
        readUpTo: null,
        read: [{ noticeId: first, issuedAt: at("2026-11-30T09:00:00Z") }],
      }),
      Story.query(List, { userId: author, unread: true }, [{ noticeId: second }]),
      Story.query(Unread, { userId: author }, { count: 1 }),
      Story.when(MarkRead.make({ userId: author, noticeId: first }), { commandId: "read-again" }),
      Story.then(inbox),
    ),
  );

  it.effect(
    "marking all read covers every notice issued until now, and keeps the list of marks short",
    () =>
      story(
        ...tell(first, "2026-11-30T09:00:00Z"),
        ...tell(second, "2026-11-30T10:00:00Z"),
        as(author),
        Story.when(MarkRead.make({ userId: author, noticeId: second })),
        Story.then(
          inbox,
          NoticeRead.make({ noticeId: second, issuedAt: at("2026-11-30T10:00:00Z") }),
        ),
        Story.clock("2026-11-30T11:00:00Z"),
        Story.when(MarkAllRead.make({ userId: author })),
        Story.then(inbox, AllRead.make({ upTo: at("2026-11-30T11:00:00Z") })),
        Story.replied({ readUpTo: at("2026-11-30T11:00:00Z"), read: [] }),
        Story.query(Unread, { userId: author }, { count: 0 }),
        ...tell(third, "2026-11-30T12:00:00Z"),
        as(author),
        Story.query(List, { userId: author, unread: true }, [{ noticeId: third }]),
        Story.when(MarkRead.make({ userId: author, noticeId: first })),
        Story.then(inbox),
      ),
  );

  it.effect("a notice someone dealt with reads as read for everyone", () =>
    story(
      ...tell(first, "2026-11-30T09:00:00Z"),
      Story.when(ResolveNotice.make({ noticeId: first })),
      Story.then(
        Notice.ref(first),
        NoticeResolved.make({ resolvedAt: at("2026-11-30T09:00:00Z") }),
      ),
      as(author),
      Story.query(List, { userId: author }, [{ noticeId: first, read: true }]),
      Story.query(Unread, { userId: author }, { count: 0 }),
    ),
  );

  it.effect("the list pages by cursor, and refuses a cursor it did not give", () =>
    story(
      ...tell(first, "2026-11-30T09:00:00Z"),
      ...tell(second, "2026-11-30T10:00:00Z"),
      ...tell(third, "2026-11-30T11:00:00Z"),
      as(author),
      Story.query(
        List,
        { userId: author },
        (page) => {
          assert.deepStrictEqual(
            page.entries.map((row) => row.noticeId),
            [third, second],
          );
          assert.isNotNull(page.cursor);
        },
        { take: 2 },
      ),
      Story.query(List, { userId: author }, [{ noticeId: first }], {
        take: 2,
        after: "1796032800000.publishing:settled:target-2:1",
      }),
      Story.query(List, { userId: author }, undefined, { after: "no-cursor" }),
      Story.rejected(InvalidCursor.make()),
    ),
  );
});

describe("one's notices are one's own", () => {
  it.effect("a notice not told to the person is not found", () =>
    story(
      ...tell(first, "2026-11-30T09:00:00Z"),
      as(scheduler),
      Story.when(MarkRead.make({ userId: scheduler, noticeId: first })),
      Story.rejected(NoticeNotFound.make({ noticeId: first })),
      Story.when(MarkRead.make({ userId: scheduler, noticeId: NoticeId.make("never-told") })),
      Story.rejected(NoticeNotFound.make({ noticeId: "never-told" })),
    ),
  );

  it.effect("another person's inbox is refused", () =>
    story(
      as(scheduler),
      Story.when(MarkAllRead.make({ userId: author })),
      Story.rejected(NotYours.make()),
      Story.query(List, { userId: author }),
      Story.rejected(NotYours.make()),
      Story.query(Unread, { userId: author }),
      Story.rejected(NotYours.make()),
    ),
  );

  it.effect("an API key reaches no one's notices", () =>
    story(
      asKey(author),
      Story.when(MarkAllRead.make({ userId: author })),
      Story.rejected(PersonRequired.make()),
      Story.query(List, { userId: author }),
      Story.rejected(PersonRequired.make()),
    ),
  );

  it.effect("staff acting as the person read their notices, and mark nothing", () =>
    story(
      as(author, { _tag: "Session", secondFactor: true, impersonatedBy: scheduler }),
      Story.query(Unread, { userId: author }, { count: 0 }),
      Story.when(MarkAllRead.make({ userId: author })),
      Story.rejected(PersonRequired.make()),
    ),
  );

  it.effect("staff in their own session and the server are no person", () =>
    story(
      Story.provide(CurrentActor, staff("staff-1")),
      Story.when(MarkAllRead.make({ userId: author })),
      Story.rejected(NotSignedIn.make()),
    ),
  );
});
