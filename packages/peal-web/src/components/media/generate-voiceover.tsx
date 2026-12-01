"use client";

import { useAtomSet } from "@effect/atom-react";
import { Exit } from "effect";
import { AudioLinesIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  maxVoiceLength,
  maxVoiceOverTextLength,
} from "peal-domain-assistant/Request/Asks";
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
import { Input } from "peal-ui/components/input";
import { Label } from "peal-ui/components/label";
import { Textarea } from "peal-ui/components/textarea";
import { toast } from "peal-ui/components/toast";
import { useId, useState, useTransition } from "react";

import { makeVoiceOver } from "#assistant/making.ts";
import type { MakingKey } from "#assistant/making.ts";

import { makingFailureKey } from "./generate-image.tsx";

/**
 * "Create a voice-over": the workspace's own speech provider speaks a
 * text, in a voice of its account when one is named, into the media
 * library, marked as made by AI. Render it only for members with
 * assistant:use and media:upload.
 */
export const GenerateVoiceover = ({
  disabled = false,
  workspaceId,
}: {
  readonly disabled?: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Assistant.audio");
  const errors = useTranslations("Assistant.making.errors");
  const textId = useId();
  const hintId = useId();
  const voiceId = useId();
  const voiceHintId = useId();
  const make = useAtomSet(makeVoiceOver, { mode: "promiseExit" });
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [voice, setVoice] = useState("");
  const [failure, setFailure] = useState<MakingKey | null>(null);
  const [sending, startTransition] = useTransition();
  const blank = text.trim() === "";

  const handleOpenChange = (next: boolean) => {
    if (!sending) {
      setOpen(next);
      setFailure(null);
    }
  };

  const run = () => {
    setFailure(null);
    startTransition(async () => {
      const named = voice.trim();

      const exit = await make({
        text,
        voice: named === "" ? null : named,
        workspaceId,
      });

      if (Exit.isSuccess(exit)) {
        setOpen(false);
        setText("");
        toast.success(t("madeToast"));

        return;
      }

      setFailure(makingFailureKey(exit.cause));
    });
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger render={<Button variant="outline" disabled={disabled} />}>
        <AudioLinesIcon aria-hidden data-icon="inline-start" />
        {t("open")}
      </DialogTrigger>
      <DialogContent closeLabel={t("close")}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();

            if (!blank && !sending) {
              run();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>{t("description")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor={textId}>{t("text")}</Label>
            <Textarea
              id={textId}
              aria-describedby={hintId}
              disabled={sending}
              maxLength={maxVoiceOverTextLength}
              required
              rows={6}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
              }}
            />
            <p id={hintId} className="text-muted-foreground text-xs">
              {t("textHint", { maxLength: maxVoiceOverTextLength })}
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={voiceId}>{t("voiceId")}</Label>
            <Input
              id={voiceId}
              aria-describedby={voiceHintId}
              disabled={sending}
              maxLength={maxVoiceLength}
              value={voice}
              onChange={(event) => {
                setVoice(event.target.value);
              }}
            />
            <p id={voiceHintId} className="text-muted-foreground text-xs">
              {t("voiceIdHint")}
            </p>
          </div>
          <div aria-live="polite" className="flex flex-col gap-2">
            {sending ? (
              <p className="text-sm" aria-busy="true">
                {t("sending")}
              </p>
            ) : null}
            {failure === null ? null : (
              <Alert variant="destructive">
                <AlertTitle>
                  {errors(failure, { maxLength: maxVoiceOverTextLength })}
                </AlertTitle>
              </Alert>
            )}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={sending}
              onClick={() => {
                handleOpenChange(false);
              }}
            >
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={blank || sending}>
              {t("generate")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
