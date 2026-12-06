import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { member } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Allowance } from "../src/Allowance/Allowance.external.ts";
import { digestOf } from "../src/Duplicates/Digest.ts";
import { FingerprintKept } from "../src/Duplicates/FingerprintKept.event.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import { DropTarget, TargetDropped } from "../src/Post/DropTarget.command.ts";
import { EditPost, PostEdited } from "../src/Post/EditPost.command.ts";
import { PostChanged } from "../src/Post/PostChanged.rejection.ts";
import { applyAll, stateDigestOf, type PostState } from "../src/Post/PostState.ts";
import { SchedulePost } from "../src/Post/SchedulePost.command.ts";
import { PostUnscheduled, UnschedulePost } from "../src/Post/UnschedulePost.command.ts";
import type { When } from "../src/Schedule/Schedule.ts";
import {
  as,
  at,
  created,
  granted,
  hello,
  known,
  mastodon,
  november,
  oneTarget,
  otherWs,
  paris,
  post,
  postId,
  scheduled,
  scheduler,
  story,
  t1,
  text,
  twoTargets,
  ws,
} from "./fixtures.ts";

// Direct unit/story proof for the atomic commit-time optimistic concurrency
// guards (`expectedRevision`, `expectedDigest`) on `SchedulePost` and
// `UnschedulePost` (C-14). Synthetic ids and text only.

const instant = (iso: string): When => ({ _tag: "Instant", at: at(iso), timeZone: paris });
const fingerprints = Fingerprints.ref(mastodon);
const kept = (iso: string) =>
  FingerprintKept.make({ postId, digest: digestOf(hello), at: at(iso) });

const digestAfter = (
  events: ReadonlyArray<Parameters<typeof applyAll>[1][number]>,
  clockIso = "2026-11-30T09:00:00Z",
): string => {
  const state = applyAll({ _tag: "Absent" } as PostState, events, at(clockIso));
  if (state._tag !== "Created") throw new Error("expected Created post state");
  return stateDigestOf(state);
};

describe("atomic expectedRevision / expectedDigest guard on SchedulePost", () => {
  it.effect("commits when both expectedRevision and expectedDigest match the live post", () => {
    const draft = created();
    const expectedDigest = digestAfter([draft]);
    return story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, draft),
      as(scheduler),
      granted(),
      known(),
      Story.when(
        SchedulePost.make({
          postId,
          workspaceId: ws,
          when: instant("2026-11-30T10:00:00Z"),
          queueId: null,
          expectedRevision: 0,
          expectedDigest,
        }),
      ),
      Story.then(post, scheduled("2026-11-30T10:00:00Z", 1)),
      Story.then(fingerprints, kept("2026-11-30T10:00:00Z")),
    );
  });

  it.effect(
    "rejects with PostChanged when EditPost mutated content at the same revision (D1 -> D2)",
    () => {
      const draft = created();
      const digestD1 = digestAfter([draft]);
      const edited = text("Unapproved edited content D2");
      return story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(post, draft),
        as(scheduler),
        Story.when(EditPost.make({ postId, content: edited, targets: oneTarget })),
        Story.then(post, PostEdited.make({ content: edited, targets: oneTarget })),
        granted(),
        known(),
        Story.when(
          SchedulePost.make({
            postId,
            workspaceId: ws,
            when: instant("2026-11-30T10:00:00Z"),
            queueId: null,
            expectedRevision: 0,
            expectedDigest: digestD1,
          }),
        ),
        Story.rejected(PostChanged.make()),
        Story.then(post),
      );
    },
  );

  it.effect("rejects with PostChanged when expectedRevision is stale", () => {
    const draft = created();
    return story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, draft, scheduled("2026-11-30T10:00:00Z", 1)),
      as(scheduler),
      granted(),
      known(),
      Story.when(
        SchedulePost.make({
          postId,
          workspaceId: ws,
          when: instant("2026-11-30T11:00:00Z"),
          queueId: null,
          expectedRevision: 0,
        }),
      ),
      Story.rejected(PostChanged.make()),
      Story.then(post),
    );
  });

  it.effect(
    "rejects with MissingPermission (not PostChanged) for a caller from another workspace",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(post, created()),
        Story.provide(CurrentActor, member(otherWs, scheduler, "other-user")),
        granted(),
        known(),
        Story.when(
          SchedulePost.make({
            postId,
            workspaceId: ws,
            when: instant("2026-11-30T10:00:00Z"),
            queueId: null,
            expectedRevision: 99,
            expectedDigest: "wrong-digest",
          }),
        ),
        Story.rejected(MissingPermission.make({ permission: "post:schedule" })),
      ),
  );
});

describe("atomic expectedRevision / expectedDigest guard on UnschedulePost", () => {
  it.effect("commits when expectedRevision and expectedDigest match the scheduled post", () => {
    const draft = created();
    const sched = scheduled("2026-11-30T10:00:00Z", 1);
    const expectedDigest = digestAfter([draft, sched]);
    return story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, draft, sched),
      as(scheduler),
      Story.when(UnschedulePost.make({ postId, expectedRevision: 1, expectedDigest })),
      Story.then(
        post,
        PostUnscheduled.make({ revision: 2, freed: { slot: null, month: november } }),
      ),
      Story.call(Allowance.release, {
        claimId: "post-1@2026-11",
        workspaceId: ws,
        month: november,
      }),
      Story.succeed(Allowance.release, undefined),
    );
  });

  it.effect(
    "rejects with PostChanged (not silent no-op) when the post was already unscheduled to Draft",
    () => {
      const draft = created();
      const sched = scheduled("2026-11-30T10:00:00Z", 1);
      const expectedDigest = digestAfter([draft, sched]);
      return story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(
          post,
          draft,
          sched,
          PostUnscheduled.make({ revision: 2, freed: { slot: null, month: november } }),
        ),
        as(scheduler),
        Story.when(UnschedulePost.make({ postId, expectedRevision: 1, expectedDigest })),
        Story.rejected(PostChanged.make()),
        Story.then(post),
      );
    },
  );

  it.effect(
    "rejects with PostChanged when DropTarget mutated the post at the same revision",
    () => {
      const draft = created(hello, twoTargets);
      const sched = scheduled("2026-11-30T10:00:00Z", 1);
      const expectedDigest = digestAfter([draft, sched]);
      return story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(post, draft, sched),
        as(scheduler),
        Story.when(DropTarget.make({ postId, targetId: t1 })),
        Story.then(post, TargetDropped.make({ targetId: t1 })),
        Story.when(UnschedulePost.make({ postId, expectedRevision: 1, expectedDigest })),
        Story.rejected(PostChanged.make()),
        Story.then(post),
      );
    },
  );

  it.effect(
    "rejects with MissingPermission (not PostChanged) for a caller from another workspace",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(post, created(), scheduled("2026-11-30T10:00:00Z", 1)),
        Story.provide(CurrentActor, member(otherWs, scheduler, "other-user")),
        Story.when(
          UnschedulePost.make({
            postId,
            expectedRevision: 99,
            expectedDigest: "wrong-digest",
          }),
        ),
        Story.rejected(MissingPermission.make({ permission: "post:schedule" })),
      ),
  );
});
