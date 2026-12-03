import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { UserId } from "peal-domain-shared/User.id";
import { changeIdOf } from "../src/Change/Change.ts";
import { ChangeFailed, TargetRemoved } from "../src/Change/EndChangeCall.command.ts";
import { PostChanges } from "../src/Change/PostChanges.view.ts";
import { ChangeRequested } from "../src/Change/UnpublishTarget.command.ts";
import { FeedId } from "../src/Feeds/Feed.id.ts";
import { FeedFollowed, Follows, ReadAsked, Unfollowed } from "../src/Feeds/Follows.aggregate.ts";
import { FollowUpRuleId } from "../src/FollowUps/FollowUpRule.id.ts";
import { RuleCount, RuleUncounted } from "../src/FollowUps/RuleCount.aggregate.ts";
import { RuleCounted } from "../src/FollowUps/StartFollowUpRule.command.ts";
import { PostDeleted } from "../src/Post/DeletePost.command.ts";
import { PostAttempts } from "../src/Post/PostAttempts.view.ts";
import { TargetRetried } from "../src/Post/RetryTarget.command.ts";
import { RecyclingRuleId } from "../src/Recycling/RecyclingRule.id.ts";
import {
  RecyclingRuleCounted,
  RecyclingRuleUncounted,
  RecyclingRules,
} from "../src/Recycling/RecyclingRules.aggregate.ts";
import { LinkExpired } from "../src/Review/ExpireLink.command.ts";
import { Link } from "../src/Review/Link.aggregate.ts";
import { linkIdOf } from "../src/Review/Link.id.ts";
import { LinkMade } from "../src/Review/MakeLink.command.ts";
import { PostLinkList } from "../src/Review/PostLinkList.view.ts";
import { LinkRevoked, RevokeLink } from "../src/Review/RevokeLink.command.ts";
import { DefaultSignatureChosen, Saved, Shelved, Unshelved } from "../src/Saved/Saved.aggregate.ts";
import { isDefaultSignature, Shelf } from "../src/Saved/Shelf.view.ts";
import { CallEnded } from "../src/Send/EndCall.command.ts";
import { CallStarted } from "../src/Send/StartCall.command.ts";
import {
  as,
  at,
  created,
  post,
  postId,
  reviewer,
  scheduled,
  started,
  story,
  t1,
  ws,
} from "./fixtures.ts";

// Synthetic ids and text only.

const saved = Saved.ref(ws);
const feedId = FeedId.make("feed-1");
const recyclingId = RecyclingRuleId.make("recycling-1");
const followUpId = FollowUpRuleId.make("follow-up-1");

describe("the workspace's shelf", () => {
  it.effect("lists its feeds, and lets a removed one go", () =>
    story(
      Story.given(
        Follows.ref(ws),
        FeedFollowed.make({ feedId }),
        ReadAsked.make({ hour: "2026-11-30T08" }),
      ),
      Story.view(Shelf, saved, (v) => assert.deepStrictEqual(v.feed, [feedId])),
      Story.given(Follows.ref(ws), Unfollowed.make({ feedId })),
      Story.view(Shelf, saved, (v) => assert.deepStrictEqual(v.feed, [])),
    ),
  );

  it.effect("lists its recycling and follow-up rules until they end", () =>
    story(
      Story.given(RecyclingRules.ref(ws), RecyclingRuleCounted.make({ ruleId: recyclingId })),
      Story.given(RuleCount.ref(ws), RuleCounted.make({ ruleId: followUpId })),
      Story.view(Shelf, saved, (v) => {
        assert.deepStrictEqual(v.recyclingRule, [recyclingId]);
        assert.deepStrictEqual(v.followUpRule, [followUpId]);
      }),
      Story.given(RecyclingRules.ref(ws), RecyclingRuleUncounted.make({ ruleId: recyclingId })),
      Story.given(RuleCount.ref(ws), RuleUncounted.make({ ruleId: followUpId })),
      Story.view(Shelf, saved, (v) => {
        assert.deepStrictEqual(v.recyclingRule, []);
        assert.deepStrictEqual(v.followUpRule, []);
      }),
    ),
  );

  it.effect("says which signature is each scope's default, and forgets a removed one", () =>
    story(
      Story.given(
        saved,
        Shelved.make({ kind: "signature", itemId: "signature-1" }),
        Shelved.make({ kind: "signature", itemId: "signature-2" }),
        DefaultSignatureChosen.make({ scope: "workspace", signatureId: "signature-1" }),
        DefaultSignatureChosen.make({ scope: "platform:mastodon", signatureId: "signature-2" }),
      ),
      Story.view(Shelf, saved, (v) => {
        assert.isTrue(isDefaultSignature(v, "signature-1"));
        assert.isTrue(isDefaultSignature(v, "signature-2"));
      }),
      // Another default for the workspace's scope takes its place.
      Story.given(
        saved,
        DefaultSignatureChosen.make({ scope: "workspace", signatureId: "signature-2" }),
      ),
      Story.view(Shelf, saved, (v) => {
        assert.isFalse(isDefaultSignature(v, "signature-1"));
        assert.deepStrictEqual(v.defaultSignatures, [
          { scope: "platform:mastodon", signatureId: "signature-2" },
          { scope: "workspace", signatureId: "signature-2" },
        ]);
      }),
      Story.given(saved, Unshelved.make({ kind: "signature", itemId: "signature-2" })),
      Story.view(Shelf, saved, (v) => assert.deepStrictEqual(v.defaultSignatures, [])),
    ),
  );
});

describe("a post's review links", () => {
  const first = linkIdOf("token-synthetic-list-1");
  const second = linkIdOf("token-synthetic-list-2");
  const maker = UserId.make("user-of-ws-1");
  const expiresAt = DateTime.makeUnsafe("2026-12-14T09:00:00Z");
  const made = (access: "view" | "comment" | "approve") =>
    LinkMade.make({ workspaceId: ws, postId, access, madeBy: maker, expiresAt });

  it.effect("lists each link, oldest first, the ended ones with why", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, created()),
      Story.given(Link.ref(first), made("approve")),
      Story.given(Link.ref(second), made("view")),
      as(reviewer),
      Story.when(RevokeLink.make({ linkId: first })),
      Story.then(Link.ref(first), LinkRevoked.make()),
      Story.given(Link.ref(second), LinkExpired.make()),
      Story.view(PostLinkList, postId, {
        workspaceId: ws,
        links: [
          { linkId: first, access: "approve", madeBy: maker, expiresAt, closed: "revoked" },
          { linkId: second, access: "view", madeBy: maker, expiresAt, closed: "expired" },
        ],
      }),
    ),
  );
});

describe("a post's attempts and changes", () => {
  const call = (round: number, attempt: number) =>
    CallStarted.make({
      targetId: t1,
      round,
      part: 0,
      attempt,
      idempotencyKey: `target-1/${round}/0/${attempt}`,
    });
  const refused = (round: number, attempt: number) =>
    CallEnded.make({
      targetId: t1,
      round,
      part: 0,
      attempt,
      outcome: {
        _tag: "Refused",
        refusal: "BadRequest",
        code: "synthetic",
        retryAfterMillis: null,
      },
      after: { _tag: "Stop" },
    });

  it.effect("keeps every round's calls, each with how it ended", () =>
    story(
      Story.given(
        post,
        created(),
        scheduled("2026-11-30T10:00:00Z"),
        started(),
        call(1, 1),
        refused(1, 1),
      ),
      Story.given(post, TargetRetried.make({ targetId: t1, round: 2 }), call(2, 1)),
      Story.view(PostAttempts, post, (v) => {
        assert.strictEqual(v.workspaceId, ws);
        assert.deepStrictEqual(
          v.attempts.map((attempt) => [
            attempt.round,
            attempt.attempt,
            attempt.socialAccountId,
            attempt.outcome?._tag ?? null,
          ]),
          [
            [1, 1, "social-account-mastodon", "Refused"],
            [2, 1, "social-account-mastodon", null],
          ],
        );
      }),
      Story.given(post, PostDeleted.make()),
      Story.view(PostAttempts, post, { workspaceId: null, attempts: [] }),
    ),
  );

  it.effect("lists the changes asked of a live post, newest first, with where each stands", () => {
    const removal = changeIdOf(t1, 1);
    const retry = changeIdOf(t1, 2);
    const asked = (changeId: typeof removal) =>
      ChangeRequested.make({
        targetId: t1,
        changeId,
        kind: "unpublish",
        part: null,
        text: null,
        parts: [{ index: 0, platformPostId: "platform-post-1" }],
        requestedBy: UserId.make("user-of-ws-1"),
      });
    return story(
      Story.clock("2026-11-30T12:00:00Z"),
      Story.given(
        post,
        created(),
        asked(removal),
        ChangeFailed.make({ targetId: t1, changeId: removal, code: "http503" }),
      ),
      Story.given(
        post,
        asked(retry),
        TargetRemoved.make({ targetId: t1, changeId: retry, alreadyGone: true }),
      ),
      Story.view(PostChanges, post, (v) => {
        assert.deepStrictEqual(
          v.changes.map((change) => [
            change.changeId,
            change.status,
            change.code,
            change.alreadyGone,
          ]),
          [
            [retry, "done", null, true],
            [removal, "failed", "http503", false],
          ],
        );
        assert.isTrue(
          v.changes.every((change) =>
            DateTime.Equivalence(change.requestedAt, at("2026-11-30T12:00:00Z")),
          ),
        );
      }),
    );
  });
});
