import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { emailIdOf } from "../src/Email/Email.id.ts";
import { Outbox } from "../src/Email/Outbox.aggregate.ts";
import { NoticeQueued } from "../src/Email/QueueNotice.command.ts";
import { ResolveNotice, NoticeResolved } from "../src/Notice/ResolveNotice.command.ts";
import { Members } from "../src/Systems/Members.external.ts";
import {
  addressed,
  at,
  author,
  byAuthor,
  failed,
  holding,
  issue,
  issued,
  notice,
  scheduler,
  story,
  viewer,
  ws,
} from "./fixtures.ts";

const authorOutbox = Outbox.ref(author);
const queued = (iso: string, opened = true) =>
  NoticeQueued.make({
    noticeId: notice.id,
    emailId: emailIdOf(author, 1),
    closesAt: at(iso),
    opened,
  });

describe("a notice", () => {
  it.effect(
    "is told to the post's author, in the app and by email, and to nobody else by default",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.when(issue()),
        Story.then(notice, issued("2026-11-30T09:00:00Z")),
        Story.call(Members.list, { workspaceId: ws, permissions: ["post:read", "post:schedule"] }),
        Story.succeed(
          Members.list,
          holding(
            [author, ["post:read"]],
            [scheduler, ["post:read", "post:schedule"]],
            [viewer, ["post:read"]],
          ),
        ),
        Story.then(notice, addressed({ userId: author, email: true })),
        Story.then(authorOutbox, queued("2026-11-30T09:05:00Z")),
      ),
  );

  it.effect("is told once: asked for again, under another command id, it tells nobody again", () =>
    story(
      Story.given(
        notice,
        issued("2026-11-30T09:00:00Z"),
        addressed({ userId: author, email: false }),
      ),
      Story.when(issue(failed, byAuthor), { commandId: "a-second-request" }),
      Story.then(notice),
    ),
  );

  it.effect("resolved once told, it is resolved once", () =>
    story(
      Story.given(
        notice,
        issued("2026-11-30T09:00:00Z"),
        addressed({ userId: author, email: false }),
      ),
      Story.clock("2026-11-30T10:00:00Z"),
      Story.when(ResolveNotice.make({ noticeId: notice.id })),
      Story.then(notice, NoticeResolved.make({ resolvedAt: at("2026-11-30T10:00:00Z") })),
      Story.when(ResolveNotice.make({ noticeId: notice.id }), { commandId: "resolve-again" }),
      Story.then(notice),
    ),
  );

  it.effect("resolved before it was asked for, it is never told", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.when(ResolveNotice.make({ noticeId: notice.id })),
      Story.then(notice, NoticeResolved.make({ resolvedAt: at("2026-11-30T09:00:00Z") })),
      Story.when(issue()),
      Story.then(notice),
    ),
  );
});
