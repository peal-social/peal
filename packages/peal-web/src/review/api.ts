import { Effect, Stream } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import type { RequestId } from "peal-domain-publishing/Approval/Request.id";
import type { Anchor } from "peal-domain-publishing/Review/AddComment.command";
import { LinkId } from "peal-domain-publishing/Review/Link.id";
import type { LinkEntry } from "peal-domain-publishing/Review/PostLinkList.view";
import type { ThreadState } from "peal-domain-publishing/Review/Thread.aggregate";
import { ThreadId } from "peal-domain-publishing/Review/Thread.id";
import { PostId } from "peal-domain-shared/Post.id";

import { domainRuntime, liveView, sendOnce } from "#api/atoms.ts";
import { inWorkspace, PublishingApi, ReviewVisitorApi } from "#api/domain.ts";

import { linkOfToken } from "./link-token.ts";
import { shownThreadOf } from "./threads.ts";
import type { ShownThread } from "./threads.ts";

// The publishing model's reviews as the screens read and change them: a
// post's threads of comments, commenting and resolving, a post's review
// links, listing and revoking them (the server makes one:
// `#review/make-link.ts`), and, for whoever holds a link, what it
// opens and what they write through it. Each command is sent once with its
// own command id (`sendOnce`), then the review read again
// (`reviewChanged`).

/** What reads a workspace's reviews again once a change of this tab lands. */
export const reviewChanged = (workspaceId: string): readonly string[] => [
  `review:${workspaceId}`,
];

/** What reads a link's page again once its holder wrote through it. */
export const visitChanged: readonly string[] = ["review-visit"];

/** The key of some threads: their workspace, then their ids. */
export const threadsKey = (
  workspaceId: string,
  threadIds: readonly string[]
): string => `${workspaceId} ${threadIds.join(",")}`;

const shownOf = (
  threadId: string,
  state: ThreadState | null
): readonly ShownThread[] =>
  state?._tag === "Open" ? [shownThreadOf(threadId, state)] : [];

/**
 * Some threads, each read once, read again after each change of this tab:
 * a thread not started yet, or gone, is left out.
 */
export const threadsAtom = Atom.family((key: string) => {
  const [workspaceId = "", ids = ""] = key.split(" ");
  const threadIds = ids === "" ? [] : ids.split(",");
  const options = inWorkspace(workspaceId);

  return domainRuntime
    .atom(
      PublishingApi.Client.pipe(
        Effect.flatMap((publishing) =>
          Effect.forEach(
            threadIds,
            (threadId) =>
              publishing.Discussion.get(ThreadId.make(threadId), options).pipe(
                Effect.map((state) => shownOf(threadId, state)),
                Effect.catchTag("ThreadNotFound", () => Effect.succeed([]))
              ),
            { concurrency: 4 }
          )
        ),
        Effect.map((found) => found.flat())
      )
    )
    .pipe(Atom.withReactivity(reviewChanged(workspaceId)));
});

const noThreadIds: readonly string[] = [];

/** A post's review threads, oldest first, by id (`ReviewThreads`), read once then followed live. */
export const postThreadIdsAtom = Atom.family((key: string) => {
  const [workspaceId = "", postId = ""] = key.split(" ");
  const id = PostId.make(postId);
  const options = inWorkspace(workspaceId);

  return liveView({
    follow: Stream.unwrap(
      PublishingApi.Client.pipe(
        Effect.map((publishing) => publishing.ReviewThreads.watch(id, options))
      )
    ).pipe(Stream.map(({ state }) => state?.threads ?? noThreadIds)),
    keys: reviewChanged(workspaceId),
    read: PublishingApi.Client.pipe(
      Effect.flatMap((publishing) => publishing.ReviewThreads.get(id, options)),
      Effect.map((list) => list?.threads ?? noThreadIds)
    ),
  });
});

/** A post's approvals, oldest first (`ApprovalHistory`), read once then followed live. */
export const approvalHistoryAtom = Atom.family((key: string) => {
  const [workspaceId = "", postId = ""] = key.split(" ");
  const id = PostId.make(postId);
  const options = inWorkspace(workspaceId);

  return liveView({
    follow: Stream.unwrap(
      PublishingApi.Client.pipe(
        Effect.map((publishing) =>
          publishing.ApprovalHistory.watch(id, options)
        )
      )
    ).pipe(Stream.map(({ state }) => state?.steps ?? [])),
    keys: reviewChanged(workspaceId),
    read: PublishingApi.Client.pipe(
      Effect.flatMap((publishing) =>
        publishing.ApprovalHistory.get(id, options)
      ),
      Effect.map((history) => history?.steps ?? [])
    ),
  });
});

/** The key of a post's links: its workspace, then its id. */
export const linksKey = (workspaceId: string, postId: string): string =>
  `${workspaceId} ${postId}`;

const noLinks: readonly LinkEntry[] = [];

/** A post's review links, oldest first, read once then followed live. */
export const linksAtom = Atom.family((key: string) => {
  const [workspaceId = "", postId = ""] = key.split(" ");
  const id = PostId.make(postId);
  const options = inWorkspace(workspaceId);

  return liveView({
    follow: Stream.unwrap(
      PublishingApi.Client.pipe(
        Effect.map((publishing) => publishing.PostLinkList.watch(id, options))
      )
    ).pipe(Stream.map(({ state }) => state?.links ?? noLinks)),
    keys: reviewChanged(workspaceId),
    read: PublishingApi.Client.pipe(
      Effect.flatMap((publishing) => publishing.PostLinkList.get(id, options)),
      Effect.map((list) => list?.links ?? noLinks)
    ),
  });
});

/** What every review command takes. */
interface Sent {
  readonly workspaceId: string;
  /** The id of an earlier try whose answer was lost; a new one otherwise. */
  readonly commandId?: string;
}

type Publishing = typeof PublishingApi.Client.Service;

interface SendOptions {
  readonly headers: Readonly<Record<string, string>>;
  readonly consistency: "strong";
  readonly commandId: string;
}

const reviewCommand = <I extends Sent, A, E>(
  send: (
    publishing: Publishing,
    input: I,
    options: SendOptions
  ) => Effect.Effect<A, E>
) =>
  domainRuntime.fn((input: I) =>
    PublishingApi.Client.pipe(
      Effect.flatMap((publishing) =>
        sendOnce(
          (commandId) =>
            send(publishing, input, {
              ...inWorkspace(input.workspaceId),
              commandId,
              consistency: "strong",
            }),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(reviewChanged(input.workspaceId)))
  );

/**
 * Comments on a post: starts the thread `threadId` names (a new id, made
 * once per comment), or answers in it.
 */
export const addComment = reviewCommand(
  (
    publishing,
    input: Sent & {
      readonly postId: string;
      readonly threadId: string;
      readonly anchor: Anchor | null;
      readonly text: string;
    },
    options
  ) =>
    publishing.AddComment(
      {
        anchor: input.anchor,
        postId: PostId.make(input.postId),
        text: input.text,
        threadId: ThreadId.make(input.threadId),
      },
      options
    )
);

/** Resolves a thread, or reopens it. */
export const resolveThread = reviewCommand(
  (
    publishing,
    input: Sent & { readonly threadId: string; readonly resolved: boolean },
    options
  ) =>
    publishing.ResolveThread(
      { resolved: input.resolved, threadId: ThreadId.make(input.threadId) },
      options
    )
);

/** Ends a link now. */
export const revokeLink = reviewCommand(
  (publishing, input: Sent & { readonly linkId: string }, options) =>
    publishing.RevokeLink({ linkId: LinkId.make(input.linkId) }, options)
);

/**
 * What a link opens, for whoever holds its token: the post as it would go
 * out, what the link lets them do and until when, its threads and the
 * approval to decide on. Asked by the token's digest, with no session: the
 * token never leaves the browser.
 */
export const visitAtom = Atom.family((token: string) =>
  domainRuntime
    .atom(
      ReviewVisitorApi.Client.pipe(
        Effect.flatMap((visitor) =>
          visitor.Visit({ linkId: linkOfToken(token) })
        )
      )
    )
    .pipe(Atom.withReactivity(visitChanged))
);

type Visitor = typeof ReviewVisitorApi.Client.Service;

/**
 * A write through a link: the link read again first, for the address
 * digest and the ten minutes the write names (as the server saw them
 * now), then the command, sent once.
 */
const visitorCommand = <I extends { readonly token: string }, A, E>(
  send: (
    visitor: Visitor,
    input: I,
    seen: {
      readonly linkId: LinkId;
      readonly postId: PostId;
      readonly addressDigest: string;
      readonly window: string;
    },
    commandId: string
  ) => Effect.Effect<A, E>
) =>
  domainRuntime.fn((input: I & { readonly commandId?: string }) =>
    ReviewVisitorApi.Client.pipe(
      Effect.flatMap((visitor) => {
        const linkId = linkOfToken(input.token);

        return visitor.Visit({ linkId }).pipe(
          Effect.flatMap((visited) =>
            sendOnce(
              (commandId) =>
                send(
                  visitor,
                  input,
                  {
                    addressDigest: visited.addressDigest,
                    linkId,
                    postId: visited.postId,
                    window: visited.window,
                  },
                  commandId
                ),
              input.commandId
            )
          )
        );
      })
    ).pipe(Reactivity.mutation(visitChanged))
  );

/** A visitor comments through a link, under the name they give. */
export const visitorComment = visitorCommand(
  (
    visitor,
    input: {
      readonly token: string;
      readonly name: string;
      readonly threadId: string;
      readonly anchor: Anchor | null;
      readonly text: string;
    },
    seen,
    commandId
  ) =>
    visitor.AddVisitorComment(
      {
        ...seen,
        anchor: input.anchor,
        name: input.name,
        text: input.text,
        threadId: ThreadId.make(input.threadId),
      },
      { commandId }
    )
);

/** A visitor approves the link's post, or asks for changes, as they were shown it. */
export const visitorDecide = visitorCommand(
  (
    visitor,
    input: {
      readonly token: string;
      readonly name: string;
      readonly requestId: RequestId;
      readonly subjectHash: string;
      readonly decision:
        | { readonly _tag: "Approve" }
        | {
            readonly _tag: "RequestChanges";
            readonly threadId: string;
            readonly text: string;
          };
    },
    seen,
    commandId
  ) =>
    visitor.DecideThroughLink(
      {
        ...seen,
        decision:
          input.decision._tag === "Approve"
            ? { _tag: "Approve" }
            : {
                _tag: "RequestChanges",
                text: input.decision.text,
                threadId: ThreadId.make(input.decision.threadId),
              },
        name: input.name,
        requestId: input.requestId,
        subjectHash: input.subjectHash,
      },
      { commandId }
    )
);
