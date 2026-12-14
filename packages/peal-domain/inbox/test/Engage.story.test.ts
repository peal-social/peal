import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Automations } from "../src/Automation/Automations.query.ts";
import { AutomationPaused } from "../src/Automation/PauseAutomation.command.ts";
import { AutomationStarted } from "../src/Automation/StartAutomation.command.ts";
import { ArchiveComment, CommentArchived } from "../src/Comment/ArchiveComment.command.ts";
import { Comment } from "../src/Comment/Comment.aggregate.ts";
import { CommentNotFound } from "../src/Comment/CommentNotFound.rejection.ts";
import { CommentModerated, ModerationFailed } from "../src/Comment/EndModeration.command.ts";
import {
  ModerateComment,
  ModerationPending,
  ModerationRequested,
  ModerationUnavailable,
} from "../src/Comment/ModerateComment.command.ts";
import { replyIdOf } from "../src/Comment/Reply.id.ts";
import { CommentGone } from "../src/Comment/ReplyToComment.command.ts";
import { ConversationId } from "../src/Conversation/Conversation.id.ts";
import { Conversations } from "../src/Conversation/Conversations.query.ts";
import { Gate, ReplyRefused } from "../src/Gate.external.ts";
import { ArchiveReview, ReviewArchived } from "../src/Review/ArchiveReview.command.ts";
import { ReplyWithdrawn, WithdrawalFailed } from "../src/Review/EndWithdrawal.command.ts";
import { OpenReview, ReviewOpened } from "../src/Review/OpenReview.command.ts";
import {
  ReplyToReview,
  ReviewNotFound,
  ReviewReplyPending,
  ReviewReplyWritten,
} from "../src/Review/ReplyToReview.command.ts";
import { Review } from "../src/Review/Review.aggregate.ts";
import { ReviewId } from "../src/Review/Review.id.ts";
import { type ReviewFactsValue, ReviewFacts } from "../src/Review/ReviewFacts.context.ts";
import { Reviews } from "../src/Review/Reviews.query.ts";
import { ReviewWithdrawalPending } from "../src/Review/ReviewWithdrawalPending.rejection.ts";
import {
  WithdrawalRequested,
  WithdrawReviewReply,
} from "../src/Review/WithdrawReviewReply.command.ts";
import { Abilities } from "../src/SocialAccount/Abilities.query.ts";
import { type AccountFactsValue, AccountFacts } from "../src/SocialAccount/AccountFacts.context.ts";
import { SocialAccountNotFound } from "../src/SocialAccount/SocialAccountNotFound.rejection.ts";
import { Threads } from "../src/Thread/Threads.query.ts";
import { AutomationListed } from "../src/Workspace/AutomationListed.event.ts";
import {
  a1,
  a2,
  answerer,
  as,
  at,
  automation,
  bluesky,
  c1,
  c2,
  comment,
  fact,
  facts,
  followed,
  known,
  makeStory,
  mastodon,
  otherWs,
  reader,
  threadId,
  userId,
  workspace,
  ws,
} from "./fixtures.ts";

// Synthetic ids and text only.

const inPerson = { _tag: "Session" as const, secondFactor: false };

describe("the threads' filters", () => {
  it.effect("by social account, by thread, and those with a comment waiting", () =>
    makeStory([fact(c1, "First"), fact(c2, "Second")]).story(
      Story.clock("2026-11-30T12:30:00Z"),
      ...followed(),
      as(reader),
      Story.query(Threads, { socialAccountId: mastodon }, [{ threadId }]),
      Story.query(Threads, { socialAccountId: bluesky }, []),
      Story.query(Threads, { threadId }, [{ threadId, unanswered: 2 }]),
      Story.query(Threads, { waiting: true }, [{ threadId }]),
      as(answerer),
      facts(),
      Story.when(ArchiveComment.make({ commentId: c1 })),
      Story.then(
        comment,
        CommentArchived.make({ workspaceId: ws, socialAccountId: mastodon, threadId }),
      ),
      Story.when(ArchiveComment.make({ commentId: c2 })),
      Story.then(
        Comment.ref(c2),
        CommentArchived.make({ workspaceId: ws, socialAccountId: mastodon, threadId }),
      ),
      as(reader),
      Story.query(Threads, { waiting: true }, []),
      Story.query(Threads, { waiting: false }, [{ threadId, unanswered: 0 }]),
    ),
  );

  it.effect("another workspace's thread reads as none", () =>
    makeStory([fact(c1, "First")]).story(
      ...followed(),
      as(reader, undefined, otherWs),
      Story.query(Threads, { threadId }, []),
    ),
  );
});

describe("one conversation by its id", () => {
  it.effect("reads the one named, and none of another workspace", () => {
    const made = makeStory();
    const conversationId = ConversationId.make("conversation-1");
    made.memory.conversations.conversations.set(conversationId, {
      conversationId,
      workspaceId: ws,
      socialAccountId: mastodon,
      platform: "mastodon",
      platformConversationId: "c-1",
      participants: [{ platformId: "person-1", handle: "@person", displayName: null }],
      request: false,
      revision: null,
      lastMessageAt: at("2026-11-30T12:00:00Z"),
      lastFromOthersAt: at("2026-11-30T12:00:00Z"),
      unlistedAt: null,
    });
    return made.story(
      as(["messages:read"]),
      Story.query(Conversations, { conversationId }, [{ conversationId, unread: true }]),
      Story.query(Conversations, { conversationId: ConversationId.make("conversation-2") }, []),
      as(["messages:read"], undefined, otherWs),
      Story.query(Conversations, { conversationId }, []),
    );
  });
});

describe("the automations' list", () => {
  const started = (keywords: ReadonlyArray<string>) =>
    AutomationStarted.make({
      workspaceId: ws,
      scope: { _tag: "SocialAccount", socialAccountId: mastodon },
      keywords,
      reply: "See our site.",
      startedBy: userId,
    });

  it.effect(
    "the workspace's automations still running or paused, oldest first, for inbox:read",
    () =>
      makeStory().story(
        Story.clock("2026-11-30T12:00:00Z"),
        Story.given(automation, started(["price"]), AutomationPaused.make()),
        Story.given(workspace, AutomationListed.make({ automationId: a1 })),
        as(reader),
        Story.query(Automations, {}, (rows) => {
          const [row] = rows;
          if (
            rows.length !== 1 ||
            row?.automationId !== a1 ||
            !row.paused ||
            row.repliesToday !== 0 ||
            row.startedBy !== userId
          ) {
            throw new Error("one paused automation expected");
          }
        }),
        as(reader, undefined, otherWs),
        Story.query(Automations, {}, []),
        as([]),
        Story.query(Automations, {}),
        Story.rejected(MissingPermission.make({ permission: "inbox:read" })),
      ),
  );

  it.effect("an automation not listed in the workspace is not shown", () =>
    makeStory().story(
      Story.given(automation, started(["price"])),
      Story.given(workspace, AutomationListed.make({ automationId: a2 })),
      as(reader),
      Story.query(Automations, {}, []),
    ),
  );
});

describe("moderating a comment", () => {
  const fb = known({ platform: "facebook" });
  const call = { socialAccountId: mastodon, commentId: c1, action: "hide" as const };
  const requested = (action: "hide" | "unhide" | "delete" = "hide") =>
    ModerationRequested.make({ action, workspaceId: ws, socialAccountId: mastodon, threadId });

  it.effect("hide: the platform is asked, and the comment is hidden", () =>
    makeStory().story(
      as(answerer),
      facts(fb),
      Story.when(ModerateComment.make({ commentId: c1, action: "hide" })),
      Story.then(comment, requested()),
      Story.call(Gate.moderate, call),
      Story.succeed(Gate.moderate, {}),
      Story.then(comment, CommentModerated.make({ action: "hide" })),
      // Hidden already: asking again records nothing.
      Story.when(ModerateComment.make({ commentId: c1, action: "hide" })),
      Story.then(comment),
    ),
  );

  it.effect("the platform refuses: it failed, and the comment is as it was", () =>
    makeStory().story(
      as(answerer),
      facts(fb),
      Story.when(ModerateComment.make({ commentId: c1, action: "delete" })),
      Story.then(comment, requested("delete")),
      Story.call(Gate.moderate, { ...call, action: "delete" }),
      Story.fail(Gate.moderate, ReplyRefused.make({ reason: "commentGone" })),
      Story.then(comment, ModerationFailed.make({ action: "delete", reason: "commentGone" })),
    ),
  );

  it.effect("one action at a time", () =>
    makeStory().story(
      Story.given(comment, requested()),
      as(answerer),
      facts(fb),
      Story.when(ModerateComment.make({ commentId: c1, action: "delete" })),
      Story.rejected(ModerationPending.make({ action: "hide" })),
      Story.when(ModerateComment.make({ commentId: c1, action: "hide" })),
      Story.then(comment),
    ),
  );

  it.effect("a deleted comment is gone", () =>
    makeStory().story(
      Story.given(comment, requested("delete"), CommentModerated.make({ action: "delete" })),
      as(answerer),
      facts(fb),
      Story.when(ModerateComment.make({ commentId: c1, action: "hide" })),
      Story.rejected(CommentGone.make({ commentId: c1 })),
    ),
  );

  it.effect("refused where the platform has no such action, or the account cannot now", () =>
    makeStory().story(
      as(answerer),
      facts(known({ platform: "mastodon" })),
      Story.when(ModerateComment.make({ commentId: c1, action: "hide" })),
      Story.rejected(ModerationUnavailable.make({ standing: "unsupported" })),
      as(answerer, { _tag: "Session", secondFactor: false }),
      facts(known({ platform: "youtube" })),
      Story.when(ModerateComment.make({ commentId: c1, action: "delete" })),
      Story.rejected(ModerationUnavailable.make({ standing: "unsupported" })),
      facts(known({ platform: "instagram", moderating: "reconnect" })),
      Story.when(ModerateComment.make({ commentId: c1, action: "hide" })),
      Story.rejected(ModerationUnavailable.make({ standing: "reconnect" })),
      facts(known({ platform: "facebook", shown: false })),
      Story.when(ModerateComment.make({ commentId: c1, action: "hide" })),
      Story.rejected(CommentGone.make({ commentId: c1 })),
    ),
  );

  it.effect("another workspace's comment, or a reader, is refused", () =>
    makeStory().story(
      as(answerer, undefined, otherWs),
      facts(fb),
      Story.when(ModerateComment.make({ commentId: c1, action: "hide" })),
      Story.rejected(CommentNotFound.make({ commentId: c1 })),
      as(reader),
      Story.when(ModerateComment.make({ commentId: c1, action: "hide" })),
      Story.rejected(MissingPermission.make({ permission: "inbox:reply" })),
    ),
  );
});

describe("what a social account can do", () => {
  const facebook = SocialAccountId.make("social-account-facebook");
  const accountFacts = (value: AccountFactsValue) => Story.provide(AccountFacts, value);
  const knownAccount = (
    overrides: Partial<Extract<AccountFactsValue, { _tag: "Known" }>> = {},
  ): AccountFactsValue => ({
    _tag: "Known",
    workspaceId: ws,
    platform: "facebook",
    replying: "available",
    moderating: "available",
    messaging: "reconnect",
    ...overrides,
  });

  it.effect("each ability from the account's standings and its platform's rules", () =>
    makeStory().story(
      as(reader),
      accountFacts(knownAccount()),
      Story.query(
        Abilities,
        { socialAccountId: facebook },
        {
          socialAccountId: facebook,
          platform: "facebook",
          reply: "available",
          hide: "available",
          delete: "available",
          privateReply: "reconnect",
          messages: "reconnect",
          automations: "available",
        },
      ),
      accountFacts(knownAccount({ platform: "bluesky" })),
      Story.query(
        Abilities,
        { socialAccountId: facebook },
        {
          hide: "available",
          delete: "unsupported",
          privateReply: "unsupported",
          automations: "unsupported",
        },
      ),
    ),
  );

  it.effect("another workspace's account, or one not connected, is not found", () =>
    makeStory().story(
      as(reader, undefined, otherWs),
      accountFacts(knownAccount()),
      Story.query(Abilities, { socialAccountId: facebook }),
      Story.rejected(SocialAccountNotFound.make({ socialAccountId: facebook })),
      as(reader),
      accountFacts({ _tag: "Unknown" }),
      Story.query(Abilities, { socialAccountId: facebook }),
      Story.rejected(SocialAccountNotFound.make({ socialAccountId: facebook })),
    ),
  );
});

describe("reviews", () => {
  const location = SocialAccountId.make("social-account-location");
  const reviewId = ReviewId.make("review-1");
  const review = Review.ref(reviewId);
  const shown = (overrides: Partial<Extract<ReviewFactsValue, { _tag: "Known" }>> = {}) =>
    Story.provide(ReviewFacts, {
      _tag: "Known",
      workspaceId: ws,
      socialAccountId: location,
      shown: true,
      replying: "available",
      ...overrides,
    });
  const seeded = (locationReply: string | null = null) => {
    const made = makeStory();
    made.memory.reviews.reviews.set(reviewId, {
      reviewId,
      workspaceId: ws,
      socialAccountId: location,
      platformReviewId: "accounts/1/locations/2/reviews/3",
      reviewer: "A visitor",
      stars: 5,
      text: "Lovely place.",
      photos: 0,
      updatedAt: at("2026-11-30T10:00:00Z"),
      locationReply,
    });
    return made;
  };

  it.effect(
    "the list says what Google gave and whether each waits; archiving sets one aside, opening brings it back",
    () =>
      seeded().story(
        Story.clock("2026-11-30T12:00:00Z"),
        as(reader),
        Story.query(Reviews, {}, [
          {
            reviewId,
            stars: 5,
            reviewer: "A visitor",
            waiting: true,
            archived: false,
            replies: [],
          },
        ]),
        Story.query(Reviews, { socialAccountId: SocialAccountId.make("another-location") }, []),
        Story.query(Reviews, { reviewId }, [{ reviewId }]),
        as(answerer),
        shown(),
        Story.when(ArchiveReview.make({ reviewId })),
        Story.then(review, ReviewArchived.make({ workspaceId: ws, socialAccountId: location })),
        Story.when(ArchiveReview.make({ reviewId })),
        Story.then(review),
        as(reader),
        Story.query(Reviews, {}, [{ reviewId, waiting: false, archived: true }]),
        as(answerer),
        Story.when(OpenReview.make({ reviewId })),
        Story.then(review, ReviewOpened.make()),
        as(reader),
        Story.query(Reviews, {}, [{ reviewId, waiting: true, archived: false }]),
        as(reader, undefined, otherWs),
        Story.query(Reviews, {}, []),
      ),
  );

  it.effect("a review the location answered does not wait", () =>
    seeded("Thank you!").story(
      as(reader),
      Story.query(Reviews, {}, [{ reviewId, waiting: false, locationReply: "Thank you!" }]),
    ),
  );

  it.effect("archiving another workspace's review is refused", () =>
    seeded().story(
      as(answerer, undefined, otherWs),
      shown(),
      Story.when(ArchiveReview.make({ reviewId })),
      Story.rejected(ReviewNotFound.make({ reviewId })),
    ),
  );

  it.effect(
    "withdrawing the location's reply, in person: Google is asked, the store shows none, and the review waits again",
    () => {
      const made = seeded("Thank you!");
      return made.story(
        Story.clock("2026-11-30T12:00:00Z"),
        as(answerer, inPerson),
        shown(),
        Story.when(WithdrawReviewReply.make({ reviewId })),
        Story.then(
          review,
          WithdrawalRequested.make({ workspaceId: ws, socialAccountId: location }),
        ),
        Story.call(Gate.withdrawReviewReply, { socialAccountId: location, reviewId }),
        Story.succeed(Gate.withdrawReviewReply, {}),
        Story.then(review, ReplyWithdrawn.make()),
        as(reader),
        Story.query(Reviews, {}, [
          {
            reviewId,
            locationReply: null,
            waiting: true,
            withdrawal: { _tag: "Done", at: at("2026-11-30T12:00:00Z") },
          },
        ]),
      );
    },
  );

  it.effect("Google refuses the withdrawal: it failed, and asking again is possible", () =>
    seeded("Thank you!").story(
      as(answerer, inPerson),
      shown(),
      Story.when(WithdrawReviewReply.make({ reviewId })),
      Story.then(review, WithdrawalRequested.make({ workspaceId: ws, socialAccountId: location })),
      Story.call(Gate.withdrawReviewReply, { socialAccountId: location, reviewId }),
      Story.fail(Gate.withdrawReviewReply, ReplyRefused.make({ reason: "rateLimited" })),
      Story.then(review, WithdrawalFailed.make({ reason: "rateLimited" })),
      Story.when(WithdrawReviewReply.make({ reviewId })),
      Story.then(review, WithdrawalRequested.make({ workspaceId: ws, socialAccountId: location })),
      Story.call(Gate.withdrawReviewReply, { socialAccountId: location, reviewId }),
      Story.succeed(Gate.withdrawReviewReply, {}),
      Story.then(review, ReplyWithdrawn.make()),
    ),
  );

  it.effect("a withdrawal needs a person, and waits for a reply on its way", () =>
    seeded("Thank you!").story(
      Story.given(
        review,
        ReviewReplyWritten.make({
          replyId: replyIdOf(reviewId, 1),
          workspaceId: ws,
          socialAccountId: location,
          text: "Thanks",
          authorId: userId,
        }),
      ),
      as(answerer, { _tag: "ApiKey", keyId: "key-1" }),
      shown(),
      Story.when(WithdrawReviewReply.make({ reviewId })),
      Story.rejected(PersonRequired.make()),
      as(answerer, inPerson),
      Story.when(WithdrawReviewReply.make({ reviewId })),
      Story.rejected(ReviewReplyPending.make({ replyId: replyIdOf(reviewId, 1) })),
    ),
  );

  // Google keeps one reply a review, and the withdrawal deletes whatever reply is there when it runs:
  // a reply written while it is on its way could be the one deleted.
  it.effect("a new reply waits for a withdrawal on its way", () =>
    seeded("Thank you!").story(
      Story.given(review, WithdrawalRequested.make({ workspaceId: ws, socialAccountId: location })),
      as(answerer, inPerson),
      shown(),
      Story.when(ReplyToReview.make({ reviewId, text: "Thanks again" })),
      Story.rejected(ReviewWithdrawalPending.make({ reviewId })),
    ),
  );
});
