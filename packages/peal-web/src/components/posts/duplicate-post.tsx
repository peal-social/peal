"use client";

import { useAtomSet } from "@effect/atom-react";
import { Cause, Effect, Exit, Option, Schema } from "effect";
import { Reactivity } from "effect/reactivity";
import { useTranslations } from "next-intl";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Button } from "peal-ui/components/button";
import { toast } from "peal-ui/components/toast";
import { useTransition } from "react";

import { domainRuntime, sendOnce } from "#api/atoms.ts";
import { inWorkspace, PublishingApi } from "#api/domain.ts";
import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";
import { useRouter } from "#i18n/navigation.ts";
import { duplicateFailureOf, mayDuplicate } from "#posts/duplicate.ts";
import type { Permission } from "#posts/shapes.ts";
import { postsChanged } from "#publishing/atoms.ts";
import { readTagIds, tagPost } from "#tags/atoms.ts";

/** Makes a draft of a post under the caller's id: the model's `CopyPost`. */
const copyPost = domainRuntime.fn(
  (input: {
    readonly workspaceId: string;
    readonly fromPostId: string;
    readonly postId: string;
  }) =>
    PublishingApi.Client.pipe(
      Effect.flatMap((publishing) =>
        sendOnce((commandId) =>
          publishing.CopyPost(
            {
              fromPostId: PostId.make(input.fromPostId),
              postId: PostId.make(input.postId),
              workspaceId: WorkspaceId.make(input.workspaceId),
            },
            {
              ...inWorkspace(input.workspaceId),
              commandId,
              consistency: "strong",
            }
          )
        )
      )
    ).pipe(Reactivity.mutation(postsChanged(input.workspaceId)))
);

const Tagged = Schema.Struct({ _tag: Schema.String });

const decodeTagged = Schema.decodeUnknownOption(Tagged);

// The refusal's tag a failed copy carries, if any.
const tagOf = (exit: Exit.Exit<unknown, unknown>): string | undefined =>
  Exit.isFailure(exit)
    ? decodeTagged(
        Option.getOrUndefined(Cause.findErrorOption(exit.cause))
      ).pipe(
        Option.map(({ _tag }) => _tag),
        Option.getOrUndefined
      )
    : undefined;

interface DuplicatePostProps {
  /** Whether something else runs on the page, which the copy waits for. */
  readonly disabled?: boolean;
  readonly permissions: readonly Permission[];
  /** The post to copy; nothing shows for one not saved yet. */
  readonly postId: string | undefined;
  readonly workspaceId: string;
}

/**
 * Copies a post into a new draft and opens it, saying so in a toast, or
 * why it could not: what the button and the command menu both do. The
 * model's copy says what the post says, on the channels it still goes or
 * went to, with their options, and has no time; the page then files it
 * under the post's tags, as the copy takes none.
 */
export const useDuplicatePost = (
  workspaceId: string
): ((postId: string) => Promise<void>) => {
  const t = useTranslations("Posts.Duplicate");
  const router = useRouter();
  const workspaceHref = useWorkspaceHref();
  const copy = useAtomSet(copyPost, { mode: "promiseExit" });
  const file = useAtomSet(tagPost, { mode: "promiseExit" });
  const readTags = useAtomSet(readTagIds, { mode: "promiseExit" });

  // Writes the copy, then files it under the post's tags.
  const copied = async (
    postId: string
  ): Promise<Exit.Exit<string, unknown>> => {
    const copyId = globalThis.crypto.randomUUID();

    const written = await copy({
      fromPostId: postId,
      postId: copyId,
      workspaceId,
    });

    if (Exit.isFailure(written)) {
      return Exit.failCause(written.cause);
    }

    const tags = await readTags({ postId, workspaceId });
    const tagIds = Exit.isSuccess(tags) ? tags.value : [];

    if (tagIds.length > 0) {
      await file({ postId: copyId, tagIds, workspaceId });
    }

    return Exit.succeed(copyId);
  };

  return async (postId) => {
    const exit = await copied(postId);

    if (Exit.isSuccess(exit)) {
      toast.success(t("done"));
      // The composer, on the new draft.
      router.push(workspaceHref(workspaceId, `/posts/${exit.value}`));

      return;
    }

    toast.error(t("failed", { reason: duplicateFailureOf(tagOf(exit)) }));
  };
};

export const DuplicatePost = ({
  disabled = false,
  permissions,
  postId,
  workspaceId,
}: DuplicatePostProps) => {
  const t = useTranslations("Posts.Duplicate");
  const duplicate = useDuplicatePost(workspaceId);
  const [isCopying, startCopy] = useTransition();

  if (postId === undefined || !mayDuplicate(permissions)) {
    return null;
  }

  const handleDuplicate = () => {
    startCopy(async () => {
      await duplicate(postId);
    });
  };

  return (
    <Button
      variant="outline"
      disabled={disabled || isCopying}
      focusableWhenDisabled
      onClick={handleDuplicate}
    >
      {isCopying ? t("working") : t("open")}
    </Button>
  );
};
