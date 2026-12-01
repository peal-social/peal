"use client";

import { useAtomSet } from "@effect/atom-react";
import { Cause, DateTime, Exit, Option, Schema } from "effect";
import { ClapperboardIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import {
  Aspect,
  maxPromptLength,
  perDay,
} from "peal-domain-assistant/Generation/Brief";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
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

import {
  askedGenerations,
  generationErrorKey,
  requestGeneration,
  videoErrorKey,
} from "#assistant/generations.ts";
import { MediaPicker } from "#components/posts/media-picker.tsx";
import type { Media } from "#media/media.ts";

const isAspect = Schema.is(Aspect);
const aspects = Aspect.literals;

/** The lengths offered; none lets the provider choose. */
const lengths = ["auto", "4", "6", "8"] as const;

/** A refusal of `RequestGeneration`: its key of the dialogs' `errors`, and when the day's ask resets. */
export const generationFailureOf = (cause: Cause.Cause<unknown>) =>
  Option.match(Cause.findErrorOption(cause), {
    onNone: () => ({ key: generationErrorKey("generic"), resetsAt: null }),
    onSome: (failure) =>
      Schema.decodeUnknownOption(
        Schema.Struct({
          _tag: Schema.String,
          problem: Schema.optional(Schema.String),
          resetsAt: Schema.optional(Schema.DateTimeUtc),
        })
      )(failure).pipe(
        Option.match({
          onNone: () => ({
            key: generationErrorKey("generic"),
            resetsAt: null,
          }),
          onSome: ({ _tag, problem, resetsAt }) => ({
            key: generationErrorKey(_tag, problem),
            resetsAt: resetsAt === undefined ? null : DateTime.toDate(resetsAt),
          }),
        })
      ),
  });

/**
 * "Generate a video": the workspace's own video provider makes a video from
 * a description, of a shape and a length, optionally from a first frame of
 * the library, in a job of the assistant model's; the dialog answers at
 * once and `GenerationJobs` follows it. Render it only for members with
 * assistant:use and media:upload.
 */
export const GenerateVideo = ({
  disabled = false,
  workspaceId,
}: {
  readonly disabled?: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Assistant.videos");
  const promptId = useId();
  const hintId = useId();
  const aspectId = useId();
  const lengthId = useId();
  const ask = useAtomSet(requestGeneration, { mode: "promiseExit" });
  const remember = useAtomSet(askedGenerations(workspaceId));
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [aspect, setAspect] = useState<Aspect>("16:9");
  const [length, setLength] = useState<(typeof lengths)[number]>("auto");
  const [frame, setFrame] = useState<Media | null>(null);
  const format = useFormatter();

  const [failure, setFailure] = useState<ReturnType<
    typeof generationFailureOf
  > | null>(null);

  const [sending, startTransition] = useTransition();
  // One id per ask: a lost answer is sent again under it.
  const [generationId, setGenerationId] = useState(() => crypto.randomUUID());
  const blank = prompt.trim() === "";

  const run = () => {
    setFailure(null);
    startTransition(async () => {
      const exit = await ask({
        brief: {
          _tag: "Video",
          aspect,
          firstFrame: frame === null ? null : MediaAssetId.make(frame.id),
          prompt: prompt.trim(),
          seconds: length === "auto" ? null : Number(length),
        },
        generationId,
        workspaceId,
      });

      if (Exit.isSuccess(exit)) {
        remember((asked) => [{ generationId, kind: "video" }, ...asked]);
        setGenerationId(crypto.randomUUID());
        setOpen(false);
        setPrompt("");
        setFrame(null);
        toast.success(t("queuedToast"));

        return;
      }

      setFailure(generationFailureOf(exit.cause));
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!sending) {
          setOpen(next);
          setFailure(null);
        }
      }}
    >
      <DialogTrigger render={<Button variant="outline" disabled={disabled} />}>
        <ClapperboardIcon aria-hidden data-icon="inline-start" />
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
            <Label htmlFor={promptId}>{t("prompt")}</Label>
            <Textarea
              id={promptId}
              aria-describedby={hintId}
              disabled={sending}
              maxLength={maxPromptLength}
              required
              rows={4}
              value={prompt}
              onChange={(event) => {
                setPrompt(event.target.value);
              }}
            />
            <p id={hintId} className="text-muted-foreground text-xs">
              {t("promptHint", { maxLength: maxPromptLength })}
            </p>
          </div>
          <div className="flex flex-wrap gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor={aspectId}>{t("aspect")}</Label>
              <Select
                items={aspects.map((each) => ({ label: each, value: each }))}
                value={aspect}
                disabled={sending}
                onValueChange={(chosen) => {
                  if (isAspect(chosen)) {
                    setAspect(chosen);
                  }
                }}
              >
                <SelectTrigger id={aspectId} className="w-32">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {aspects.map((each) => (
                    <SelectItem key={each} value={each}>
                      {each}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor={lengthId}>{t("duration")}</Label>
              <Select
                items={lengths.map((each) => ({
                  label:
                    each === "auto"
                      ? t("durationAuto")
                      : t("seconds", { seconds: Number(each) }),
                  value: each,
                }))}
                value={length}
                disabled={sending}
                onValueChange={(chosen) => {
                  const found = lengths.find((each) => each === chosen);

                  if (found !== undefined) {
                    setLength(found);
                  }
                }}
              >
                <SelectTrigger id={lengthId} className="w-56">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {lengths.map((each) => (
                    <SelectItem key={each} value={each}>
                      {each === "auto"
                        ? t("durationAuto")
                        : t("seconds", { seconds: Number(each) })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">{t("firstFrame")}</span>
            <p className="text-muted-foreground text-xs">
              {frame === null
                ? t("firstFrameHint")
                : t("frameChosen", { name: frame.fileName ?? frame.id })}
            </p>
            <div className="flex gap-2">
              <MediaPicker
                accepts={(media) => media.kind === "image"}
                attached={frame === null ? [] : [frame.id]}
                disabled={sending}
                room={1}
                texts={{
                  attach: t("useFrame"),
                  description: t("pickFrameDescription"),
                  open: t("pickFrame"),
                  title: t("pickFrameTitle"),
                }}
                workspaceId={workspaceId}
                onPick={(picked) => {
                  setFrame(picked[0] ?? null);
                }}
              />
              {frame === null ? null : (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={sending}
                  onClick={() => {
                    setFrame(null);
                  }}
                >
                  {t("clearFrame")}
                </Button>
              )}
            </div>
          </div>
          <div aria-live="polite">
            {sending ? (
              <p className="text-sm" aria-busy="true">
                {t("sending")}
              </p>
            ) : null}
            {failure === null ? null : (
              <Alert variant="destructive">
                <AlertTitle>
                  {t(`errors.${videoErrorKey(failure.key)}`, {
                    dailyLimit: perDay,
                    maxLength: maxPromptLength,
                    resetsAt:
                      failure.resetsAt === null
                        ? ""
                        : format.dateTime(failure.resetsAt, {
                            dateStyle: "medium",
                            timeStyle: "short",
                          }),
                  })}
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
                setOpen(false);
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
