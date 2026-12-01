"use client";

import { useAtomSet } from "@effect/atom-react";
import { Effect, Exit, Option } from "effect";
import type { Content } from "peal-domain-publishing/Post/Content";
import type { Destination } from "peal-domain-publishing/Post/Target";
import type { When } from "peal-domain-publishing/Schedule/Schedule";
import { PostId } from "peal-domain-shared/Post.id";
import { useRef, useState } from "react";

import { domainRuntime, newCommandId } from "#api/atoms.ts";
import { inWorkspace, PublishingApi } from "#api/domain.ts";
import type { ComposerFailure } from "#posts/composer-failure.ts";
import { postOf } from "#posts/shapes.ts";
import type { Post } from "#posts/shapes.ts";
import {
  cancelPost,
  createDraft,
  deletePost,
  editDraft,
  revisePost,
  schedulePost,
  unschedulePost,
} from "#publishing/atoms.ts";

// The composer's requests over the publishing model, each answering with
// the post as its views hold it once the command landed (`strong`), or
// none, and the failure of the last one, which the composer shows. Each
// intent keeps its command's id until it succeeds, so trying again after
// an answer lost on the way sends the same command, which the model
// answers once.

/** What a save sends: what the post says, and where it goes. */
export interface Draft {
  readonly content: Content;
  readonly targets: readonly Destination[];
  /** Whether its links go out shortened; left out, the workspace's default (new) or as it was. */
  readonly shortenLinks?: boolean;
}

/** One post, read once, as the composer reads it. */
export const readPost = domainRuntime.fn(
  (input: { readonly workspaceId: string; readonly postId: string }) =>
    PublishingApi.Client.pipe(
      Effect.flatMap((publishing) =>
        publishing.Details.get(
          PostId.make(input.postId),
          inWorkspace(input.workspaceId)
        )
      ),
      Effect.flatMap((state) =>
        state?._tag === "Created"
          ? Effect.succeed(postOf(input.postId, state))
          : Effect.fail({ _tag: "PostNotFound" as const })
      )
    )
);

export const usePostRequests = (workspaceId: string) => {
  const [failure, setFailure] = useState<ComposerFailure | null>(null);
  const ids = useRef(new Map<string, string>());

  const create = useAtomSet(createDraft, { mode: "promiseExit" });
  const edit = useAtomSet(editDraft, { mode: "promiseExit" });
  const schedule = useAtomSet(schedulePost, { mode: "promiseExit" });
  const revise = useAtomSet(revisePost, { mode: "promiseExit" });
  const cancel = useAtomSet(cancelPost, { mode: "promiseExit" });
  const unschedule = useAtomSet(unschedulePost, { mode: "promiseExit" });
  const discard = useAtomSet(deletePost, { mode: "promiseExit" });
  const read = useAtomSet(readPost, { mode: "promiseExit" });

  // The id of an intent's command: the same until it succeeds.
  const idOf = (intent: string): string => {
    const known = ids.current.get(intent);

    if (known !== undefined) {
      return known;
    }

    const made = newCommandId();

    ids.current.set(intent, made);

    return made;
  };

  // Sends one command; on success, forgets its id and reads the post.
  // `answered` hears the command's own answer first.
  const sent = async <A>(
    intent: string,
    postId: string,
    send: (commandId: string) => Promise<Exit.Exit<A, unknown>>,
    answered?: (answer: A) => void
  ): Promise<Option.Option<Post>> => {
    const exit = await send(idOf(intent));

    if (Exit.isFailure(exit)) {
      setFailure({ _tag: "Refused", exit });

      return Option.none();
    }

    ids.current.delete(intent);
    answered?.(exit.value);

    const post = await read({ postId, workspaceId });

    if (Exit.isFailure(post)) {
      setFailure({ _tag: "Refused", exit: post });

      return Option.none();
    }

    setFailure(null);

    return Option.some(post.value);
  };

  return {
    cancel: async (postId: string) =>
      await sent(
        `cancel ${postId}`,
        postId,
        async (commandId) => await cancel({ commandId, postId, workspaceId })
      ),
    /** Deletes the draft, and says whether it is gone. */
    discard: async (postId: string) => {
      const intent = `discard ${postId}`;

      const exit = await discard({
        commandId: idOf(intent),
        postId,
        workspaceId,
      });

      if (Exit.isFailure(exit)) {
        setFailure({ _tag: "Refused", exit });

        return false;
      }

      ids.current.delete(intent);
      setFailure(null);

      return true;
    },
    fail: setFailure,
    failure,
    /**
     * Writes the draft under `postId` (`created` false: the composer's own
     * id, not saved yet), or saves the one that has it.
     */
    save: async (
      postId: string,
      created: boolean,
      draft: Draft,
      defaultSignatures = false
    ): Promise<
      Option.Option<{ readonly post: Post; readonly signed: boolean }>
    > => {
      if (created) {
        const saved = await sent(
          `edit ${postId}`,
          postId,
          async (commandId) =>
            await edit({ ...draft, commandId, postId, workspaceId })
        );

        return saved.pipe(Option.map((post) => ({ post, signed: false })));
      }

      let signed = false;

      const written = await sent(
        `create ${postId}`,
        postId,
        async (commandId) =>
          await create({
            ...draft,
            commandId,
            defaultSignatures,
            postId,
            workspaceId,
          }),
        (answer) => {
          ({ signed } = answer.reply);
        }
      );

      return written.pipe(Option.map((post) => ({ post, signed })));
    },
    /**
     * Changes a post with a time and gives it its time again in one
     * command (`RevisePost`), never a draft in between.
     */
    revise: async (
      postId: string,
      draft: Draft,
      when: When,
      queueId: string | null
    ) =>
      await sent(
        `revise ${postId}`,
        postId,
        async (commandId) =>
          await revise({
            ...draft,
            commandId,
            postId,
            queueId,
            when,
            workspaceId,
          })
      ),
    /**
     * Gives a draft its time, moves a post that has one, or, with a
     * queue and `NextSlot`, puts it on the queue's next free slot.
     */
    schedule: async (postId: string, when: When, queueId: string | null) =>
      await sent(
        `schedule ${postId}`,
        postId,
        async (commandId) =>
          await schedule({ commandId, postId, queueId, when, workspaceId })
      ),
    unschedule: async (postId: string) =>
      await sent(
        `unschedule ${postId}`,
        postId,
        async (commandId) =>
          await unschedule({ commandId, postId, workspaceId })
      ),
  };
};
