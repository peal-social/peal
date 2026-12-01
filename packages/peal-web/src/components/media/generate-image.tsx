"use client";

import { useAtomSet } from "@effect/atom-react";
import { Cause, Exit, Option, Schema } from "effect";
import { SparklesIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  ImageAspect,
  maxImagePromptLength,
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
import { Label } from "peal-ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "peal-ui/components/select";
import { Textarea } from "peal-ui/components/textarea";
import { toast } from "peal-ui/components/toast";
import { useId, useState, useTransition } from "react";

import { RouteRefused } from "#api/server-route.ts";
import { makeImage, makingErrorKey } from "#assistant/making.ts";
import type { MakingKey } from "#assistant/making.ts";

const isAspect = Schema.is(ImageAspect);
const aspects = ImageAspect.literals;

/** Why a call to the server's routes failed, as a key of `Assistant.making.errors`. */
export const makingFailureKey = (cause: Cause.Cause<unknown>): MakingKey =>
  Option.match(Cause.findErrorOption(cause), {
    onNone: () => "generic" as const,
    onSome: (failure) =>
      failure instanceof RouteRefused
        ? makingErrorKey(failure)
        : ("generic" as const),
  });

/**
 * "Generate an image": the server's image model, or the workspace's own
 * provider, makes an image from a description into the media library,
 * marked as made by AI. Render it only for members with assistant:use and
 * media:upload; whether a model answers is the server's to say, request
 * by request.
 */
export const GenerateImage = ({
  disabled = false,
  workspaceId,
}: {
  readonly disabled?: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Assistant.images");
  const errors = useTranslations("Assistant.making.errors");
  const promptId = useId();
  const hintId = useId();
  const aspectId = useId();
  const generate = useAtomSet(makeImage, { mode: "promiseExit" });
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [aspect, setAspect] = useState<ImageAspect>("square");
  const [failure, setFailure] = useState<MakingKey | null>(null);
  const [generating, startTransition] = useTransition();
  const blank = prompt.trim() === "";

  const handleOpenChange = (next: boolean) => {
    // An image being made is waited for: closing would lose its answer.
    if (!generating) {
      setOpen(next);
      setFailure(null);
    }
  };

  const run = () => {
    setFailure(null);
    startTransition(async () => {
      const exit = await generate({ aspect, prompt, workspaceId });

      if (Exit.isSuccess(exit)) {
        setOpen(false);
        setPrompt("");
        toast.success(t("generated"));

        return;
      }

      setFailure(makingFailureKey(exit.cause));
    });
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger render={<Button variant="outline" disabled={disabled} />}>
        <SparklesIcon aria-hidden data-icon="inline-start" />
        {t("open")}
      </DialogTrigger>
      <DialogContent closeLabel={t("close")}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();

            if (!blank && !generating) {
              run();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>{t("description")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor={promptId}>{t("prompt")}</Label>
            <Textarea
              id={promptId}
              aria-describedby={hintId}
              disabled={generating}
              maxLength={maxImagePromptLength}
              required
              rows={4}
              value={prompt}
              onChange={(event) => {
                setPrompt(event.target.value);
              }}
            />
            <p id={hintId} className="text-muted-foreground text-xs">
              {t("promptHint", { maxLength: maxImagePromptLength })}
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={aspectId}>{t("aspect")}</Label>
            <Select
              items={aspects.map((each) => ({
                label: t("aspects", { aspect: each }),
                value: each,
              }))}
              value={aspect}
              disabled={generating}
              onValueChange={(chosen) => {
                if (isAspect(chosen)) {
                  setAspect(chosen);
                }
              }}
            >
              <SelectTrigger id={aspectId} className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {aspects.map((each) => (
                  <SelectItem key={each} value={each}>
                    {t("aspects", { aspect: each })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div aria-live="polite" className="flex flex-col gap-2">
            {generating ? (
              <p className="text-sm" aria-busy="true">
                {t("generating")}
              </p>
            ) : null}
            {failure === null ? null : (
              <Alert variant="destructive">
                <AlertTitle>
                  {errors(failure, { maxLength: maxImagePromptLength })}
                </AlertTitle>
              </Alert>
            )}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={generating}
              onClick={() => {
                handleOpenChange(false);
              }}
            >
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={blank || generating}>
              {failure === null ? t("generate") : t("retry")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
