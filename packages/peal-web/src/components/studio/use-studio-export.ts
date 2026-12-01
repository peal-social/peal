"use client";

import { useAtomSet } from "@effect/atom-react";
import { Exit, Option, Schema } from "effect";
import { useFormatter, useTranslations } from "next-intl";
import { perDay } from "peal-domain-assistant/Generation/Brief";
import {
  editAssetIdsOf,
  editAspectOf,
  maxEditClips,
  maxEditSeconds,
  maxEditTracks,
  withOutputDefaults,
} from "peal-domain-assistant/Generation/Edit";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { toast } from "peal-ui/components/toast";
import { useState, useTransition } from "react";

import { askedGenerations, requestGeneration } from "#assistant/generations.ts";
import { generationFailureOf } from "#components/media/generate-video.tsx";
import type { StudioEdit } from "#studio/edit-document.ts";

// The document as the JSON the model keeps: written out, then read back as
// a JSON object, which drops the fields the SDK leaves undefined.
const asJsonObject = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.JsonObject)
);

type Failure = ReturnType<typeof generationFailureOf>;

/** Sending the editor's document to render, and what came of it. */
export interface StudioExport {
  /** Sends the document; nothing when there is none. */
  readonly exportVideo: (edit: StudioEdit | null) => void;
  readonly failure: Failure | null;
  /** Why it was refused, in the reader's words. */
  readonly failureText: (failure: Failure) => string;
  /** The refusal is the assistant settings' to fix: no Shotstack chosen for slide videos. */
  readonly settingsRefused: boolean;
  readonly sending: boolean;
}

/**
 * Renders the editor's document as a slideshow of the assistant model's
 * (`RequestGeneration` with the whole edit), with the workspace's own
 * Shotstack account: the model checks the edit and every file it names
 * before anything is asked; a job on its way is toasted, and followed with
 * the others this tab asked for.
 */
export const useStudioExport = (workspaceId: string): StudioExport => {
  const t = useTranslations("Studio");
  const slideshows = useTranslations("Assistant.slideshows");
  const format = useFormatter();
  const send = useAtomSet(requestGeneration, { mode: "promiseExit" });
  const remember = useAtomSet(askedGenerations(workspaceId));
  const [failure, setFailure] = useState<Failure | null>(null);
  const [sending, startSending] = useTransition();

  const exportVideo = (document: StudioEdit | null) => {
    const read =
      document === null
        ? Option.none()
        : asJsonObject(JSON.stringify(document));

    if (Option.isNone(read)) {
      return;
    }

    const edit = withOutputDefaults(read.value);
    const generationId = crypto.randomUUID();

    setFailure(null);
    startSending(async () => {
      const exit = await send({
        brief: {
          _tag: "Slideshow",
          aspect: editAspectOf(edit),
          plan: {
            _tag: "Edit",
            assetIds: editAssetIdsOf(edit).map((id) => MediaAssetId.make(id)),
            edit,
          },
        },
        generationId,
        workspaceId,
      });

      if (Exit.isSuccess(exit)) {
        remember((asked) => [{ generationId, kind: "slideshow" }, ...asked]);
        toast.success(t("exportedToast"));

        return;
      }

      setFailure(generationFailureOf(exit.cause));
    });
  };

  const failureText = (shown: Failure) =>
    slideshows(`errors.${shown.key === "empty" ? "generic" : shown.key}`, {
      dailyLimit: perDay,
      maxClips: maxEditClips,
      maxSeconds: maxEditSeconds,
      maxTracks: maxEditTracks,
      resetsAt:
        shown.resetsAt === null
          ? ""
          : format.dateTime(shown.resetsAt, {
              dateStyle: "medium",
              timeStyle: "short",
            }),
    });

  return {
    exportVideo,
    failure,
    failureText,
    sending,
    settingsRefused: failure?.key === "unavailable",
  };
};
