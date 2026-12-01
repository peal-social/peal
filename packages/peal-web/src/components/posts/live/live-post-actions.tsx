"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Cause, DateTime, Effect, Exit, Option, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { useNow, useTranslations } from "next-intl";
import { ChangeRefusal } from "peal-domain-publishing/Change/Change";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { toast } from "peal-ui/components/toast";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";

import { domainRuntime, newCommandId, sendOnce } from "#api/atoms.ts";
import { inWorkspace, PublishingApi } from "#api/domain.ts";
import {
  LivePostEditView,
  useEditFailureText,
} from "#components/posts/live/live-post-edit-views.tsx";
import type { EditFailure } from "#components/posts/live/live-post-edit-views.tsx";
import {
  LivePostView,
  useUnpublishFailureText,
} from "#components/posts/live/live-post-views.tsx";
import type { UnpublishFailure } from "#components/posts/live/live-post-views.tsx";
import { useRefreshWhileVisible } from "#notices/use-refresh-while-visible.ts";
import {
  abilitiesAtom,
  abilitiesKey,
  abilityOf,
  liveAbilityOf,
} from "#posts/abilities.ts";
import {
  changesOf,
  deletionWindowOf,
  deletionWindowPassed,
  editStateOf,
  endedSince,
  isRemoving,
  liveStateOf,
  partTextOn,
} from "#posts/live-post.ts";
import type { LiveAbility, LivePostChange } from "#posts/live-post.ts";
import type { PostContent, PostTarget, SocialChannel } from "#posts/shapes.ts";
import { postAtom, postKey, postsChanged } from "#publishing/atoms.ts";

// While a removal runs, how often the page asks how it is going.
const refreshEvery = 5000;

const Refused = Schema.Struct({
  _tag: Schema.String,
  reason: Schema.optional(Schema.Unknown),
});

const decodeRefused = Schema.decodeUnknownOption(Refused);

const isRefusal = Schema.is(ChangeRefusal);

// The refusal a failed command carries, if any.
const failureOf = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit)
    ? decodeRefused(Option.getOrUndefined(Cause.findErrorOption(exit.cause)))
    : Option.none();

// Why the request did not go, from the model's refusal.
const failureFrom = (
  failure: Option.Option<{ readonly _tag: string; readonly reason?: unknown }>
): UnpublishFailure =>
  Option.match(failure, {
    onNone: () => "other",
    onSome: ({ _tag, reason }) => {
      if (_tag === "MissingPermission") {
        return "forbidden";
      }

      return _tag === "NotChangeable" && isRefusal(reason) ? reason : "other";
    },
  });

// Why an edit did not go: a text the platform would refuse, or else as an
// unpublish's.
const editFailureFrom = (
  failure: Option.Option<{ readonly _tag: string; readonly reason?: unknown }>
): EditFailure =>
  Option.exists(failure, ({ _tag }) => _tag === "ContentRejected")
    ? "invalid"
    : failureFrom(failure);

// Until the model answers what the platform lets Peal do, nothing is offered.
const unknownAbility = Option.none<LiveAbility>();

interface OnTarget {
  readonly workspaceId: string;
  readonly postId: string;
  readonly targetId: string;
}

/** Deletes a post from one platform, every part of it. */
const unpublishTarget = domainRuntime.fn((input: OnTarget) =>
  PublishingApi.Client.pipe(
    Effect.flatMap((publishing) =>
      sendOnce(
        (commandId) =>
          publishing.UnpublishTarget(
            {
              postId: PostId.make(input.postId),
              targetId: PostTargetId.make(input.targetId),
            },
            {
              ...inWorkspace(input.workspaceId),
              commandId,
              consistency: "strong",
            }
          ),
        newCommandId()
      )
    )
  ).pipe(Reactivity.mutation(postsChanged(input.workspaceId)))
);

/** Replaces the text of one live part on one platform. */
const editTarget = domainRuntime.fn(
  (input: OnTarget & { readonly part: number; readonly text: string }) =>
    PublishingApi.Client.pipe(
      Effect.flatMap((publishing) =>
        sendOnce((commandId) =>
          publishing.EditTarget(
            {
              part: input.part,
              postId: PostId.make(input.postId),
              targetId: PostTargetId.make(input.targetId),
              text: input.text,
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

/**
 * Unpublishing and editing a published post on one channel, for a member
 * with post:publish: each action, unpublishing behind its confirmation,
 * then how the change goes, read again while it runs.
 */
export const LivePostActions = ({
  channel,
  channelName,
  content,
  postId,
  target,
  workspaceId,
}: {
  readonly channel: SocialChannel | undefined;
  readonly channelName: string;
  /** What the post says, whose text on the channel an edit starts from. */
  readonly content: PostContent;
  readonly postId: string;
  readonly target: PostTarget;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Posts.Live");
  const tPosts = useTranslations("Posts");
  // Read again each minute, so a deletion window closes on an open page.
  const now = useNow({ updateInterval: 60_000 });
  const failureText = useUnpublishFailureText();
  const editFailureText = useEditFailureText();
  const refreshPost = useAtomRefresh(postAtom(postKey(workspaceId, postId)));
  const unpublish = useAtomSet(unpublishTarget, { mode: "promiseExit" });
  const edit = useAtomSet(editTarget, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const [, startTransition] = useTransition();

  // The target's change, as the post's live read holds it.
  const listed = changesOf(target.target);
  const removing = isRemoving(listed);

  // Once a change ends, the post says something new (an edit's text, the
  // channel removed): read it again, so an editor opens on the new text.
  const lastListed = useRef(Option.none<readonly LivePostChange[]>());

  useEffect(() => {
    if (endedSince(lastListed.current, listed, target.id)) {
      refreshPost();
    }

    lastListed.current = Option.some(listed);
  }, [listed, refreshPost, target.id]);

  // While a change runs, the post is read again: its live read may be
  // refused (MIGRATION.md).
  const refresh = useCallback(() => {
    if (removing) {
      refreshPost();
    }
  }, [refreshPost, removing]);

  useRefreshWhileVisible(refresh, refreshEvery);

  // What the channel's platform lets Peal change on a live post (`Abilities`).
  const abilities = useAtomValue(
    abilitiesAtom(abilitiesKey(workspaceId, [target.channelId]))
  );

  const ability = AsyncResult.isSuccess(abilities)
    ? liveAbilityOf(abilityOf(abilities.value, target.channelId))
    : unknownAbility;

  const platform =
    channel === undefined
      ? tPosts("disconnectedChannel")
      : tPosts("platform", { platform: channel.platform });

  const onUnpublish = () => {
    setBusy(true);
    startTransition(async () => {
      const exit = await unpublish({
        postId,
        targetId: target.id,
        workspaceId,
      });

      setBusy(false);

      if (Exit.isFailure(exit)) {
        toast.error(failureText(failureFrom(failureOf(exit))));

        return;
      }

      toast.success(t("requested", { channel: channelName }));
    });
  };

  const onSave = (part: number, text: string) => {
    setBusy(true);
    startTransition(async () => {
      const exit = await edit({
        part,
        postId,
        targetId: target.id,
        text,
        workspaceId,
      });

      setBusy(false);

      if (Exit.isFailure(exit)) {
        toast.error(editFailureText(editFailureFrom(failureOf(exit))));

        return;
      }

      toast.success(t("editRequested", { channel: channelName }));
    });
  };

  const texts = Array.from({ length: target.parts.count }, (_none, part) =>
    partTextOn(content, part, target.channelId)
  );

  return (
    <div className="flex flex-col gap-2">
      {channel === undefined ? null : (
        <LivePostEditView
          busy={busy}
          channelName={channelName}
          editedAt={
            target.editedAt === null ? null : DateTime.toDate(target.editedAt)
          }
          options={target.options ?? undefined}
          platform={platform}
          platformId={channel.platform}
          state={editStateOf(target, listed, ability)}
          texts={texts}
          onSave={onSave}
        />
      )}
      <LivePostView
        busy={busy}
        channelName={channelName}
        deletesWithinHours={
          channel === undefined ? undefined : deletionWindowOf(channel.platform)
        }
        platform={platform}
        state={liveStateOf(
          target,
          listed,
          ability,
          channel !== undefined &&
            deletionWindowPassed(target, channel.platform, now)
        )}
        onUnpublish={onUnpublish}
      />
    </div>
  );
};
