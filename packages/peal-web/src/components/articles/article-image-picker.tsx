"use client";

import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { DateTime, Effect } from "effect";
import { Atom, AsyncResult } from "effect/reactivity";
import { LibraryIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription } from "peal-ui/components/alert";
import { Button } from "peal-ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "peal-ui/components/dialog";
import { Skeleton } from "peal-ui/components/skeleton";
import { useState } from "react";

import { domainRuntime } from "#api/atoms.ts";
import { inWorkspace, MediaApi } from "#api/domain.ts";

// An article's images come from the workspace's library: its ready
// images, newest first, the latest hundred (the media model's largest
// page). The media model gives members no address to show a file at, so
// each is named by its type, size and day.

/** The workspace's ready files, the latest hundred. */
const readyFiles = Atom.family((workspaceId: string) =>
  domainRuntime.atom(
    MediaApi.Client.pipe(
      Effect.flatMap((media) =>
        media.List(
          { status: "ready" },
          { ...inWorkspace(workspaceId), take: 100 }
        )
      )
    )
  )
);

/** Picks one ready image of the library. */
export const ArticleImagePicker = ({
  disabled,
  onPick,
  workspaceId,
}: {
  readonly disabled: boolean;
  readonly onPick: (assetId: string) => void;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Articles.editor.picker");
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={<Button type="button" variant="outline" disabled={disabled} />}
      >
        <LibraryIcon aria-hidden data-icon="inline-start" />
        {t("open")}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg" closeLabel={t("cancel")}>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription className="sr-only">
            {t("title")}
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <Images
            workspaceId={workspaceId}
            onPick={(assetId) => {
              setOpen(false);
              onPick(assetId);
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
};

const Images = ({
  onPick,
  workspaceId,
}: {
  readonly onPick: (assetId: string) => void;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Articles.editor.picker");
  const tList = useTranslations("Articles.list");
  const atom = readyFiles(workspaceId);
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);

  if (AsyncResult.isFailure(result)) {
    return (
      <Alert variant="destructive">
        <AlertDescription>
          <span className="flex flex-wrap items-center justify-between gap-2">
            {t("loadFailed")}
            <Button variant="outline" size="sm" onClick={reload}>
              {tList("retry")}
            </Button>
          </span>
        </AlertDescription>
      </Alert>
    );
  }

  if (!AsyncResult.isSuccess(result)) {
    return (
      <div className="flex flex-col gap-2" aria-busy>
        <span className="sr-only">{t("loading")}</span>
        <Skeleton className="h-9" />
        <Skeleton className="h-9" />
      </div>
    );
  }

  const images = result.value.entries.filter(({ contentType }) =>
    contentType.startsWith("image/")
  );

  return images.length === 0 ? (
    <p className="text-muted-foreground text-sm">{t("empty")}</p>
  ) : (
    <ul className="divide-y rounded-lg border">
      {images.map((image) => (
        <li key={image.assetId}>
          <button
            type="button"
            className="hover:bg-accent w-full px-3 py-2 text-left text-sm"
            onClick={() => {
              onPick(image.assetId);
            }}
          >
            {t("option", {
              date: DateTime.toDate(image.createdAt),
              size: Math.max(1, Math.round(image.byteSize / 1024)),
              type: image.contentType.replace("image/", "").toUpperCase(),
            })}
          </button>
        </li>
      ))}
    </ul>
  );
};
