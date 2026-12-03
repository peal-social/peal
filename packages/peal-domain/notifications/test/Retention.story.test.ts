import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { List } from "../src/Inbox/List.query.ts";
import { MarkRead } from "../src/Inbox/MarkRead.command.ts";
import { NoticeNotFound } from "../src/Inbox/NoticeNotFound.rejection.ts";
import { ExpireNotice, NoticeExpired } from "../src/Notice/ExpireNotice.command.ts";
import { Notice } from "../src/Notice/Notice.aggregate.ts";
import { NoticeId } from "../src/Notice/Notice.id.ts";
import { NoticeResolved, ResolveNotice } from "../src/Notice/ResolveNotice.command.ts";
import { Tombstone } from "../src/Notice/Tombstone.compaction.ts";
import { Members } from "../src/Systems/Members.external.ts";
import {
  addressed,
  as,
  at,
  author,
  byAuthor,
  holding,
  issue,
  issued,
  notice,
  noticeId,
  published,
  story,
  ws,
} from "./fixtures.ts";

/** A post published, told to its author in the app only, on 2026-11-30 at 09:00. */
const told = [
  Story.clock("2026-11-30T09:00:00Z"),
  Story.when(issue(published)),
  Story.then(notice, issued("2026-11-30T09:00:00Z", published)),
  Story.call(Members.list, { workspaceId: ws }),
  Story.succeed(Members.list, holding([author, ["post:read"]])),
  Story.then(notice, addressed({ userId: author, email: false })),
] as const;

const expiredAt = "2027-05-29T09:00:00Z";

describe("a notice's retention", () => {
  it.effect("keeps a notice 180 days on its reader's list", () =>
    story(
      ...told,
      Story.clock("2027-05-29T08:59:00Z"),
      Story.then(notice),
      as(author),
      Story.query(List, { userId: author }, [{ noticeId, read: false }]),
    ),
  );

  it.effect(
    "then leaves only a tombstone: off every list, nothing of what it told nor to whom",
    () =>
      story(
        ...told,
        Story.clock(expiredAt),
        // Compacted at once by Retention: the stream holds the tombstone alone,
        // which a story reads through the state (the history before is gone).
        Story.state(notice, { _tag: "Expired", expiredAt: at(expiredAt) }),
        as(author),
        Story.query(List, { userId: author }, []),
        Story.when(MarkRead.make({ userId: author, noticeId })),
        Story.rejected(NoticeNotFound.make({ noticeId })),
      ),
  );

  it.effect("is still told once: asked for again after its retention, it tells nobody", () =>
    story(
      ...told,
      Story.clock(expiredAt),
      Story.state(notice, { _tag: "Expired", expiredAt: at(expiredAt) }),
      Story.clock("2028-01-01T00:00:00Z"),
      Story.when(issue(published, byAuthor), { commandId: "told-again-a-year-later" }),
      Story.then(notice),
      Story.when(ResolveNotice.make({ noticeId })),
      Story.then(notice),
      Story.state(notice, { _tag: "Expired", expiredAt: at(expiredAt) }),
    ),
  );

  it.effect("compacts the tombstone to its one event, and losing nothing of any other state", () =>
    story(
      ...told,
      Story.compact(notice, Tombstone),
      Story.state(notice, {
        _tag: "Issued",
        readers: [{ userId: author, email: false }],
        resolvedAt: null,
      }),
      Story.clock(expiredAt),
      Story.then(notice, NoticeExpired.make({ expiredAt: at(expiredAt) })),
      Story.compact(notice, Tombstone),
      Story.state(notice, { _tag: "Expired", expiredAt: at(expiredAt) }),
    ),
  );

  it.effect(
    "expires nothing that was never told, and leaves a notice settled before it was asked for alone",
    () => {
      const settled = Notice.ref(NoticeId.make("publishing:settled:target-9:1"));
      return story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.when(ExpireNotice.make({ noticeId: settled.id })),
        Story.then(settled),
        Story.when(ResolveNotice.make({ noticeId: settled.id })),
        Story.then(settled, NoticeResolved.make({ resolvedAt: at("2026-11-30T09:00:00Z") })),
        Story.when(ExpireNotice.make({ noticeId: settled.id }), { commandId: "expire-settled" }),
        Story.then(settled),
      );
    },
  );
});
