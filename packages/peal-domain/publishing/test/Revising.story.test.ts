import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { ApprovalsChosen } from "../src/Approval/ChooseApprovals.command.ts";
import { requestIdOf } from "../src/Approval/Request.id.ts";
import { Settings } from "../src/Approval/Settings.aggregate.ts";
import { subjectOf } from "../src/Approval/Subject.ts";
import { digestOf } from "../src/Duplicates/Digest.ts";
import { FingerprintDropped } from "../src/Duplicates/DropFingerprint.command.ts";
import { FingerprintKept } from "../src/Duplicates/FingerprintKept.event.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import type { Content } from "../src/Post/Content.ts";
import { CopyPost } from "../src/Post/CopyPost.command.ts";
import { PostCreated, PostExists } from "../src/Post/CreatePost.command.ts";
import { TargetDropped } from "../src/Post/DropTarget.command.ts";
import { PostEdited } from "../src/Post/EditPost.command.ts";
import { Files } from "../src/Post/Files.external.ts";
import { InvalidTransition } from "../src/Post/InvalidTransition.rejection.ts";
import { Post } from "../src/Post/Post.aggregate.ts";
import { PostNotFound } from "../src/Post/PostNotFound.rejection.ts";
import { RevisePost } from "../src/Post/RevisePost.command.ts";
import { ApprovalRequested, EmptyPart, PostScheduled } from "../src/Post/SchedulePost.command.ts";
import { DuplicatePost } from "../src/Post/SendPost.command.ts";
import type { Destination } from "../src/Post/Target.ts";
import { ContentRejected } from "../src/Rules/ContentRejected.rejection.ts";
import type { When } from "../src/Schedule/Schedule.ts";
import {
  as,
  at,
  author,
  bluesky,
  contributor,
  created,
  file,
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
  scheduleAt,
  scheduled,
  scheduler,
  standing,
  started,
  story,
  t1,
  t2,
  text,
  twoTargets,
  ws,
} from "./fixtures.ts";

// Synthetic ids and text only.

const ten = "2026-11-30T10:00:00Z";
const eleven = "2026-11-30T11:00:00Z";
const instant = (iso: string): When => ({ _tag: "Instant", at: at(iso), timeZone: paris });
const revised = text("Hello again, revised");
const revise = (
  over: Partial<{
    content: Content;
    targets: ReadonlyArray<Destination>;
    when: When;
    allowDuplicate: boolean;
  }> = {},
) =>
  RevisePost.make({
    postId,
    workspaceId: ws,
    content: over.content ?? revised,
    targets: over.targets ?? oneTarget,
    when: over.when ?? instant(eleven),
    queueId: null,
    ...(over.allowDuplicate === undefined ? {} : { allowDuplicate: over.allowDuplicate }),
  });
const rescheduled = (iso: string, revision: number, freedMonth: typeof november | null = null) =>
  PostScheduled.make({
    scheduledBy: author,
    schedule: scheduleAt(iso),
    revision,
    slot: null,
    month: november,
    freed: { slot: null, month: freedMonth },
  });

describe("changing a post with a time, in one step", () => {
  it.effect(
    "a scheduled post takes its new words and time and stays scheduled, under a new revision",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(post, created(), scheduled(ten)),
        as(scheduler),
        granted(),
        known(),
        Story.when(revise()),
        Story.then(
          post,
          PostEdited.make({ content: revised, targets: oneTarget }),
          rescheduled(eleven, 2),
        ),
        standing("Scheduled", 2),
        Story.then(
          Fingerprints.ref(mastodon),
          FingerprintKept.make({ postId, digest: digestOf(revised), at: at(eleven) }),
        ),
        // The deadline armed for the first revision does nothing at its time.
        Story.advance("1 hour"),
        Story.then(post),
      ),
  );

  it.effect("where posts wait for an approval, a new subject asks for one again", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(Settings.ref(ws), ApprovalsChosen.make({ approvals: "always" })),
      Story.given(post, created(), scheduled(ten)),
      as(scheduler),
      granted(),
      known(),
      Story.when(revise({ when: instant(ten) })),
      Story.then(
        post,
        PostEdited.make({ content: revised, targets: oneTarget }),
        ApprovalRequested.make({
          requestId: requestIdOf(postId, 1),
          subjectHash: subjectOf(revised, oneTarget),
          requestedBy: author,
          asker: "person",
          schedule: scheduleAt(ten),
          revision: 2,
          slot: null,
          month: november,
          freed: { slot: null, month: null },
        }),
      ),
      standing("PendingApproval", 2),
      Story.then(
        Fingerprints.ref(mastodon),
        FingerprintKept.make({ postId, digest: digestOf(revised), at: at(ten) }),
      ),
    ),
  );

  it.effect("the files and social accounts it no longer has are let go", () => {
    const photo = MediaAssetId.make("asset-photo");
    const clip = MediaAssetId.make("asset-clip");
    const before: Content = { parts: [{ text: "With a photo", media: [photo], delaySeconds: 0 }] };
    const after: Content = { parts: [{ text: "With a clip", media: [clip], delaySeconds: 0 }] };
    const onBluesky: ReadonlyArray<Destination> = [{ targetId: t2, socialAccountId: bluesky }];
    return story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, created(before, oneTarget), scheduled(ten)),
      Story.given(
        Fingerprints.ref(mastodon),
        FingerprintKept.make({ postId, digest: digestOf(before), at: at(ten) }),
      ),
      as(scheduler),
      granted(),
      known({ files: [file("asset-clip")] }),
      Story.when(revise({ content: after, targets: onBluesky, when: instant(ten) })),
      Story.then(
        post,
        PostEdited.make({
          content: after,
          targets: onBluesky,
          released: [photo],
          leftSocialAccounts: [mastodon],
        }),
        rescheduled(ten, 2),
      ),
      standing("Scheduled", 2),
      Story.call(Files.release, { assetId: photo, postId }),
      Story.succeed(Files.release, undefined),
      Story.then(Fingerprints.ref(mastodon), FingerprintDropped.make({ postId })),
      Story.then(
        Fingerprints.ref(bluesky),
        FingerprintKept.make({ postId, digest: digestOf(after), at: at(ten) }),
      ),
      Story.call(Files.hold, { assetId: clip, postId }),
      Story.succeed(Files.hold, undefined),
    );
  });

  it.effect("a draft is changed and given its time at once", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, created()),
      as(scheduler),
      granted(),
      known(),
      Story.when(revise({ when: instant(ten) })),
      Story.then(
        post,
        PostEdited.make({ content: revised, targets: oneTarget }),
        rescheduled(ten, 1),
      ),
      standing("Scheduled", 1),
      Story.then(
        Fingerprints.ref(mastodon),
        FingerprintKept.make({ postId, digest: digestOf(revised), at: at(ten) }),
      ),
    ),
  );

  it.effect("a post already going out is never changed: a call may be in flight", () =>
    story(
      Story.clock("2026-11-30T10:00:30Z"),
      Story.given(post, created(), scheduled(ten), started()),
      as(scheduler),
      granted(),
      known(),
      Story.when(revise()),
      Story.rejected(InvalidTransition.make({ status: "Publishing", action: "revise" })),
      Story.then(post),
    ),
  );

  it.effect(
    "what the platforms refuse is refused whole, and the post keeps its time and words",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(post, created(), scheduled(ten)),
        as(scheduler),
        granted(),
        known(),
        Story.when(revise({ content: text("x".repeat(501)) })),
        Story.rejected(
          ContentRejected.make({
            violations: [
              {
                _tag: "textTooLong",
                socialAccountId: mastodon,
                platform: "mastodon",
                length: 501,
                maximum: 500,
                unit: "codePoints",
              },
            ],
          }),
        ),
        Story.then(post),
      ),
  );

  it.effect("a part with nothing in it is refused", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, created(), scheduled(ten)),
      as(scheduler),
      granted(),
      known(),
      Story.when(revise({ content: text("  ") })),
      Story.rejected(EmptyPart.make({ part: 1 })),
    ),
  );

  it.effect(
    "one who may not change posts is refused, and another workspace's post is not found",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(post, created(), scheduled(ten)),
        as(["post:read", "post:schedule"]),
        granted(),
        known(),
        Story.when(revise()),
        Story.rejected(MissingPermission.make({ permission: "post:update" })),
        as(scheduler),
        Story.when(RevisePost.make({ ...revise(), workspaceId: otherWs })),
        Story.rejected(PostNotFound.make({ postId })),
      ),
  );
});

describe("copying a post", () => {
  const copyId = PostId.make("post-copy");
  const copy = Post.ref(copyId);
  const copied = (socialAccountId: typeof mastodon) =>
    PostTargetId.make(`${copyId}/${socialAccountId}`);

  it.effect(
    "the copy is a draft of what the post says, on its social accounts but those dropped",
    () =>
      story(
        Story.given(
          post,
          created(hello, twoTargets),
          scheduled(ten),
          TargetDropped.make({ targetId: t1 }),
        ),
        as(scheduler),
        Story.when(CopyPost.make({ postId: copyId, fromPostId: postId, workspaceId: ws })),
        Story.then(
          copy,
          PostCreated.make({
            workspaceId: ws,
            authorId: author,
            content: hello,
            targets: [{ targetId: copied(bluesky), socialAccountId: bluesky }],
          }),
        ),
        standing("Draft", 0),
        Story.then(post),
      ),
  );

  it.effect("a post of another workspace is not found, and a taken id is refused", () =>
    story(
      Story.given(post, created()),
      Story.given(copy, created()),
      as(scheduler),
      Story.when(
        CopyPost.make({
          postId: PostId.make("post-copy-2"),
          fromPostId: postId,
          workspaceId: otherWs,
        }),
      ),
      Story.rejected(PostNotFound.make({ postId })),
      Story.when(CopyPost.make({ postId: copyId, fromPostId: postId, workspaceId: ws })),
      Story.rejected(PostExists.make({ postId: copyId })),
    ),
  );

  it.effect("one who may not write posts is refused", () =>
    story(
      Story.given(post, created()),
      as(["post:read"]),
      Story.when(CopyPost.make({ postId: copyId, fromPostId: postId, workspaceId: ws })),
      Story.rejected(MissingPermission.make({ permission: "post:create" })),
      as(contributor),
      Story.when(CopyPost.make({ postId: copyId, fromPostId: postId, workspaceId: ws })),
      Story.then(
        copy,
        PostCreated.make({
          workspaceId: ws,
          authorId: author,
          content: hello,
          targets: [{ targetId: copied(mastodon), socialAccountId: mastodon }],
        }),
      ),
    ),
  );
});

describe("the duplicate refusal, as SendPost has it", () => {
  const other = PostId.make("post-other");
  // Another post of the workspace sends the revised words to the same social account at noon.
  const sentElsewhere = Story.given(
    Fingerprints.ref(mastodon),
    FingerprintKept.make({
      postId: other,
      digest: digestOf(revised),
      at: at("2026-11-30T12:00:00Z"),
    }),
  );

  it.effect(
    "the same content to the same social account within 23 hours of its new time is refused, and nothing is recorded",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(post, created(), scheduled(ten)),
        sentElsewhere,
        as(scheduler),
        granted(),
        known(),
        Story.when(revise()),
        Story.rejected(DuplicatePost.make({ socialAccountId: mastodon, postId: other })),
        Story.then(post),
        Story.then(Fingerprints.ref(mastodon)),
      ),
  );

  it.effect("allowed, it goes, and its fingerprint is kept beside the other", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, created(), scheduled(ten)),
      sentElsewhere,
      as(scheduler),
      granted(),
      known(),
      Story.when(revise({ allowDuplicate: true })),
      Story.then(
        post,
        PostEdited.make({ content: revised, targets: oneTarget }),
        rescheduled(eleven, 2),
      ),
      Story.then(
        Fingerprints.ref(mastodon),
        FingerprintKept.make({ postId, digest: digestOf(revised), at: at(eleven) }),
      ),
    ),
  );

  it.effect("its own earlier fingerprint is no duplicate of it", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, created(revised), scheduled(ten)),
      Story.given(
        Fingerprints.ref(mastodon),
        FingerprintKept.make({ postId, digest: digestOf(revised), at: at(ten) }),
      ),
      as(scheduler),
      granted(),
      known(),
      Story.when(revise()),
      Story.then(
        post,
        PostEdited.make({ content: revised, targets: oneTarget }),
        rescheduled(eleven, 2),
      ),
      Story.then(
        Fingerprints.ref(mastodon),
        FingerprintKept.make({ postId, digest: digestOf(revised), at: at(eleven) }),
      ),
    ),
  );
});
