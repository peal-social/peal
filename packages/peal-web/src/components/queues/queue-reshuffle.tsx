"use client";

import { useAtomSet } from "@effect/atom-react";
import { DateTime, Exit } from "effect";
import { useTranslations } from "next-intl";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "peal-ui/components/alert-dialog";
import { Button } from "peal-ui/components/button";
import { useState, useTransition } from "react";

import { reshuffleQueue } from "#queues/atoms.ts";
import type { Queue } from "#queues/slots.ts";

import { QueueReshuffleView, waitingIn } from "./queue-reshuffle-view.tsx";
import type { ReshuffleState } from "./queue-reshuffle-view.tsx";

/**
 * Offers, once a queue's times changed, to move the posts that wait in it
 * onto its new times (the publishing model's `ReshuffleQueue`), after a
 * confirmation that says posts moved by hand move too. Nothing shows
 * while none waits.
 */
export const QueueReshuffle = ({
  queue,
  workspaceId,
}: {
  readonly queue: Queue;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Queues.reshuffle");
  const settings = useTranslations("Settings");
  const reshuffle = useAtomSet(reshuffleQueue, { mode: "promiseExit" });
  const [state, setState] = useState<ReshuffleState>({ _tag: "offered" });
  const [isMoving, startMoving] = useTransition();
  const count = waitingIn(queue, DateTime.nowUnsafe());

  if (count === 0 && state._tag === "offered") {
    return null;
  }

  const handleMove = () => {
    setState({ _tag: "moving" });
    startMoving(async () => {
      const exit = await reshuffle({ queueId: queue.id, workspaceId });

      setState(
        Exit.isSuccess(exit)
          ? { _tag: "done", moved: exit.value.reply.moved, waiting: count }
          : { _tag: "failed" }
      );
    });
  };

  const action = (
    <AlertDialog>
      <AlertDialogTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            disabled={isMoving}
            focusableWhenDisabled
          />
        }
      >
        {isMoving ? t("moving") : t("action")}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("confirmTitle")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("confirmDescription")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{settings("cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={handleMove}>
            {t("confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return <QueueReshuffleView action={action} count={count} state={state} />;
};
