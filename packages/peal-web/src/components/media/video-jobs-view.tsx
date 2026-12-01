"use client";

import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import { toast } from "peal-ui/components/toast";
import { useEffect, useRef } from "react";

import {
  askedGenerations,
  generationProgress,
  progressKey,
} from "#assistant/generations.ts";
import type { Asked } from "#assistant/generations.ts";
import { libraryChanged } from "#media/atoms.ts";

const namespaceOf = (kind: Asked["kind"]) =>
  kind === "video"
    ? ("Assistant.videos" as const)
    : ("Assistant.slideshows" as const);

/** One generation on its way: where it stands, followed live, and a toast once it ended. */
const GenerationRow = ({
  asked,
  workspaceId,
}: {
  readonly asked: Asked;
  readonly workspaceId: string;
}) => {
  const t = useTranslations(namespaceOf(asked.kind));

  const progress = useAtomValue(
    generationProgress(progressKey(workspaceId, asked.generationId))
  );

  const refresh = useAtomSet(libraryChanged);
  const told = useRef(false);
  const state = AsyncResult.isSuccess(progress) ? progress.value : null;

  useEffect(() => {
    if (state?.status !== "ended" || told.current) {
      return;
    }

    told.current = true;

    if (state.ending?._tag === "Succeeded") {
      toast.success(t("doneToast"));
      refresh(workspaceId);
    } else if (state.ending?._tag === "Failed") {
      toast.error(
        t("failedToast", { reason: t(`reasons.${state.ending.reason}`) })
      );
    }
  }, [refresh, state, t, workspaceId]);

  if (state === null || state.status === "ended" || state.status === "absent") {
    return null;
  }

  return (
    <li className="text-sm" aria-busy="true">
      {t("state", { status: state.status })}
    </li>
  );
};

/**
 * The videos and slide videos this tab asked for, while each is on its
 * way, each followed live through the assistant model's `Progress`; a toast
 * says how each ended, a failure with its reason, the new file landing in
 * the library.
 */
export const GenerationJobs = ({
  workspaceId,
}: {
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Assistant.videos");
  const asked = useAtomValue(askedGenerations(workspaceId));

  return asked.length === 0 ? null : (
    <section aria-label={t("jobs")} className="flex flex-col gap-2">
      <ul className="flex flex-col gap-1">
        {asked.map((each) => (
          <GenerationRow
            key={each.generationId}
            asked={each}
            workspaceId={workspaceId}
          />
        ))}
      </ul>
    </section>
  );
};
