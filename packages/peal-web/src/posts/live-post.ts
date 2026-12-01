import { DateTime, Option } from "effect";
import type { ChangeRefusal } from "peal-domain-publishing/Change/Change";
import type { Target } from "peal-domain-publishing/Post/Target";

import type { Platform, Post, PostContent, PostTarget } from "#posts/shapes.ts";

/**
 * Why a platform does not let Peal change a live post, where Peal knows it
 * before asking; the model reads none yet, so a change is asked and ends
 * with the platform's code.
 */
export type LivePostBlocker = string;

/** Why the model refuses a change, and the reasons the catalogue words besides. */
export type LivePostRefusal =
  | ChangeRefusal
  | "notSupported"
  | "channelUnavailable"
  | "deletionWindowPassed";

/** A change asked of a live target, as its page follows it. */
export interface LivePostChange {
  readonly id: string;
  readonly targetId: string;
  readonly kind: "unpublish" | "edit";
  readonly status: "pending" | "done" | "failed";
  readonly code: string | null;
}

/** What a platform lets Peal do with a live post. */
export interface LiveAbility {
  readonly unpublish: boolean;
  readonly edit: boolean;
  readonly unpublishBlockedBy?: LivePostBlocker | null;
  readonly editBlockedBy?: LivePostBlocker | null;
}

/**
 * The changes asked of a target that the model keeps: its last one. An
 * earlier change ended before it, so the last says where things stand.
 */
export const changesOf = (target: Target): readonly LivePostChange[] =>
  target.change === undefined
    ? []
    : [
        {
          code: target.change.failureCode,
          id: target.change.changeId,
          kind: target.change.kind,
          status: target.change.status,
          targetId: target.targetId,
        },
      ];

/**
 * Where a channel of a post stands for a member who may remove it from
 * the platform:
 *
 * - `none`: nothing to offer, as it is not live there.
 * - `removed`: Peal deleted it from the platform.
 * - `removing`: a removal is pending.
 * - `editing`: an edit of its text is pending: neither is offered.
 * - `failed`: the last removal gave up (`code`); asking again deletes what
 *   is left.
 * - `offered`: it can be removed.
 * - `blocked`: the platform does not let Peal (`by` says why).
 * - `windowPassed`: the platform deletes a post only for a time after it
 *   went out, and that time has passed: it is deleted there.
 */
export type LiveState =
  | { readonly _tag: "none" }
  | { readonly _tag: "removed" }
  | { readonly _tag: "removing" }
  | { readonly _tag: "editing" }
  | { readonly _tag: "failed"; readonly code: string | null }
  | { readonly _tag: "offered" }
  | { readonly _tag: "blocked"; readonly by: LivePostBlocker | null }
  | { readonly _tag: "windowPassed" };

/**
 * Where an edit of a channel's text stands for a member who may make it:
 *
 * - `none`: nothing to offer, as it is not live there, or was removed.
 * - `busy`: another change of it (a removal) is pending.
 * - `editing`: an edit is pending.
 * - `failed`: the last edit gave up (`code`); Peal kept the earlier text,
 *   which the platform most likely shows too.
 * - `offered`: it can be edited.
 * - `blocked`: the platform does not let Peal (`by` says why).
 */
export type EditState =
  | { readonly _tag: "none" }
  | { readonly _tag: "busy" }
  | { readonly _tag: "editing" }
  | { readonly _tag: "failed"; readonly code: string | null }
  | { readonly _tag: "offered" }
  | { readonly _tag: "blocked"; readonly by: LivePostBlocker | null };

/** The latest change asked of the target, if any. */
export const latestChangeOf = (
  changes: readonly LivePostChange[],
  targetId: string
): Option.Option<LivePostChange> =>
  Option.fromUndefinedOr(
    changes
      .filter((change) => change.targetId === targetId)
      .toSorted((a, b) => b.id.localeCompare(a.id))[0]
  );

/**
 * Where the target stands, from its status, the changes asked of it and
 * what its platform lets Peal do (`livePost` of its capabilities, none
 * while they are not read), and whether its platform's deletion window
 * has passed (`deletionWindowPassed`).
 */
export const liveStateOf = (
  target: PostTarget,
  changes: readonly LivePostChange[],
  ability: Option.Option<LiveAbility>,
  windowPassed = false
): LiveState => {
  if (target.status !== "published") {
    return { _tag: "none" };
  }

  if (target.removedAt !== null) {
    return { _tag: "removed" };
  }

  const latest = latestChangeOf(changes, target.id);

  if (Option.exists(latest, ({ status }) => status === "pending")) {
    return Option.exists(latest, ({ kind }) => kind === "edit")
      ? { _tag: "editing" }
      : { _tag: "removing" };
  }

  if (Option.isNone(ability)) {
    return { _tag: "none" };
  }

  if (!ability.value.unpublish) {
    return { _tag: "blocked", by: ability.value.unpublishBlockedBy ?? null };
  }

  // The server would refuse it: nothing to ask again.
  if (windowPassed) {
    return { _tag: "windowPassed" };
  }

  // A failed edit leaves the post as it was, and removal offered.
  return Option.match(
    latest.pipe(
      Option.filter(
        ({ kind, status }) => status === "failed" && kind === "unpublish"
      )
    ),
    {
      onNone: (): LiveState => ({ _tag: "offered" }),
      onSome: ({ code }): LiveState => ({ _tag: "failed", code }),
    }
  );
};

/**
 * Where an edit of the target's text stands, from its status, the changes
 * asked of it and what its platform lets Peal do (`livePost`, none while
 * the capabilities are not read).
 */
export const editStateOf = (
  target: PostTarget,
  changes: readonly LivePostChange[],
  ability: Option.Option<LiveAbility>
): EditState => {
  if (target.status !== "published" || target.removedAt !== null) {
    return { _tag: "none" };
  }

  const latest = latestChangeOf(changes, target.id);

  if (Option.exists(latest, ({ status }) => status === "pending")) {
    return Option.exists(latest, ({ kind }) => kind === "edit")
      ? { _tag: "editing" }
      : { _tag: "busy" };
  }

  if (Option.isNone(ability)) {
    return { _tag: "none" };
  }

  if (!ability.value.edit) {
    return { _tag: "blocked", by: ability.value.editBlockedBy ?? null };
  }

  return Option.match(
    latest.pipe(
      Option.filter(
        ({ kind, status }) => status === "failed" && kind === "edit"
      )
    ),
    {
      onNone: (): EditState => ({ _tag: "offered" }),
      onSome: ({ code }): EditState => ({ _tag: "failed", code }),
    }
  );
};

/**
 * The text of the post's part at `part` (from 0) on a channel: its own
 * there, or the part's; empty for a part the post does not have.
 */
export const partTextOn = (
  content: Pick<PostContent, "followUps" | "overrides" | "text">,
  part: number,
  channelId: string
): string => {
  const chosen = part === 0 ? content : (content.followUps ?? []).at(part - 1);

  if (chosen === undefined) {
    return "";
  }

  return (
    chosen.overrides.find((override) => override.channelId === channelId)
      ?.text ?? chosen.text
  );
};

/** Whether a removal of the post is still going, so the page reads again. */
export const isRemoving = (changes: readonly LivePostChange[]): boolean =>
  changes.some(({ status }) => status === "pending");

/**
 * Whether a change of the target `targetId` ended between two reads of the
 * post's changes: one pending before and no longer, or one that ended
 * before the page ever saw it pending (absent from the read before). None
 * before the first read (`before` none). The post then says something new
 * (an edit's text, a removal), so the page reads it again, once for the
 * channel whose change it is.
 */
export const endedSince = (
  before: Option.Option<readonly LivePostChange[]>,
  now: readonly LivePostChange[],
  targetId: string
): boolean =>
  Option.match(before, {
    onNone: () => false,
    onSome: (earlier) => {
      const pending = new Set(
        earlier.flatMap(({ id, status }) => (status === "pending" ? [id] : []))
      );

      const seen = new Set(earlier.map(({ id }) => id));

      return now.some(
        (change) =>
          change.targetId === targetId &&
          change.status !== "pending" &&
          (pending.has(change.id) || !seen.has(change.id))
      );
    },
  });

/**
 * Whether Peal removed the post from every channel it went live on: the
 * calendar shows it dimmed.
 */
export const isRemovedEverywhere = (post: Pick<Post, "targets">): boolean => {
  const live = post.targets.filter(({ status }) => status === "published");

  return live.length > 0 && live.every(({ removedAt }) => removedAt !== null);
};

/**
 * How long after it was sent a platform deletes a post, in hours, where
 * it limits that: Telegram's "A message can only be deleted if it was sent
 * less than 48 hours ago" (core.telegram.org/bots/api, deleteMessage).
 */
export const deletionWindowOf = (platform: Platform): number | undefined =>
  platform === "telegram" ? 48 : undefined;

/**
 * Whether the platform's deletion window has passed at `now` for any live
 * part of the target, each from when it went out (the target's own time
 * for one that lists none), as the server judges it before it refuses the
 * removal (`deletionWindowPassed`).
 */
export const deletionWindowPassed = (
  target: PostTarget,
  platform: Platform,
  now: Date
): boolean => {
  const hours = deletionWindowOf(platform);

  if (hours === undefined) {
    return false;
  }

  const sent =
    target.parts.live.length > 0
      ? target.parts.live.map(({ publishedAt }) => publishedAt)
      : [target.publishedAt].filter((at) => at !== null);

  return sent.some(
    (at) => now.getTime() > DateTime.toEpochMillis(at) + hours * 3_600_000
  );
};
