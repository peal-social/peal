import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { RequestId } from "../Approval/Request.id.ts";
import { Content } from "../Post/Content.ts";
import { Post } from "../Post/Post.aggregate.ts";
import { isDropped } from "../Post/Target.ts";
import { Directory } from "../Rules/Directory.external.ts";
import { PlatformName } from "../Rules/PlatformName.ts";
import { TargetOptionsSchema } from "../Rules/TargetOptions.ts";
import { Schedule } from "../Schedule/Schedule.ts";
import { type Access, Access as AccessSchema, allows } from "./Access.ts";
import { Anchor } from "./AddComment.command.ts";
import { Link, standingOf } from "./Link.aggregate.ts";
import { LinkId } from "./Link.id.ts";
import { LinkClosed } from "./LinkClosed.rejection.ts";
import { LinkNotFound } from "./LinkNotFound.rejection.ts";
import { PostThreads } from "./PostThreads.view.ts";
import { closureOf, reviewable } from "./Reviewable.ts";
import { Thread } from "./Thread.aggregate.ts";
import { ThreadId } from "./Thread.id.ts";
import { Visitor } from "./Visitor.context.ts";
import { VisitorCheck } from "./VisitorCheck.middleware.ts";
import { VisitorRefused } from "./VisitorRefused.rejection.ts";
import { windowOf } from "./VisitorWindow.aggregate.ts";

/**
 * Who wrote a comment, as a visitor reads it: a member of the workspace,
 * or a visitor under the name they gave. Never a member's id, nor the link
 * another visitor came through (its id is the digest of its token).
 */
export const Author = Schema.Union([
  Schema.TaggedStruct("Member", {}),
  Schema.TaggedStruct("Visitor", { name: Schema.String }),
]);

/** A thread of the post as a visitor reads it: plain text, shown as text. */
export const VisitedThread = Schema.Struct({
  threadId: ThreadId,
  anchor: Schema.NullOr(Anchor),
  comments: Schema.Array(
    Schema.Struct({ author: Author, text: Schema.String, at: Schema.DateTimeUtc }),
  ),
  resolved: Schema.Boolean,
});

/** A social account the post goes to, as a visitor reads it: never a token or a user's id. */
export const VisitedAccount = Schema.Struct({
  socialAccountId: SocialAccountId,
  platform: Schema.NullOr(PlatformName),
  name: Schema.NullOr(Schema.String),
  options: Schema.NullOr(TargetOptionsSchema),
});

/**
 * What a visitor sees through a link: the post as it would go out (its
 * content and the social accounts it goes to), where it stands and when it
 * goes, what the link lets them do and until when; the approval they would
 * decide on (`approval`, for a link that approves a post waiting for one:
 * `DecideThroughLink` names its request and subject hash); the threads,
 * for a link that lets them comment; and what their writes name of them:
 * their address's digest as the server saw it and the ten minutes it falls
 * in, which `AddVisitorComment` and `DecideThroughLink` repeat.
 */
export const Visited = Schema.Struct({
  postId: PostId,
  access: AccessSchema,
  expiresAt: Schema.DateTimeUtc,
  content: Content,
  socialAccountIds: Schema.Array(SocialAccountId),
  // Each social account it goes to, with its platform and the name it shows under where the workspace still has it, and the options the post gives it there.
  accounts: Schema.Array(VisitedAccount),
  status: Schema.Literals(["Draft", "PendingApproval", "Scheduled"]),
  schedule: Schema.NullOr(Schedule),
  approval: Schema.NullOr(Schema.Struct({ requestId: RequestId, subjectHash: Schema.String })),
  threads: Schema.Array(VisitedThread),
  addressDigest: Schema.String,
  window: Schema.String,
});
export type Visited = typeof Visited.Type;

/**
 * Open a review link, by the digest of its token (the browser hashes the
 * token from the address's fragment, `linkIdOf`): no session, the digest is
 * the credential, and `VisitorCheck` stands in front as it does for a
 * visitor's writes. A link never made is not found; one that ended, or
 * whose post went out, was cancelled or deleted, is closed and says why.
 */
export class Visit extends Domain.Query(
  "Visit",
  {
    input: { linkId: LinkId },
    success: Visited,
    middleware: [VisitorCheck],
    rejects: [LinkNotFound, LinkClosed, VisitorRefused],
  },
  {
    description:
      "Opens a review link by its token's digest: the post as it would go out, its time, what the link allows and until when, the approval to decide on, the threads where the link lets its holder comment, and the address digest and window the visitor's writes repeat.",
  },
) {}

const sees = (access: Access) => allows(access, "comment");

/** A working link, whose post may still be reviewed. */
export const VisitLive = Visit.toLayer(
  Effect.gen(function* () {
    const links = yield* Link;
    const posts = yield* Post;
    const postThreads = yield* PostThreads;
    const threads = yield* Thread;
    const directory = yield* Directory;

    return Effect.fn(function* ({ linkId }) {
      const now = yield* DateTime.now;
      const link = yield* links.get(Link.ref(linkId));
      const standing = standingOf(link, now);
      if (link._tag === "Absent") return yield* LinkNotFound.make();
      if (standing === "expired" || standing === "revoked")
        return yield* LinkClosed.make({ reason: standing });
      if (link._tag !== "Open") return yield* LinkClosed.make({ reason: "revoked" });
      const post = yield* posts.get(Post.ref(link.postId));
      if (post._tag !== "Created") return yield* LinkClosed.make({ reason: "deleted" });
      if (!reviewable(post)) return yield* LinkClosed.make({ reason: closureOf(post) });
      const visitor = yield* Visitor;
      const status = post.status;
      const maybeThreads = sees(link.access)
        ? yield* postThreads.get(link.postId).pipe(Effect.orDie)
        : Option.none();
      const ids = Option.match(maybeThreads, {
        onNone: () => [],
        onSome: (view) => view.threads,
      });
      const read = yield* Effect.forEach(
        ids,
        (threadId) =>
          Effect.map(threads.get(Thread.ref(threadId)), (thread) =>
            thread._tag === "Open"
              ? [
                  {
                    threadId,
                    anchor: thread.anchor,
                    comments: thread.comments.map((comment) => ({
                      author:
                        comment.author._tag === "Member"
                          ? { _tag: "Member" as const }
                          : { _tag: "Visitor" as const, name: comment.author.name },
                      text: comment.text,
                      at: comment.at,
                    })),
                    resolved: thread.resolution !== null,
                  },
                ]
              : [],
          ),
        { concurrency: 1 },
      );
      const live = post.targets.filter((target) => !isDropped(target));
      const facts = yield* directory.lookUp({
        workspaceId: post.workspaceId,
        socialAccountIds: live.map((target) => target.socialAccountId),
        assetIds: [],
      });

      const accounts = live.map((target) => {
        const known = facts.socialAccounts.find(
          (each) => each.socialAccountId === target.socialAccountId,
        );
        return {
          socialAccountId: target.socialAccountId,
          platform: known?.platform ?? null,
          name: known?.name ?? null,
          options: target.options ?? null,
        };
      });
      return {
        postId: link.postId,
        access: link.access,
        expiresAt: link.expiresAt,
        content: post.content,
        socialAccountIds: post.targets.map((target) => target.socialAccountId),
        accounts,
        status:
          status._tag === "Draft" ||
          status._tag === "PendingApproval" ||
          status._tag === "Scheduled"
            ? status._tag
            : "Draft",
        schedule:
          status._tag === "PendingApproval" || status._tag === "Scheduled" ? status.schedule : null,
        approval:
          status._tag === "PendingApproval" && allows(link.access, "approve")
            ? { requestId: status.requestId, subjectHash: status.subjectHash }
            : null,
        threads: read.flat(),
        addressDigest: visitor.addressDigest,
        window: windowOf(now),
      };
    });
  }),
);
