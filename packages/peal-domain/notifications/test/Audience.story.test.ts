import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import type { UserId } from "peal-domain-shared/User.id";
import { emailIdOf } from "../src/Email/Email.id.ts";
import { Outbox } from "../src/Email/Outbox.aggregate.ts";
import { NoticeQueued } from "../src/Email/QueueNotice.command.ts";
import { AddressNotice } from "../src/Notice/AddressNotice.command.ts";
import { nobodyNamed } from "../src/Notice/Audience.ts";
import { NoticeResolved, ResolveNotice } from "../src/Notice/ResolveNotice.command.ts";
import {
  ChoosePreferences,
  PreferencesChosen,
} from "../src/Preferences/ChoosePreferences.command.ts";
import { defaultEmail } from "../src/Preferences/Email.ts";
import { Preferences } from "../src/Preferences/Preferences.aggregate.ts";
import { Members } from "../src/Systems/Members.external.ts";
import {
  socialAccountId,
  addressed,
  as,
  at,
  author,
  byAuthor,
  failed,
  holding,
  issue,
  issued,
  notice,
  owner,
  postId,
  published,
  reconnect,
  scheduler,
  story,
  tokenExpired,
  viewer,
  ws,
} from "./fixtures.ts";

const schedules = ["post:read", "post:schedule"];

// The reader's first email opens at 09:00 and closes five minutes on.
const queuedFor = (userId: UserId) =>
  NoticeQueued.make({
    noticeId: notice.id,
    emailId: emailIdOf(userId, 1),
    closesAt: at("2026-11-30T09:05:00Z"),
    opened: true,
  });

// Readers' emails are left out of these stories by choosing a kind nobody
// wants by email (a post published) unless the story is about the email:
// what a queued email does is told in Email.story.test.ts.
describe("who is told", () => {
  it.effect("a post without an author is told to every member who may schedule posts", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.when(issue(published, nobodyNamed)),
      Story.then(notice, issued("2026-11-30T09:00:00Z", published, nobodyNamed)),
      Story.call(Members.list, { workspaceId: ws }),
      Story.succeed(Members.list, holding([scheduler, schedules], [viewer, ["post:read"]])),
      Story.then(notice, addressed({ userId: scheduler, email: false })),
    ),
  );

  it.effect("a post whose author left is told as one without an author", () =>
    story(
      Story.given(notice, issued("2026-11-30T09:00:00Z", published)),
      Story.when(
        AddressNotice.make({
          noticeId: notice.id,
          members: [{ userId: scheduler, mayAct: true, mayReconnect: false }],
        }),
      ),
      Story.then(notice, addressed({ userId: scheduler, email: false })),
    ),
  );

  it.effect("a member who chose to hear of every post is told of others' posts", () =>
    story(
      as(scheduler),
      Story.when(ChoosePreferences.make({ userId: scheduler, everyPost: true })),
      Story.then(
        Preferences.ref(scheduler),
        PreferencesChosen.make({ email: defaultEmail, everyPost: true }),
      ),
      Story.replied({ email: defaultEmail, everyPost: true }),
      Story.clock("2026-11-30T09:00:00Z"),
      Story.when(issue(published)),
      Story.then(notice, issued("2026-11-30T09:00:00Z", published)),
      Story.call(Members.list, { workspaceId: ws }),
      Story.succeed(
        Members.list,
        holding([author, ["post:read"]], [scheduler, schedules], [viewer, ["post:read"]]),
      ),
      Story.then(
        notice,
        addressed({ userId: author, email: false }, { userId: scheduler, email: false }),
      ),
    ),
  );

  it.effect("whoever did what it tells is not told", () =>
    story(
      Story.given(
        notice,
        issued("2026-11-30T09:00:00Z", published, { ...nobodyNamed, except: scheduler }),
      ),
      Story.when(
        AddressNotice.make({
          noticeId: notice.id,
          members: [
            { userId: scheduler, mayAct: true, mayReconnect: false },
            { userId: owner, mayAct: true, mayReconnect: false },
          ],
        }),
      ),
      Story.then(notice, addressed({ userId: owner, email: false })),
    ),
  );

  it.effect(
    "a social account to reconnect is told to every member who may connect social accounts",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.when(issue(reconnect, nobodyNamed)),
        Story.then(notice, issued("2026-11-30T09:00:00Z", reconnect, nobodyNamed)),
        Story.call(Members.list, { workspaceId: ws, permissions: ["social-accounts:connect"] }),
        Story.succeed(Members.list, holding()),
        Story.then(notice, addressed()),
      ),
  );

  it.effect("a video is told to the member who asked for it alone, in the app only", () => {
    const video = {
      _tag: "VideoGenerationEnded" as const,
      generationId: "generation-1",
      mediaId: "media-1",
      outcome: "succeeded" as const,
      reason: null,
    };
    return story(
      Story.given(notice, issued("2026-11-30T09:00:00Z", video, byAuthor)),
      Story.when(
        AddressNotice.make({
          noticeId: notice.id,
          members: [
            { userId: author, mayAct: true, mayReconnect: false },
            { userId: owner, mayAct: true, mayReconnect: false },
          ],
        }),
      ),
      Story.then(notice, addressed({ userId: author, email: false })),
    );
  });

  it.effect(
    "an approval asked for is told to every member who may approve, and the post's followers",
    () => {
      const approval = {
        _tag: "PostApprovalRequested" as const,
        postId,
        scheduledAt: at("2026-12-01T09:00:00Z"),
      };
      return story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(
          notice,
          issued("2026-11-30T09:00:00Z", approval, { ...nobodyNamed, followers: [viewer] }),
        ),
        Story.when(
          AddressNotice.make({
            noticeId: notice.id,
            members: [
              { userId: owner, mayAct: true, mayReconnect: false },
              { userId: viewer, mayAct: false, mayReconnect: false },
              { userId: scheduler, mayAct: false, mayReconnect: false },
            ],
          }),
        ),
        Story.then(
          notice,
          addressed({ userId: owner, email: true }, { userId: viewer, email: true }),
        ),
        Story.then(Outbox.ref(owner), queuedFor(owner)),
        Story.then(Outbox.ref(viewer), queuedFor(viewer)),
      );
    },
  );

  it.effect("an address already settled is not settled again", () =>
    story(
      Story.given(
        notice,
        issued("2026-11-30T09:00:00Z", published),
        addressed({ userId: author, email: false }),
      ),
      Story.when(
        AddressNotice.make({
          noticeId: notice.id,
          members: [{ userId: author, mayAct: true, mayReconnect: false }],
        }),
      ),
      Story.then(notice),
    ),
  );
});

describe("who is emailed when told", () => {
  it.effect(
    "a post that awaits a reconnection is not emailed to a reader who gets the social account's reconnect email",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.when(issue(tokenExpired)),
        Story.then(notice, issued("2026-11-30T09:00:00Z", tokenExpired)),
        Story.call(Members.list, {
          workspaceId: ws,
          permissions: ["post:read", "post:schedule", "social-accounts:connect"],
        }),
        Story.succeed(
          Members.list,
          holding([author, ["post:read", "post:schedule", "social-accounts:connect"]]),
        ),
        Story.then(notice, addressed({ userId: author, email: false })),
      ),
  );

  it.effect("a reader who turned a category off is told in the app alone", () =>
    story(
      as(author),
      Story.when(ChoosePreferences.make({ userId: author, email: { postFailed: false } })),
      Story.then(
        Preferences.ref(author),
        PreferencesChosen.make({ email: { ...defaultEmail, postFailed: false }, everyPost: false }),
      ),
      Story.replied({ email: { ...defaultEmail, postFailed: false }, everyPost: false }),
      Story.given(notice, issued("2026-11-30T09:00:00Z", failed)),
      Story.when(
        AddressNotice.make({
          noticeId: notice.id,
          members: [{ userId: author, mayAct: false, mayReconnect: false }],
        }),
      ),
      Story.then(notice, addressed({ userId: author, email: false })),
    ),
  );

  it.effect(
    "a notice resolved before its readers are known reaches the app, and emails nobody",
    () =>
      story(
        Story.given(
          notice,
          issued("2026-11-30T09:00:00Z", failed),
          NoticeResolved.make({ resolvedAt: at("2026-11-30T09:00:01Z") }),
        ),
        Story.when(
          AddressNotice.make({
            noticeId: notice.id,
            members: [{ userId: author, mayAct: false, mayReconnect: false }],
          }),
        ),
        Story.then(notice, addressed({ userId: author, email: false })),
      ),
  );

  it.effect("billing's notices are emailed whatever the choices", () => {
    const cancelled = {
      _tag: "SubscriptionCancelled" as const,
      plan: "pro" as const,
      endsAt: at("2026-12-31T00:00:00Z"),
    };
    return story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(notice, issued("2026-11-30T09:00:00Z", cancelled, nobodyNamed)),
      Story.when(
        AddressNotice.make({
          noticeId: notice.id,
          members: [{ userId: owner, mayAct: true, mayReconnect: false }],
        }),
      ),
      Story.then(notice, addressed({ userId: owner, email: true })),
      Story.then(Outbox.ref(owner), queuedFor(owner)),
    );
  });

  it.effect(
    "a workspace where nobody may act tells nobody, and resolving it still says it was dealt with",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(
          notice,
          issued(
            "2026-11-30T09:00:00Z",
            { _tag: "MessagesTurnedOff", socialAccountId },
            nobodyNamed,
          ),
        ),
        Story.when(AddressNotice.make({ noticeId: notice.id, members: [] })),
        Story.then(notice, addressed()),
        Story.when(ResolveNotice.make({ noticeId: notice.id })),
        Story.then(notice, NoticeResolved.make({ resolvedAt: at("2026-11-30T09:00:00Z") })),
      ),
  );
});
