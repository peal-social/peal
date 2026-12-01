"use client";

import { useAtomSet } from "@effect/atom-react";
import { Exit, Schema } from "effect";
import { GalleryHorizontalIcon, XIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import {
  Aspect,
  maxSlides,
  perDay,
} from "peal-domain-assistant/Generation/Brief";
import {
  maxEditClips,
  maxEditSeconds,
  maxEditTracks,
} from "peal-domain-assistant/Generation/Edit";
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
import { Input } from "peal-ui/components/input";
import { Label } from "peal-ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "peal-ui/components/select";
import { toast } from "peal-ui/components/toast";
import { useId, useState, useTransition } from "react";

import { askedGenerations, requestGeneration } from "#assistant/generations.ts";
import { MediaPicker } from "#components/posts/media-picker.tsx";
import type { Media } from "#media/media.ts";

import { generationFailureOf } from "./generate-video.tsx";

const isAspect = Schema.is(Aspect);
const aspects = Aspect.literals;

/** The images the composer takes: JPEG and PNG. */
const composable = (media: Media) =>
  media.contentType === "image/jpeg" || media.contentType === "image/png";

/** The most characters of a slide's caption. */
const maxCaptionLength = 120;

/** A file by its name, else its id. */
const nameOf = (media: Media) => media.fileName ?? media.id;

interface PlannedSlide {
  readonly media: Media;
  readonly caption: string;
}

/**
 * "Make a slide video": images of the library in order, each with a
 * caption if wanted, an optional voice-over and the shape, composed by the
 * workspace's own Shotstack account in a job of the assistant model's;
 * the dialog answers at once and `GenerationJobs` follows it. Render it
 * only for members with assistant:use and media:upload.
 */
export const GenerateSlideshow = ({
  disabled = false,
  workspaceId,
}: {
  readonly disabled?: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Assistant.slideshows");
  const format = useFormatter();
  const aspectId = useId();
  const ask = useAtomSet(requestGeneration, { mode: "promiseExit" });
  const remember = useAtomSet(askedGenerations(workspaceId));
  const [open, setOpen] = useState(false);
  const [slides, setSlides] = useState<readonly PlannedSlide[]>([]);
  const [voice, setVoice] = useState<Media | null>(null);
  const [aspect, setAspect] = useState<Aspect>("9:16");

  const [failure, setFailure] = useState<ReturnType<
    typeof generationFailureOf
  > | null>(null);

  const [sending, startTransition] = useTransition();
  const [generationId, setGenerationId] = useState(() => crypto.randomUUID());
  const enough = slides.length >= 2;

  const run = () => {
    setFailure(null);
    startTransition(async () => {
      const exit = await ask({
        brief: {
          _tag: "Slideshow",
          aspect,
          plan: {
            _tag: "Slides",
            slides: slides.map(({ caption, media }) => ({
              assetId: MediaAssetId.make(media.id),
              caption: caption.trim(),
              seconds: null,
            })),
            voiceOver: voice === null ? null : MediaAssetId.make(voice.id),
          },
        },
        generationId,
        workspaceId,
      });

      if (Exit.isSuccess(exit)) {
        remember((asked) => [{ generationId, kind: "slideshow" }, ...asked]);
        setGenerationId(crypto.randomUUID());
        setOpen(false);
        setSlides([]);
        setVoice(null);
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
        <GalleryHorizontalIcon aria-hidden data-icon="inline-start" />
        {t("open")}
      </DialogTrigger>
      <DialogContent closeLabel={t("close")}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();

            if (enough && !sending) {
              run();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>{t("description")}</DialogDescription>
          </DialogHeader>
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium">{t("slides")}</legend>
            <p className="text-muted-foreground text-xs">
              {t("slidesHint", { max: maxSlides })}
            </p>
            <ol className="flex flex-col gap-2">
              {slides.map((slide, index) => (
                <li key={slide.media.id} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="truncate">
                      {t("slide", {
                        name: nameOf(slide.media),
                        position: index + 1,
                      })}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("remove", { position: index + 1 })}
                      disabled={sending}
                      onClick={() => {
                        setSlides((all) => all.filter((_, at) => at !== index));
                      }}
                    >
                      <XIcon aria-hidden />
                    </Button>
                  </div>
                  <Input
                    aria-label={t("captionFor", { position: index + 1 })}
                    placeholder={t("caption")}
                    disabled={sending}
                    maxLength={maxCaptionLength}
                    value={slide.caption}
                    onChange={(event) => {
                      const caption = event.target.value;

                      setSlides((all) =>
                        all.map((each, at) =>
                          at === index ? { ...each, caption } : each
                        )
                      );
                    }}
                  />
                </li>
              ))}
            </ol>
            <MediaPicker
              accepts={composable}
              attached={slides.map(({ media }) => media.id)}
              disabled={sending || slides.length >= maxSlides}
              room={maxSlides - slides.length}
              texts={{
                attach: t("addImages"),
                description: t("pickImagesDescription"),
                open: t("pickImages"),
                title: t("pickImagesTitle"),
              }}
              workspaceId={workspaceId}
              onPick={(picked) => {
                setSlides((all) =>
                  [
                    ...all,
                    ...picked.map((media) => ({ caption: "", media })),
                  ].slice(0, maxSlides)
                );
              }}
            />
          </fieldset>
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">{t("voiceover")}</span>
            <p className="text-muted-foreground text-xs">
              {voice === null
                ? t("voiceoverHint")
                : t("voiceoverChosen", { name: nameOf(voice) })}
            </p>
            <div className="flex gap-2">
              <MediaPicker
                accepts={(media) => media.kind === "audio"}
                attached={voice === null ? [] : [voice.id]}
                disabled={sending}
                room={1}
                texts={{
                  attach: t("useVoiceover"),
                  description: t("pickVoiceoverDescription"),
                  open: t("pickVoiceover"),
                  title: t("pickVoiceoverTitle"),
                }}
                workspaceId={workspaceId}
                onPick={(picked) => {
                  setVoice(picked[0] ?? null);
                }}
              />
              {voice === null ? null : (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={sending}
                  onClick={() => {
                    setVoice(null);
                  }}
                >
                  {t("clearVoiceover")}
                </Button>
              )}
            </div>
          </div>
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
          <div aria-live="polite">
            {sending ? (
              <p className="text-sm" aria-busy="true">
                {t("sending")}
              </p>
            ) : null}
            {failure === null ? null : (
              <Alert variant="destructive">
                <AlertTitle>
                  {t(
                    `errors.${failure.key === "empty" ? "generic" : failure.key}`,
                    {
                      dailyLimit: perDay,
                      maxClips: maxEditClips,
                      maxSeconds: maxEditSeconds,
                      maxTracks: maxEditTracks,
                      resetsAt:
                        failure.resetsAt === null
                          ? ""
                          : format.dateTime(failure.resetsAt, {
                              dateStyle: "medium",
                              timeStyle: "short",
                            }),
                    }
                  )}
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
            <Button type="submit" disabled={!enough || sending}>
              {t("compose")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
