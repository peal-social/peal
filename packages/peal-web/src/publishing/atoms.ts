import { Effect, Stream } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import type { Approvals } from "peal-domain-publishing/Approval/ChooseApprovals.command";
import type { RequestId } from "peal-domain-publishing/Approval/Request.id";
import type { Content } from "peal-domain-publishing/Post/Content";
import type { PostRow } from "peal-domain-publishing/Post/PostIndex";
import type { PostState, Written } from "peal-domain-publishing/Post/PostState";
import type { Destination } from "peal-domain-publishing/Post/Target";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import type { When } from "peal-domain-publishing/Schedule/Schedule";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime, liveView, sendOnce } from "#api/atoms.ts";
import { inWorkspace, MediaApi, PublishingApi } from "#api/domain.ts";

import type { File } from "./draft.ts";
import { keepWrites, lastWrites, waitingFor } from "./written.ts";

// The publishing model as the posts' screens read and change it: a page
// of the workspace's posts with what each says, one post followed live,
// and every command a member sends on a post, each sent once with its own
// command id (`sendOnce`), answering once the post's views hold it, then
// the posts read again (`postsChanged`).

/** What reads a workspace's posts again once a change of this tab lands. */
export const postsChanged = (workspaceId: string): readonly string[] => [
  `publishing:${workspaceId}`,
];

/** A post as the list shows it: its row, and what it says, once read. */
export interface Listed {
  readonly row: PostRow;
  /** Null when the post could not be read (deleted meanwhile). */
  readonly post: Written | null;
}

/** The key of a page of the posts list: its workspace, its status, where the last page ended. */
export const postsPageKey = (
  workspaceId: string,
  listed: PostRow["status"] | undefined,
  after: string | null
): string => `${workspaceId} ${listed ?? ""} ${after ?? ""}`;

/** How many posts a page of the list holds. */
export const postsPageSize = 30;

/**
 * A page of the workspace's posts, newest first, of one status or all,
 * each with its details: the list query holds no text, so each post's
 * `Details` is read once beside it, a few at a time.
 */
export const postsPageAtom = Atom.family((key: string) => {
  const [workspaceId = "", listed = "", after = ""] = key.split(" ");
  const options = inWorkspace(workspaceId);

  return domainRuntime
    .atom((get) =>
      PublishingApi.Client.pipe(
        Effect.flatMap((publishing) =>
          publishing
            .List(
              listed === "" ? {} : { status: listedOf(listed) },
              after === ""
                ? {
                    ...options,
                    ...waitingFor(get(lastWrites(workspaceId))),
                    take: postsPageSize,
                  }
                : { ...options, after, take: postsPageSize }
            )
            .pipe(
              Effect.flatMap((page) =>
                Effect.forEach(
                  page.entries,
                  (row) =>
                    publishing.Details.get(row.postId, options).pipe(
                      Effect.map((state): Listed => ({
                        post: state?._tag === "Created" ? state : null,
                        row,
                      })),
                      Effect.catch(() =>
                        Effect.succeed<Listed>({ post: null, row })
                      )
                    ),
                  { concurrency: 6 }
                ).pipe(
                  Effect.map((entries) => ({ cursor: page.cursor, entries }))
                )
              )
            )
        )
      )
    )
    .pipe(Atom.withReactivity(postsChanged(workspaceId)));
});

const listedStatuses = [
  "draft",
  "pendingApproval",
  "scheduled",
  "publishing",
  "finished",
  "cancelled",
] as const;

const listedOf = (written: string): PostRow["status"] =>
  listedStatuses.find((status) => status === written) ?? "draft";

/** The key of one post: its workspace, then its id. */
export const postKey = (workspaceId: string, postId: string): string =>
  `${workspaceId} ${postId}`;

/** A post the model holds, or none for one deleted or never written. */
const writtenOf = (state: PostState | null): Written | null =>
  state?._tag === "Created" ? state : null;

/** One post, read once then followed live: null once it is deleted or never was. */
export const postAtom = Atom.family((key: string) => {
  const [workspaceId = "", postId = ""] = key.split(" ");
  const id = PostId.make(postId);
  const options = inWorkspace(workspaceId);

  return liveView({
    follow: Stream.unwrap(
      PublishingApi.Client.pipe(
        Effect.map((publishing) => publishing.Details.watch(id, options))
      )
    ).pipe(Stream.map(({ state }) => writtenOf(state))),
    keys: postsChanged(workspaceId),
    read: PublishingApi.Client.pipe(
      Effect.flatMap((publishing) => publishing.Details.get(id, options)),
      Effect.map(writtenOf),
      // A post deleted, or never written, reads as none.
      Effect.catchTag("PostNotFound", () => Effect.succeed(null))
    ),
  });
});

/** What every command on a post takes. */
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

const postCommand = <I extends Sent, A, E>(
  send: (
    publishing: Publishing,
    input: I,
    options: SendOptions
  ) => Effect.Effect<A, E>
) =>
  domainRuntime.fn((input: I, get) =>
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
      ),
      // The lists wait for the index to hold it (`#publishing/written.ts`).
      Effect.tap(keepWrites(get, input.workspaceId))
    ).pipe(Reactivity.mutation(postsChanged(input.workspaceId)))
  );

interface OnPost extends Sent {
  readonly postId: string;
}

interface OnTarget extends OnPost {
  readonly targetId: string;
}

interface Written_ extends OnPost {
  readonly content: Content;
  readonly targets: readonly Destination[];
  // Whether its links go out shortened; left out, the workspace's default (new) or as it was.
  readonly shortenLinks?: boolean;
}

// Only what a save names: a field left out keeps the model's own choice.
const shortening = (input: { readonly shortenLinks?: boolean }) =>
  input.shortenLinks === undefined ? {} : { shortenLinks: input.shortenLinks };

/** Writes a draft: its id is the composer's, so a retry is the same post. */
export const createDraft = postCommand(
  (
    publishing,
    input: Written_ & { readonly defaultSignatures?: boolean },
    options
  ) =>
    publishing.CreatePost(
      {
        content: input.content,
        // The model signs it with the workspace's default signatures, as asked.
        defaultSignatures: input.defaultSignatures === true,
        ...shortening(input),
        postId: PostId.make(input.postId),
        targets: input.targets,
        workspaceId: WorkspaceId.make(input.workspaceId),
      },
      options
    )
);

/** Changes a draft's content and accounts. */
export const editDraft = postCommand((publishing, input: Written_, options) =>
  publishing.EditPost(
    {
      content: input.content,
      ...shortening(input),
      postId: PostId.make(input.postId),
      targets: input.targets,
    },
    options
  )
);

/**
 * Writes a post and gives it its time, or sends it now, in one command:
 * the composer's Schedule and Publish now on a post not saved yet. Where
 * the workspace's posts wait for an approval, it waits instead.
 */
export const sendPost = postCommand(
  (publishing, input: Written_ & { readonly when: When }, options) =>
    publishing.SendPost(
      {
        allowDuplicate: false,
        content: input.content,
        postId: PostId.make(input.postId),
        queueId: null,
        targets: input.targets,
        when: input.when,
        workspaceId: WorkspaceId.make(input.workspaceId),
      },
      options
    )
);

/** Gives a draft its time, or moves a post that has one. */
export const schedulePost = postCommand(
  (
    publishing,
    input: OnPost & { readonly when: When; readonly queueId?: string | null },
    options
  ) =>
    publishing.SchedulePost(
      {
        postId: PostId.make(input.postId),
        queueId:
          input.queueId === undefined || input.queueId === null
            ? null
            : QueueId.make(input.queueId),
        when: input.when,
        workspaceId: WorkspaceId.make(input.workspaceId),
      },
      options
    )
);

/**
 * Changes a post with a time and gives it its time again in one step: it
 * stays scheduled (or waits for an approval again), never a draft in
 * between. What the composer sends in place of taking a post back to
 * draft, saving it and scheduling it again.
 */
export const revisePost = postCommand(
  (
    publishing,
    input: Written_ & { readonly when: When; readonly queueId?: string | null },
    options
  ) =>
    publishing.RevisePost(
      {
        content: input.content,
        postId: PostId.make(input.postId),
        queueId:
          input.queueId === undefined || input.queueId === null
            ? null
            : QueueId.make(input.queueId),
        targets: input.targets,
        when: input.when,
        workspaceId: WorkspaceId.make(input.workspaceId),
        ...shortening(input),
      },
      options
    )
);

/** Takes a post that waits for its time, or an approval, back to draft. */
export const unschedulePost = postCommand(
  (publishing, input: OnPost, options) =>
    publishing.UnschedulePost({ postId: PostId.make(input.postId) }, options)
);

export const cancelPost = postCommand((publishing, input: OnPost, options) =>
  publishing.CancelPost({ postId: PostId.make(input.postId) }, options)
);

/** Deletes a post from Peal: the composer's Discard. */
export const deletePost = postCommand((publishing, input: OnPost, options) =>
  publishing.DeletePost({ postId: PostId.make(input.postId) }, options)
);

/** Sends a target again, in a new round. */
export const retryTarget = postCommand((publishing, input: OnTarget, options) =>
  publishing.RetryTarget(
    {
      postId: PostId.make(input.postId),
      targetId: PostTargetId.make(input.targetId),
    },
    options
  )
);

/** Records what a member found on the platform for a target that may be live. */
export const confirmTarget = postCommand(
  (
    publishing,
    input: OnTarget & {
      readonly found: boolean;
      readonly permalink: string | null;
    },
    options
  ) =>
    publishing.ConfirmTarget(
      {
        found: input.found,
        permalink: input.permalink,
        platformPostId: null,
        postId: PostId.make(input.postId),
        targetId: PostTargetId.make(input.targetId),
      },
      options
    )
);

/** Publishes a target without the parts after its first that did not go out. */
export const leaveOutRest = postCommand(
  (publishing, input: OnTarget, options) =>
    publishing.LeaveOutRest(
      {
        postId: PostId.make(input.postId),
        targetId: PostTargetId.make(input.targetId),
      },
      options
    )
);

/** Takes one account off a post that waits for its time. */
export const dropTarget = postCommand((publishing, input: OnTarget, options) =>
  publishing.DropTarget(
    {
      postId: PostId.make(input.postId),
      targetId: PostTargetId.make(input.targetId),
    },
    options
  )
);

/** What deciding on a post that waits names: the request, and what was read. */
interface Decision extends OnPost {
  readonly requestId: RequestId;
  readonly subjectHash: string;
}

export const approvePost = postCommand((publishing, input: Decision, options) =>
  publishing.ApprovePost(
    {
      postId: PostId.make(input.postId),
      requestId: input.requestId,
      subjectHash: input.subjectHash,
    },
    options
  )
);

/** Sends a post that waits back to draft: the list's Request changes. */
export const rejectPost = postCommand(
  (publishing, input: Decision & { readonly comment?: string }, options) => {
    const decided = {
      postId: PostId.make(input.postId),
      requestId: input.requestId,
      subjectHash: input.subjectHash,
    };

    const comment = input.comment?.trim() ?? "";

    return comment === ""
      ? publishing.RejectPost(decided, options)
      : publishing.RejectPost({ ...decided, comment }, options);
  }
);

/**
 * The workspace's ready files, newest first, for the composer's picker:
 * the first hundred, which is what the list query gives at most.
 */
export const readyMediaAtom = Atom.family((workspaceId: string) =>
  domainRuntime.atom(
    MediaApi.Client.pipe(
      Effect.flatMap((media) =>
        media.List(
          { status: "ready" },
          { ...inWorkspace(workspaceId), take: 100 }
        )
      ),
      Effect.map((page) => page.entries)
    )
  )
);

/** What reads a workspace's approval policy again once it changes. */
export const approvalsChanged = (workspaceId: string): readonly string[] => [
  `publishing-approvals:${workspaceId}`,
];

/**
 * Which of the workspace's posts wait for an approval (`never`,
 * `always`, or those of who may not schedule and of applications), read
 * once, and again once the workspace's settings change it: the composer
 * says Schedule or Ask for approval by it.
 */
export const approvalsAtom = Atom.family((workspaceId: string) =>
  domainRuntime
    .atom(
      PublishingApi.Client.pipe(
        Effect.flatMap((publishing) =>
          publishing.Approvals.get(
            WorkspaceId.make(workspaceId),
            inWorkspace(workspaceId)
          )
        ),
        Effect.map((settings) => settings?.approvals ?? "never")
      )
    )
    .pipe(Atom.withReactivity(approvalsChanged(workspaceId)))
);

/** Chooses which of the workspace's posts wait for an approval, sent once. */
export const chooseApprovals = domainRuntime.fn(
  (input: {
    readonly workspaceId: string;
    readonly approvals: Approvals;
    readonly commandId?: string;
  }) =>
    PublishingApi.Client.pipe(
      Effect.flatMap((publishing) =>
        sendOnce(
          (commandId) =>
            publishing.ChooseApprovals(
              {
                approvals: input.approvals,
                workspaceId: WorkspaceId.make(input.workspaceId),
              },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(approvalsChanged(input.workspaceId)))
);

/** The key of some files: their workspace, then their ids. */
export const filesKey = (
  workspaceId: string,
  assetIds: readonly string[]
): string => `${workspaceId} ${assetIds.join(",")}`;

/**
 * Some files as the platforms' rules read them (their type, size, sides
 * and length), each read once: a file gone is left out.
 */
export const filesAtom = Atom.family((key: string) => {
  const [workspaceId = "", ids = ""] = key.split(" ");
  const assetIds = ids === "" ? [] : ids.split(",");

  return domainRuntime.atom(
    MediaApi.Client.pipe(
      Effect.flatMap((media) =>
        Effect.forEach(
          assetIds,
          (assetId) =>
            media.Details.get(
              MediaAssetId.make(assetId),
              inWorkspace(workspaceId)
            ).pipe(
              Effect.map((details): readonly File[] =>
                details === null || details.status === null
                  ? []
                  : [
                      {
                        byteSize: details.byteSize,
                        contentType: details.contentType,
                        durationMs: details.metadata?.durationMs ?? null,
                        height: details.metadata?.height ?? null,
                        id: assetId,
                        ready: details.status === "ready",
                        width: details.metadata?.width ?? null,
                      },
                    ]
              ),
              Effect.catch(() => Effect.succeed<readonly File[]>([]))
            ),
          { concurrency: 4 }
        )
      ),
      Effect.map((found) => found.flat())
    )
  );
});
