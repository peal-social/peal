"use client";

import { useAtomSet } from "@effect/atom-react";
import { Exit } from "effect";
import { CaptionsIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { maxDescriptionLength } from "peal-domain-assistant/Request/Asks";
import { Alert, AlertTitle } from "peal-ui/components/alert";
import { Button } from "peal-ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "peal-ui/components/dialog";
import { toast } from "peal-ui/components/toast";
import { useState, useTransition } from "react";

import { transcribe } from "#assistant/making.ts";
import type { MakingKey, Transcript } from "#assistant/making.ts";
import { describeUpload } from "#media/atoms.ts";

import { makingFailureKey } from "./generate-image.tsx";

/**
 * "Transcribe": the workspace's own transcription provider writes what is
 * said in an audio or video file of the library. The transcript shows
 * with Copy and, for members with media:upload, Use as description,
 * which saves it as the file's description when it fits one. Render it
 * only for members with assistant:use and media:read, on an audio or a
 * video file.
 */
export const TranscribeMedia = ({
  canDescribe,
  mediaId,
  name,
  workspaceId,
}: {
  readonly canDescribe: boolean;
  readonly mediaId: string;
  readonly name: string;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Assistant.audio");
  const errors = useTranslations("Assistant.making.errors");
  const run = useAtomSet(transcribe, { mode: "promiseExit" });

  const describe = useAtomSet(describeUpload(`transcript:${mediaId}`), {
    mode: "promiseExit",
  });

  const [open, setOpen] = useState(false);
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [failure, setFailure] = useState<MakingKey | null>(null);
  const [busy, startTransition] = useTransition();

  const fits =
    transcript !== null && transcript.text.length <= maxDescriptionLength;

  const start = () => {
    setFailure(null);
    startTransition(async () => {
      const exit = await run({
        mediaId,
        saveAsDescription: false,
        workspaceId,
      });

      if (Exit.isSuccess(exit)) {
        setTranscript(exit.value);

        return;
      }

      setFailure(makingFailureKey(exit.cause));
    });
  };

  const copy = () => {
    if (transcript !== null) {
      navigator.clipboard
        .writeText(transcript.text)
        .then(() => toast.success(t("copiedToast")))
        .catch(() => toast.error(t("copyFailed")));
    }
  };

  const useAsDescription = () => {
    if (transcript !== null) {
      startTransition(async () => {
        const exit = await describe({
          altText: transcript.text,
          mediaId,
          workspaceId,
        });

        if (Exit.isSuccess(exit)) {
          toast.success(t("describedToast"));
        } else {
          toast.error(t("describeFailed"));
        }
      });
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) {
          setOpen(next);
          setFailure(null);
        }
      }}
    >
      <DialogTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            aria-label={t("transcribeLabel", { name })}
          />
        }
      >
        <CaptionsIcon aria-hidden data-icon="inline-start" />
        {t("transcribe")}
      </DialogTrigger>
      <DialogContent closeLabel={t("close")}>
        <DialogHeader>
          <DialogTitle>{t("transcribeTitle")}</DialogTitle>
          <DialogDescription>
            {t("transcribeDescription", { name })}
          </DialogDescription>
        </DialogHeader>
        <div aria-live="polite" className="flex flex-col gap-2">
          {busy && transcript === null ? (
            <p className="text-sm" aria-busy="true">
              {t("transcribing")}
            </p>
          ) : null}
          {transcript === null ? null : (
            <section
              className="flex flex-col gap-2"
              aria-label={t("transcript")}
            >
              <p
                className="max-h-64 overflow-y-auto text-sm whitespace-pre-wrap"
                dir="auto"
              >
                {transcript.text}
              </p>
              {canDescribe && !fits ? (
                <p className="text-muted-foreground text-xs">
                  {t("tooLongForDescription", {
                    maxLength: maxDescriptionLength,
                  })}
                </p>
              ) : null}
            </section>
          )}
          {failure === null ? null : (
            <Alert variant="destructive">
              <AlertTitle>
                {errors(failure, { maxLength: maxDescriptionLength })}
              </AlertTitle>
            </Alert>
          )}
        </div>
        <DialogFooter>
          {transcript === null ? (
            <Button type="button" disabled={busy} onClick={start}>
              {t("transcribe")}
            </Button>
          ) : (
            <>
              <Button type="button" variant="outline" onClick={copy}>
                {t("copy")}
              </Button>
              {canDescribe ? (
                <Button
                  type="button"
                  disabled={busy || !fits}
                  onClick={useAsDescription}
                >
                  {t("useAsDescription")}
                </Button>
              ) : null}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
