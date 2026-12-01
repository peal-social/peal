import { Effect, Stream } from "effect";
import { AsyncResult, Atom, Reactivity } from "effect/reactivity";
import { TagId } from "peal-domain-publishing/Tag/Tag.id";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime, liveView, sendOnce } from "#api/atoms.ts";
import { inWorkspace, PublishingApi } from "#api/domain.ts";
import { postsChanged } from "#publishing/atoms.ts";
import { keepWrites } from "#publishing/written.ts";

import type { Tag, TagDetails } from "./post-tags.ts";

// A workspace's tags as the publishing model keeps them: their ids on the
// workspace's shelf (`Shelf`), each read from its own card (`TagCard`),
// and the commands that add, change and remove one, each sent once
// (`sendOnce`). A change passes `tagsChanged`, which reads the tags again
// and the posts too, as removing a tag takes it off its posts.

/** What reads a workspace's tags, and its posts, again once a change lands. */
export const tagsChanged = (workspaceId: string): readonly string[] => [
  `tags:${workspaceId}`,
  ...postsChanged(workspaceId),
];

/** The ids of what the workspace saved, followed live. */
export const shelfAtom = Atom.family((workspaceId: string) => {
  const key = WorkspaceId.make(workspaceId);
  const options = inWorkspace(workspaceId);

  return liveView({
    follow: Stream.unwrap(
      PublishingApi.Client.pipe(
        Effect.map((publishing) => publishing.Shelf.watch(key, options))
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: [`tags:${workspaceId}`],
    read: PublishingApi.Client.pipe(
      Effect.flatMap((publishing) => publishing.Shelf.get(key, options))
    ),
  });
});

/** The key of the tags of some ids: their workspace, then the ids. */
export const tagsKey = (workspaceId: string, tagIds: readonly string[]) =>
  `${workspaceId} ${tagIds.join(",")}`;

/**
 * Tags by their ids, oldest first, each read from its card: one removed
 * meanwhile is left out.
 */
export const tagCardsAtom = Atom.family((key: string) => {
  const [workspaceId = "", ids = ""] = key.split(" ");
  const options = inWorkspace(workspaceId);
  const tagIds = ids === "" ? [] : ids.split(",");

  return domainRuntime
    .atom(
      PublishingApi.Client.pipe(
        Effect.flatMap((publishing) =>
          Effect.forEach(
            tagIds,
            (id) =>
              publishing.TagCard.get(TagId.make(id), options).pipe(
                Effect.map((card): readonly Tag[] =>
                  card?._tag === "Kept"
                    ? [{ colour: card.colour, id, name: card.name }]
                    : []
                ),
                Effect.catchTag("TagNotFound", () =>
                  Effect.succeed<readonly Tag[]>([])
                )
              ),
            { concurrency: 6 }
          )
        ),
        Effect.map((found) => found.flat())
      )
    )
    .pipe(Atom.withReactivity([`tags:${workspaceId}`]));
});

interface Sent {
  readonly workspaceId: string;
  /** The id of an earlier try whose answer was lost; a new one otherwise. */
  readonly commandId?: string;
}

type Publishing = typeof PublishingApi.Client.Service;

const tagCommand = <I extends Sent, A, E>(
  send: (
    publishing: Publishing,
    input: I,
    options: {
      readonly headers: Readonly<Record<string, string>>;
      readonly consistency: "strong";
      readonly commandId: string;
    }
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
      // A post's tags reach the posts' lists a moment later: they wait for them.
      Effect.tap(keepWrites(get, input.workspaceId))
    ).pipe(Reactivity.mutation(tagsChanged(input.workspaceId)))
  );

/** Adds a tag under an id of the caller's, so a retry is the same tag. */
export const createTag = tagCommand(
  (
    publishing,
    input: Sent & TagDetails & { readonly tagId: string },
    options
  ) =>
    publishing.CreateTag(
      {
        colour: input.colour,
        name: input.name,
        tagId: TagId.make(input.tagId),
        workspaceId: WorkspaceId.make(input.workspaceId),
      },
      options
    )
);

export const updateTag = tagCommand(
  (
    publishing,
    input: Sent & TagDetails & { readonly tagId: string },
    options
  ) =>
    publishing.ChangeTag(
      {
        colour: input.colour,
        name: input.name,
        tagId: TagId.make(input.tagId),
        workspaceId: WorkspaceId.make(input.workspaceId),
      },
      options
    )
);

/**
 * The workspace's tags, oldest first: the shelf's ids, each read from its
 * card, read again once a tag changes.
 */
export const workspaceTags = Atom.family((workspaceId: string) =>
  Atom.make((get) => {
    const shelf = get(shelfAtom(workspaceId));

    return AsyncResult.flatMap(
      (state: { readonly tag: readonly string[] } | null) =>
        get(tagCardsAtom(tagsKey(workspaceId, state?.tag ?? [])))
    )(shelf);
  })
);

/**
 * A post's tags, by id, read once: none for a post never tagged. A tag
 * removed since may be listed: show only those the workspace has.
 */
export const postTagIds = Atom.family((key: string) => {
  const [workspaceId = "", postId = ""] = key.split(" ");

  return domainRuntime
    .atom(
      PublishingApi.Client.pipe(
        Effect.flatMap((publishing) =>
          publishing.PostTagList.get(
            PostId.make(postId),
            inWorkspace(workspaceId)
          )
        ),
        Effect.map((state): readonly string[] => state?.tagIds ?? []),
        Effect.catchTag("PostNotFound", () =>
          Effect.succeed<readonly string[]>([])
        )
      )
    )
    .pipe(Atom.withReactivity([`tags:${workspaceId}`]));
});

/** A post's tags, by id, read once on demand: none for a post never tagged. */
export const readTagIds = domainRuntime.fn(
  (input: { readonly workspaceId: string; readonly postId: string }) =>
    PublishingApi.Client.pipe(
      Effect.flatMap((publishing) =>
        publishing.PostTagList.get(
          PostId.make(input.postId),
          inWorkspace(input.workspaceId)
        )
      ),
      Effect.map((state): readonly string[] => state?.tagIds ?? []),
      Effect.catchTag("PostNotFound", () =>
        Effect.succeed<readonly string[]>([])
      )
    )
);

/** Gives a post its tags, in place of those it had. */
export const tagPost = tagCommand(
  (
    publishing,
    input: Sent & {
      readonly postId: string;
      readonly tagIds: readonly string[];
    },
    options
  ) =>
    publishing.TagPost(
      {
        postId: PostId.make(input.postId),
        tagIds: input.tagIds.map((id) => TagId.make(id)),
        workspaceId: WorkspaceId.make(input.workspaceId),
      },
      options
    )
);

/** Removes a tag, which its posts lose. */
export const deleteTag = tagCommand(
  (publishing, input: Sent & { readonly tagId: string }, options) =>
    publishing.RemoveTag({ tagId: TagId.make(input.tagId) }, options)
);
