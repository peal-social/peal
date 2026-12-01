"use client";

import { DateTime } from "effect";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import type { Queue } from "#queues/slots.ts";

/** Where moving a queue's waiting posts onto its times stands. */
export type ReshuffleState =
  | { readonly _tag: "done"; readonly moved: number; readonly waiting: number }
  | { readonly _tag: "failed" }
  | { readonly _tag: "moving" }
  | { readonly _tag: "offered" };

/** How many posts wait in the queue: those holding one of its times after `now`. */
export const waitingIn = (queue: Queue, now: DateTime.Utc): number =>
  queue.held.filter(({ at }) => DateTime.isGreaterThan(at, now)).length;

/**
 * The offer, once a queue's times changed while posts wait in it, to move
 * them onto its new times (`ReshuffleQueue`): how many wait, the button
 * that asks to confirm (`action`), and how many the move moved once it is
 * done. The others were on their times already; the model moves each post
 * just after it answers.
 */
export const QueueReshuffleView = ({
  action,
  count,
  state,
}: {
  readonly action: ReactNode;
  readonly count: number;
  readonly state: ReshuffleState;
}) => {
  const t = useTranslations("Queues.reshuffle");

  return (
    <div className="flex flex-col gap-2 rounded-md border p-3 text-sm">
      <p>{t("waiting", { count, more: "false" })}</p>
      <output className="flex flex-col gap-1">
        {state._tag === "done" ? (
          <p>
            {t("result", {
              moved: state.moved,
              remaining: 0,
              unchanged: Math.max(0, state.waiting - state.moved),
            })}
          </p>
        ) : null}
        {state._tag === "failed" ? <p>{t("failed")}</p> : null}
      </output>
      <div>{action}</div>
    </div>
  );
};
