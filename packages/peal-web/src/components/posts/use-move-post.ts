"use client";

import { useAtomSet } from "@effect/atom-react";
import { Cause, DateTime, Exit, Option, Predicate, Schema } from "effect";
import { useFormatter, useTranslations } from "next-intl";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { toast } from "peal-ui/components/toast";

import { useOfferUndo } from "#components/undo.tsx";
import { useTimeOptions } from "#i18n/hour-cycle.ts";
import { schedulePost } from "#publishing/atoms.ts";

/** A scheduled post to move, and where it is now. */
export interface PostMove {
  readonly postId: string;
  /** Where it goes. */
  readonly at: DateTime.Utc;
  /** Where it is, which Undo moves it back to. */
  readonly from: DateTime.Utc;
  /** The zone its schedule is kept in. */
  readonly scheduleZone: string;
}

const decodeZone = Schema.decodeUnknownOption(TimeZone);

// The tag of what the model refused, if it refused.
const refusedTag = (exit: Exit.Exit<unknown, unknown>): string | null =>
  Exit.isFailure(exit)
    ? Option.match(Cause.findErrorOption(exit.cause), {
        onNone: () => null,
        onSome: (failure) =>
          Predicate.hasProperty(failure, "_tag") &&
          Predicate.isString(failure._tag)
            ? failure._tag
            : null,
      })
    : null;

/**
 * Moves a scheduled post, as the calendar's drag does: a toast says where
 * it went, with Undo (and ⌘Z), which moves it back; a refusal says why.
 * A post moved by hand leaves the queue whose time it held, as the model
 * frees a queue's slot for a time chosen by hand. Times read in
 * `timeZone`, the reader's.
 */
export const useMovePost = (
  workspaceId: string,
  timeZone: string
): ((move: PostMove) => Promise<void>) => {
  const t = useTranslations("Posts.Calendar");
  const billing = useTranslations("Billing");
  const format = useFormatter();
  const timeOptions = useTimeOptions();
  const schedule = useAtomSet(schedulePost, { mode: "promiseExit" });
  const offerUndo = useOfferUndo();

  const shownAt = (at: DateTime.DateTime) =>
    format.dateTime(DateTime.toDate(at), {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
      ...timeOptions,
    });

  const refusal = (exit: Exit.Exit<unknown, unknown>): string => {
    const tag = refusedTag(exit);

    if (tag === "ScheduleInPast") {
      return t("moveInPast");
    }

    if (tag === "PlanLimitReached") {
      return billing("limitReached", { limit: "scheduledPosts" });
    }

    return tag === "MissingPermission" ? t("moveForbidden") : t("moveFailed");
  };

  // `undoable` is false for the move back itself, which offers nothing more.
  const moveTo = async (
    { at, from, postId, scheduleZone }: PostMove,
    undoable: boolean
  ): Promise<void> => {
    const zone = decodeZone(scheduleZone);

    if (Option.isNone(zone)) {
      toast.error(t("moveFailed"));

      return;
    }

    const exit = await schedule({
      postId,
      when: { _tag: "Instant", at, timeZone: zone.value },
      workspaceId,
    });

    if (Exit.isFailure(exit)) {
      toast.error(refusal(exit));

      return;
    }

    if (!undoable) {
      toast.success(t("movedBack", { at: shownAt(at) }));

      return;
    }

    offerUndo({
      message: t("moved", { at: shownAt(at) }),
      undo: async () => {
        await moveTo({ at: from, from: at, postId, scheduleZone }, false);
      },
    });
  };

  return async (move) => {
    await moveTo(move, true);
  };
};
