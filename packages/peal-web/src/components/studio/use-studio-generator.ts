"use client";

import { useAtomSet } from "@effect/atom-react";
import { Cause, Exit, Option } from "effect";
import { useTranslations } from "next-intl";
import {
  maxPromptLength,
  perDay,
} from "peal-domain-assistant/Generation/Brief";
import type {
  Aspect,
  FailureReason,
} from "peal-domain-assistant/Generation/Brief";
import type { ImageAspect } from "peal-domain-assistant/Request/Asks";
import { useRef } from "react";

import {
  askedGenerations,
  requestGeneration,
  videoErrorKey,
} from "#assistant/generations.ts";
import { makeImage, makeVoiceOver } from "#assistant/making.ts";
import { makingFailureKey } from "#components/media/generate-image.tsx";
import { generationFailureOf } from "#components/media/generate-video.tsx";
import type { Media } from "#media/media.ts";
import { oneAfterAnother } from "#review/decision-queue.ts";
import { GenerationFailed } from "#studio/generation-failed.ts";
import { generatedFile, readyFile } from "#studio/library-files.ts";

import type { Generation } from "./studio-engine.ts";

/** The video's shape for the editor's. */
const videoAspects = {
  landscape: "16:9",
  portrait: "9:16",
  square: "1:1",
} as const satisfies Readonly<Record<ImageAspect, Aspect>>;

/**
 * Makes what a clip's prompt asks for, into the library, with the
 * server's image model or the workspace's own providers, and answers the
 * file once it is ready, with its address. A refusal rejects in the
 * reader's words, which the SDK shows beside its Generate button.
 */
export const useStudioGenerator = (workspaceId: string) => {
  const studio = useTranslations("Studio");
  const errors = useTranslations("Assistant.making.errors");
  const videos = useTranslations("Assistant.videos");
  const sendImage = useAtomSet(makeImage, { mode: "promiseExit" });
  const sendVoice = useAtomSet(makeVoiceOver, { mode: "promiseExit" });
  const sendVideo = useAtomSet(requestGeneration, { mode: "promiseExit" });
  const remember = useAtomSet(askedGenerations(workspaceId));
  const waitForJob = useAtomSet(generatedFile, { mode: "promiseExit" });
  const waitForFile = useAtomSet(readyFile, { mode: "promiseExit" });
  // Two clips may ask at once, and a mutation's second call would cut the
  // first off, once paid for.
  const inTurn = useRef(oneAfterAnother());

  /** The file once ready, with its address; a refusal in the reader's words. */
  const ready = async (mediaId: string): Promise<Media> => {
    const exit = await waitForFile({ mediaId, workspaceId });

    if (Exit.isSuccess(exit)) {
      return exit.value;
    }

    throw new Error(studio("notGenerated"));
  };

  const made = async (
    exit: Exit.Exit<{ readonly assetId: string }, unknown>
  ) => {
    if (Exit.isSuccess(exit)) {
      return await ready(exit.value.assetId);
    }

    throw new Error(
      errors(makingFailureKey(exit.cause), { maxLength: maxPromptLength })
    );
  };

  const film = async (prompt: string, aspect: ImageAspect): Promise<Media> => {
    const generationId = crypto.randomUUID();

    const exit = await inTurn.current(
      async () =>
        await sendVideo({
          brief: {
            _tag: "Video",
            aspect: videoAspects[aspect],
            firstFrame: null,
            prompt,
            seconds: null,
          },
          generationId,
          workspaceId,
        })
    );

    if (Exit.isFailure(exit)) {
      const { key } = generationFailureOf(exit.cause);

      throw new Error(
        videos(`errors.${videoErrorKey(key)}`, {
          dailyLimit: perDay,
          maxLength: maxPromptLength,
          resetsAt: "",
        })
      );
    }

    remember((asked) => [{ generationId, kind: "video" }, ...asked]);

    const job = await waitForJob({ generationId, workspaceId });

    if (Exit.isSuccess(job)) {
      return await ready(job.value);
    }

    const reason = Cause.findErrorOption(job.cause).pipe(
      Option.flatMap((failure) =>
        failure instanceof GenerationFailed
          ? Option.some(failure.reason)
          : Option.none()
      ),
      Option.getOrElse((): FailureReason => "interrupted")
    );

    throw new Error(
      videos("failedToast", { reason: videos(`reasons.${reason}`) })
    );
  };

  const make = async (
    { prompt, type }: Generation,
    aspect: ImageAspect
  ): Promise<Media> => {
    if (type === "video") {
      return await film(prompt, aspect);
    }

    if (type === "audio") {
      return await made(
        await inTurn.current(
          async () =>
            await sendVoice({ text: prompt, voice: null, workspaceId })
        )
      );
    }

    return await made(
      await inTurn.current(
        async () => await sendImage({ aspect, prompt, workspaceId })
      )
    );
  };

  return { make };
};
