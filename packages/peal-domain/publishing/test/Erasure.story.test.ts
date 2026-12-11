import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { ApprovalsChosen } from "../src/Approval/ChooseApprovals.command.ts";
import { RequestId } from "../src/Approval/Request.id.ts";
import { Settings } from "../src/Approval/Settings.aggregate.ts";
import { Defaults } from "../src/Defaults/Defaults.aggregate.ts";
import { DefaultsSet } from "../src/Defaults/SetDefaults.command.ts";
import { FingerprintKept } from "../src/Duplicates/FingerprintKept.event.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import {
  EraseWorkspace,
  WorkspaceErased,
  WorkspaceErasing,
} from "../src/Erasure/EraseWorkspace.command.ts";
import { Erasure } from "../src/Erasure/Erasure.aggregate.ts";
import { ErasureStatus } from "../src/Erasure/ErasureStatus.view.ts";
import { WorkspaceErasure } from "../src/Erasure/WorkspaceErasure.saga.ts";
import { FeedStarted } from "../src/Feeds/CreateFeed.command.ts";
import { Feed } from "../src/Feeds/Feed.aggregate.ts";
import { FeedId } from "../src/Feeds/Feed.id.ts";
import { FeedFollowed, Follows } from "../src/Feeds/Follows.aggregate.ts";
import { Item, ItemClaimed, ItemRecorded, RecordItem } from "../src/Feeds/Item.aggregate.ts";
import { itemKeyOf } from "../src/Feeds/Item.id.ts";
import { ReadFeed } from "../src/Feeds/ReadFeed.command.ts";
import { FollowUpArmed } from "../src/FollowUps/ArmFollowUp.command.ts";
import { FollowUpDue } from "../src/FollowUps/CheckFollowUp.command.ts";
import { Followed } from "../src/FollowUps/Followed.aggregate.ts";
import { FollowUp } from "../src/FollowUps/FollowUp.aggregate.ts";
import { socialAccountDayIdOf } from "../src/FollowUps/FollowUp.id.ts";
import { followUpIdOf } from "../src/FollowUps/FollowUp.id.ts";
import { FollowUpRule } from "../src/FollowUps/FollowUpRule.aggregate.ts";
import { FollowUpRuleId, scopeKeyOf } from "../src/FollowUps/FollowUpRule.id.ts";
import { RuleCount } from "../src/FollowUps/RuleCount.aggregate.ts";
import { SocialAccountDay } from "../src/FollowUps/SocialAccountDay.aggregate.ts";
import { FollowUpCounted } from "../src/FollowUps/StartFollowUpCall.command.ts";
import {
  FollowUpRuleStarted,
  RuleCounted,
  ScopeTaken,
} from "../src/FollowUps/StartFollowUpRule.command.ts";
import { CreatePost } from "../src/Post/CreatePost.command.ts";
import { List } from "../src/Post/List.query.ts";
import { QueueCreated } from "../src/Queue/CreateQueue.command.ts";
import { Queue } from "../src/Queue/Queue.aggregate.ts";
import { QueueId } from "../src/Queue/Slot.id.ts";
import { RecyclingRule } from "../src/Recycling/RecyclingRule.aggregate.ts";
import { RecyclingRuleId } from "../src/Recycling/RecyclingRule.id.ts";
import { RecyclingRules, RecyclingRuleCounted } from "../src/Recycling/RecyclingRules.aggregate.ts";
import { Repeated, SourceTaken } from "../src/Recycling/Repeated.aggregate.ts";
import { RecyclingStarted } from "../src/Recycling/StartRecycling.command.ts";
import { AddComment, ThreadStarted } from "../src/Review/AddComment.command.ts";
import { DecidedThroughLink, Link } from "../src/Review/Link.aggregate.ts";
import { LinkId } from "../src/Review/Link.id.ts";
import { LinkCounted, LinkMade } from "../src/Review/MakeLink.command.ts";
import { PostLinks } from "../src/Review/PostLinks.aggregate.ts";
import { Thread } from "../src/Review/Thread.aggregate.ts";
import { ThreadId } from "../src/Review/Thread.id.ts";
import { Name, NameTaken } from "../src/Saved/Name.aggregate.ts";
import { nameKeyOf } from "../src/Saved/Name.id.ts";
import { Saved, Shelved } from "../src/Saved/Saved.aggregate.ts";
import { TagCreated } from "../src/Tag/CreateTag.command.ts";
import { PostTags } from "../src/Tag/PostTags.aggregate.ts";
import { Tag } from "../src/Tag/Tag.aggregate.ts";
import { TagId } from "../src/Tag/Tag.id.ts";
import { PostTagged } from "../src/Tag/TagPost.command.ts";
import {
  as,
  at,
  author,
  created,
  hello,
  known,
  mastodon,
  oneTarget,
  otherWs,
  paris,
  post,
  postId,
  story,
  t1,
  ws,
} from "./fixtures.ts";

// A deleted workspace's posts, erased: each post and its review threads
// removed, with what they said. Synthetic ids and text only.

const erasure = Erasure.ref(ws);
const threadId = ThreadId.make("thread-1");
const linkId = LinkId.make("1".repeat(64));
const theirPost = PostId.make("post-of-another-workspace");

describe("a deleted workspace's posts", () => {
  it.effect(
    "are removed with their review threads, then the erasure is recorded done; asked again, nothing more",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        as(["post:create", "post:read"], author),
        known(),
        Story.when(
          CreatePost.make({ postId, workspaceId: ws, content: hello, targets: oneTarget }),
        ),
        Story.then(post, created()),
        Story.when(AddComment.make({ threadId, postId, anchor: null, text: "A synthetic remark" })),
        Story.then(
          Thread.ref(threadId),
          ThreadStarted.make({
            workspaceId: ws,
            postId,
            anchor: null,
            author: { _tag: "Member", userId: author },
            text: "A synthetic remark",
          }),
        ),
        Story.given(
          PostTags.ref(postId),
          PostTagged.make({ workspaceId: ws, tagIds: [TagId.make("tag-1")] }),
        ),
        Story.given(
          Link.ref(linkId),
          LinkMade.make({
            workspaceId: ws,
            postId,
            access: "approve",
            madeBy: author,
            expiresAt: at("2026-12-14T09:00:00Z"),
          }),
          DecidedThroughLink.make({
            requestId: RequestId.make("request-1"),
            decision: "approved",
            name: "A synthetic reviewer",
          }),
        ),
        Story.given(
          PostLinks.ref(postId),
          LinkCounted.make({ linkId, expiresAt: at("2026-12-14T09:00:00Z") }),
        ),
        Story.given(
          Fingerprints.ref(mastodon),
          FingerprintKept.make({
            postId,
            digest: "digest-of-ours",
            at: at("2026-12-01T09:00:00Z"),
          }),
          FingerprintKept.make({
            postId: theirPost,
            digest: "digest-of-theirs",
            at: at("2026-12-01T10:00:00Z"),
          }),
        ),
        Story.given(Settings.ref(ws), ApprovalsChosen.make({ approvals: "always" })),
        // The list keeps the post's first line until the erasure.
        Story.query(List, {}, (page) =>
          assert.deepStrictEqual(
            page.entries.map((row) => row.firstLine),
            ["Hello from a synthetic workspace"],
          ),
        ),
        Story.when(EraseWorkspace.make({ workspaceId: ws })),
        Story.then(erasure, WorkspaceErasing.make()),
        Story.then(erasure, WorkspaceErased.make()),
        Story.saga(WorkspaceErasure, ws, { _tag: "Completed", result: undefined }),
        Story.state(post, { _tag: "Absent" }),
        // Its row is gone from the index, its first line with it.
        Story.query(List, {}, []),
        Story.state(Thread.ref(threadId), { _tag: "Absent" }),
        Story.state(PostTags.ref(postId), { workspaceId: null, tagIds: [] }),
        Story.state(Link.ref(linkId), { _tag: "Absent" }),
        Story.state(PostLinks.ref(postId), { links: [] }),
        // The social account's other workspace's post keeps its fingerprint.
        Story.state(Fingerprints.ref(mastodon), {
          entries: [
            { postId: theirPost, digest: "digest-of-theirs", at: at("2026-12-01T10:00:00Z") },
          ],
        }),
        Story.state(Settings.ref(ws), { approvals: "never" }),
        Story.view(ErasureStatus, erasure, { status: "erased" }),
        Story.when(EraseWorkspace.make({ workspaceId: ws })),
        Story.then(erasure),
        Story.replied({ erased: true }),
      ),
  );
});

describe("a deleted workspace's automations and saved things", () => {
  const feedId = FeedId.make("feed-1");
  const itemKey = itemKeyOf(feedId, "digest-1");
  const followUpRuleId = FollowUpRuleId.make("follow-up-rule-1");
  const scopeKey = scopeKeyOf(ws, { _tag: "Post", postId });
  const followUpId = followUpIdOf(t1, "comment");
  const recyclingRuleId = RecyclingRuleId.make("recycling-rule-1");
  const queueId = QueueId.make("queue-1");
  const tagId = TagId.make("tag-1");
  const tagName = nameKeyOf(ws, "tag", "Launch");
  const theirs = SocialAccountId.make("social-account-of-another");
  const socialAccountDay = socialAccountDayIdOf(mastodon, "2026-11-30");
  const theirFollowUp = followUpIdOf(PostTargetId.make("target-of-another-workspace"), "comment");

  it.effect(
    "are removed with what they said, the feed's next read with it; another workspace's defaults stay",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(
          Feed.ref(feedId),
          FeedStarted.make({
            workspaceId: ws,
            address: "https://blog.example.org/feed.xml",
            mode: { _tag: "Draft" },
            socialAccounts: [{ socialAccountId: mastodon }],
            template: "{title}",
            starter: { userId: author },
          }),
        ),
        Story.given(
          Item.ref(itemKey),
          ItemClaimed.make(),
          ItemRecorded.make({ outcome: "skipped", reason: "empty", postId: null }),
        ),
        Story.given(Follows.ref(ws), FeedFollowed.make({ feedId })),
        Story.given(
          FollowUpRule.ref(followUpRuleId),
          FollowUpRuleStarted.make({
            workspaceId: ws,
            scope: { _tag: "Post", postId },
            comment: "Thanks for reading",
            repost: false,
            trigger: { _tag: "Delay", minutes: 60 },
            starter: { userId: author },
            approval: { _tag: "NotNeeded" },
          }),
        ),
        Story.given(Followed.ref(scopeKey), ScopeTaken.make({ ruleId: followUpRuleId })),
        Story.given(RuleCount.ref(ws), RuleCounted.make({ ruleId: followUpRuleId })),
        Story.given(
          FollowUp.ref(followUpId),
          FollowUpArmed.make({
            workspaceId: ws,
            ruleId: followUpRuleId,
            postId,
            targetId: t1,
            socialAccountId: mastodon,
            platformPostId: "status-1",
            kind: "comment",
            liveAt: at("2026-11-30T08:00:00Z"),
            until: at("2026-12-07T08:00:00Z"),
            dueAt: at("2026-11-30T09:00:00Z"),
          }),
          FollowUpDue.make({ attempt: 1, day: "2026-11-30" }),
        ),
        Story.given(
          SocialAccountDay.ref(socialAccountDay),
          FollowUpCounted.make({ followUpId }),
          FollowUpCounted.make({ followUpId: theirFollowUp }),
        ),
        Story.given(
          RecyclingRule.ref(recyclingRuleId),
          RecyclingStarted.make({
            workspaceId: ws,
            sourcePostId: postId,
            anchorAt: at("2026-11-30T09:00:00Z"),
            timeZone: paris,
            interval: { count: 1, unit: "weeks" },
            ending: { count: null, until: null },
            variants: [],
            queueId: null,
            starter: { userId: author },
            nextDueAt: at("2026-12-07T09:00:00Z"),
          }),
        ),
        Story.given(Repeated.ref(postId), SourceTaken.make({ ruleId: recyclingRuleId })),
        Story.given(RecyclingRules.ref(ws), RecyclingRuleCounted.make({ ruleId: recyclingRuleId })),
        Story.given(
          Queue.ref(queueId),
          QueueCreated.make({
            workspaceId: ws,
            name: "Mornings",
            week: [],
            timeZone: paris,
            socialAccountIds: [mastodon],
          }),
        ),
        Story.given(
          Tag.ref(tagId),
          TagCreated.make({ workspaceId: ws, name: "Launch", colour: "blue" }),
        ),
        Story.given(Name.ref(tagName), NameTaken.make({ itemId: tagId })),
        Story.given(Saved.ref(ws), Shelved.make({ kind: "tag", itemId: tagId })),
        Story.given(
          Defaults.ref(mastodon),
          DefaultsSet.make({ workspaceId: ws, options: { platform: "mastodon" } }),
        ),
        Story.given(
          Defaults.ref(theirs),
          DefaultsSet.make({ workspaceId: otherWs, options: { platform: "mastodon" } }),
        ),
        Story.when(EraseWorkspace.make({ workspaceId: ws })),
        Story.then(erasure, WorkspaceErasing.make()),
        Story.then(erasure, WorkspaceErased.make()),
        Story.saga(WorkspaceErasure, ws, { _tag: "Completed", result: undefined }),
        Story.state(Feed.ref(feedId), { _tag: "Absent" }),
        Story.state(Item.ref(itemKey), { _tag: "Unseen" }),
        Story.state(Follows.ref(ws), { feeds: [], hour: "", reads: 0 }),
        Story.state(FollowUpRule.ref(followUpRuleId), { _tag: "Absent" }),
        Story.state(Followed.ref(scopeKey), { _tag: "Free" }),
        Story.state(RuleCount.ref(ws), { rules: [] }),
        Story.state(FollowUp.ref(followUpId), { _tag: "Absent" }),
        // The social account's day keeps another workspace's follow-up.
        Story.state(SocialAccountDay.ref(socialAccountDay), { counted: [theirFollowUp] }),
        Story.state(RecyclingRule.ref(recyclingRuleId), { _tag: "Absent" }),
        Story.state(Repeated.ref(postId), { _tag: "Free" }),
        Story.state(RecyclingRules.ref(ws), { ruleIds: [] }),
        Story.state(Queue.ref(queueId), { _tag: "Absent" }),
        Story.state(Tag.ref(tagId), { _tag: "Absent" }),
        Story.state(Name.ref(tagName), { _tag: "Free" }),
        Story.state(Saved.ref(ws), {
          queue: [],
          tag: [],
          signature: [],
          set: [],
          defaultQueue: null,
          defaultSignatures: [],
        }),
        Story.state(Defaults.ref(mastodon), { _tag: "None" }),
        Story.state(Defaults.ref(theirs), {
          _tag: "Kept",
          workspaceId: otherWs,
          options: { platform: "mastodon" },
        }),
        // The feed is gone, its next read with it: a read that fires anyway finds no feed, and reads nothing.
        Story.advance("2 hours"),
        Story.when(ReadFeed.make({ feedId })),
        Story.then(Feed.ref(feedId)),
      ),
  );

  it.effect(
    "wait for a run making a feed's item when the feed went, so the post it makes is listed and erased",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(
          Feed.ref(feedId),
          FeedStarted.make({
            workspaceId: ws,
            address: "https://blog.example.org/feed.xml",
            mode: { _tag: "Draft" },
            socialAccounts: [{ socialAccountId: mastodon }],
            template: "{title}",
            starter: { userId: author },
          }),
        ),
        Story.given(Item.ref(itemKey), ItemClaimed.make()),
        Story.when(EraseWorkspace.make({ workspaceId: ws })),
        Story.then(erasure, WorkspaceErasing.make()),
        Story.saga(WorkspaceErasure, ws, { _tag: "Running" }),
        Story.state(Feed.ref(feedId), { _tag: "Absent" }),
        Story.state(Item.ref(itemKey), { _tag: "Claimed", at: at("2026-11-30T09:00:00Z") }),
        // The run makes its post, then records the item; the next look finds nothing in flight.
        Story.when(RecordItem.make({ itemKey, outcome: "skipped", reason: "empty", postId: null })),
        Story.then(
          Item.ref(itemKey),
          ItemRecorded.make({ outcome: "skipped", reason: "empty", postId: null }),
        ),
        Story.advance("5 minutes"),
        Story.then(erasure, WorkspaceErased.make()),
        Story.saga(WorkspaceErasure, ws, { _tag: "Completed", result: undefined }),
        Story.state(Item.ref(itemKey), { _tag: "Unseen" }),
      ),
  );

  it.effect("do not wait on a claim older than a claim stands: no run makes its post", () =>
    story(
      Story.clock("2026-10-31T09:00:00Z"),
      Story.given(Item.ref(itemKey), ItemClaimed.make()),
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(
        Feed.ref(feedId),
        FeedStarted.make({
          workspaceId: ws,
          address: "https://blog.example.org/feed.xml",
          mode: { _tag: "Draft" },
          socialAccounts: [{ socialAccountId: mastodon }],
          template: "{title}",
          starter: { userId: author },
        }),
      ),
      Story.when(EraseWorkspace.make({ workspaceId: ws })),
      Story.then(erasure, WorkspaceErasing.make()),
      Story.then(erasure, WorkspaceErased.make()),
      Story.saga(WorkspaceErasure, ws, { _tag: "Completed", result: undefined }),
      Story.state(Item.ref(itemKey), { _tag: "Unseen" }),
    ),
  );
});
