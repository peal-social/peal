import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { digestOf } from "../src/Duplicates/Digest.ts";
import { FingerprintKept } from "../src/Duplicates/FingerprintKept.event.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import { DuplicateSocialAccount, PostExists } from "../src/Post/CreatePost.command.ts";
import { Post } from "../src/Post/Post.aggregate.ts";
import { DuplicatePost, SendPost } from "../src/Post/SendPost.command.ts";
import type { Destination } from "../src/Post/Target.ts";
import type { When } from "../src/Schedule/Schedule.ts";
import {
  as,
  at,
  created,
  granted,
  hello,
  mastodon,
  paris,
  post,
  postId,
  scheduled,
  scheduler,
  story,
  t1,
  ws,
  standing,
  known,
} from "./fixtures.ts";

const second = PostId.make("post-2");
const secondPost = Post.ref(second);
const fingerprints = Fingerprints.ref(mastodon);
const instant = (iso: string): When => ({ _tag: "Instant", at: at(iso), timeZone: paris });

const send = (
  over: Partial<{
    postId: PostId;
    when: When;
    allowDuplicate: boolean;
    targets: ReadonlyArray<Destination>;
  }> = {},
) =>
  SendPost.make({
    postId: over.postId ?? postId,
    workspaceId: ws,
    content: hello,
    targets: over.targets ?? [{ targetId: t1, socialAccountId: mastodon }],
    when: over.when ?? instant("2026-11-30T10:00:00Z"),
    queueId: null,
    allowDuplicate: over.allowDuplicate ?? false,
  });

const kept = (iso: string, id = postId) =>
  FingerprintKept.make({ postId: id, digest: digestOf(hello), at: at(iso) });

describe("writing and scheduling in one call", () => {
  it.effect("the post, its time and each social account's fingerprint commit together", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      as(scheduler),
      granted(),
      known(),
      Story.when(send()),
      Story.then(post, created(), scheduled("2026-11-30T10:00:00Z")),
      Story.then(fingerprints, kept("2026-11-30T10:00:00Z")),
      standing("Scheduled", 1),
    ),
  );

  it.effect("sent again under the same command id, it answers the first and makes nothing", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      as(scheduler),
      granted(),
      known(),
      Story.when(send(), { commandId: "idempotency-key-1" }),
      Story.then(post, created(), scheduled("2026-11-30T10:00:00Z")),
      Story.then(fingerprints, kept("2026-11-30T10:00:00Z")),
      Story.when(send(), { commandId: "idempotency-key-1" }),
      Story.then(post),
      Story.then(fingerprints),
      standing("Scheduled", 1),
    ),
  );

  it.effect("a post id already used is refused", () =>
    story(
      Story.given(post, created()),
      as(scheduler),
      granted(),
      known(),
      Story.when(send()),
      Story.rejected(PostExists.make({ postId })),
    ),
  );

  it.effect("a social account named twice is refused", () =>
    story(
      as(scheduler),
      granted(),
      known(),
      Story.when(
        send({
          targets: [
            { targetId: t1, socialAccountId: mastodon },
            { targetId: PostTargetId.make("target-9"), socialAccountId: mastodon },
          ],
        }),
      ),
      Story.rejected(DuplicateSocialAccount.make()),
    ),
  );
});

describe("the duplicate refusal", () => {
  const firstSent = [
    Story.clock("2026-11-30T09:00:00Z"),
    as(scheduler),
    granted(),
    known(),
    Story.when(send()),
    Story.then(post, created(), scheduled("2026-11-30T10:00:00Z")),
    Story.then(fingerprints, kept("2026-11-30T10:00:00Z")),
  ] as const;

  it.effect(
    "the same content to the same social account within 23 hours is refused, and nothing is recorded",
    () =>
      story(
        ...firstSent,
        Story.when(send({ postId: second, when: instant("2026-11-30T20:00:00Z") })),
        Story.rejected(DuplicatePost.make({ socialAccountId: mastodon, postId })),
        Story.then(secondPost),
        Story.then(fingerprints),
      ),
  );

  it.effect("allowed, it goes", () =>
    story(
      ...firstSent,
      Story.when(
        send({ postId: second, when: instant("2026-11-30T20:00:00Z"), allowDuplicate: true }),
      ),
      Story.then(secondPost, created(), scheduled("2026-11-30T20:00:00Z")),
      Story.then(fingerprints, kept("2026-11-30T20:00:00Z", second)),
    ),
  );

  it.effect(
    "23 hours apart, the shortest day, the same post is no duplicate: a daily post passes",
    () =>
      story(
        Story.clock("2026-11-10T08:00:00Z"),
        as(scheduler),
        granted(),
        known(),
        Story.when(send({ when: instant("2026-11-10T09:00:00Z") })),
        Story.then(post, created(), scheduled("2026-11-10T09:00:00Z")),
        Story.then(fingerprints, kept("2026-11-10T09:00:00Z")),
        Story.when(send({ postId: second, when: instant("2026-11-11T07:59:00Z") })),
        Story.rejected(DuplicatePost.make({ socialAccountId: mastodon, postId })),
        Story.when(send({ postId: second, when: instant("2026-11-11T08:00:00Z") })),
        Story.then(secondPost, created(), scheduled("2026-11-11T08:00:00Z")),
        Story.then(fingerprints, kept("2026-11-11T08:00:00Z", second)),
      ),
  );

  it.effect("another social account takes it", () =>
    story(
      ...firstSent,
      Story.when(
        send({
          postId: second,
          when: instant("2026-11-30T11:00:00Z"),
          targets: [
            {
              targetId: PostTargetId.make("target-9"),
              socialAccountId: SocialAccountId.make("social-account-other"),
            },
          ],
        }),
      ),
      Story.then(
        secondPost,
        created(undefined, [
          {
            targetId: PostTargetId.make("target-9"),
            socialAccountId: SocialAccountId.make("social-account-other"),
          },
        ]),
        scheduled("2026-11-30T11:00:00Z"),
      ),
      Story.then(
        Fingerprints.ref(SocialAccountId.make("social-account-other")),
        kept("2026-11-30T11:00:00Z", second),
      ),
    ),
  );
});
