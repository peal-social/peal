"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Cause, DateTime, Exit, Option, Predicate } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription } from "peal-ui/components/alert";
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
import { Badge } from "peal-ui/components/badge";
import { Button } from "peal-ui/components/button";
import { Skeleton } from "peal-ui/components/skeleton";
import { toast } from "peal-ui/components/toast";
import { useEffect, useRef, useState, useTransition } from "react";
import type { ReactNode } from "react";

import {
  addressKey,
  deleteMedia,
  detailsKey,
  liveMediaDetails,
  mediaAddress,
  mediaDetails,
  mediaPage,
} from "#media/atoms.ts";
import {
  everything,
  isNarrowed,
  libraryQueryStringOf,
  librarySearchOf,
  searchDelayMs,
} from "#media/library-search.ts";
import type { LibrarySearch } from "#media/library-search.ts";
import { withDetails } from "#media/media.ts";
import type { Media } from "#media/media.ts";

import { LibraryEmptyView } from "./library-empty.tsx";
import { SearchStatus } from "./library-status.tsx";
import { LibraryToolbarView } from "./library-toolbar.tsx";
import { CardTranscribe, MakingBar, MakingProvider } from "./media-making.tsx";
import type { Making } from "./media-making.tsx";
import { MediaPreviewDialog, useMediaName } from "./media-preview.tsx";
import { MediaThumbnail } from "./media-thumbnail.tsx";
import { MediaUploader } from "./media-uploader.tsx";
import type { MediaUploaderHandle } from "./media-uploader.tsx";
import { useDebounced } from "./use-debounced.ts";
import { useHydrated } from "./use-hydrated.ts";
import { useMediaFacts } from "./use-media-facts.ts";

/** The badge each status wears, and the catalogue's word for it. */
export const statusBadge = {
  // Sent, and being checked against what was declared.
  checking: { key: "pending", variant: "outline" },
  pending: { key: "pending", variant: "outline" },
  ready: { key: "ready", variant: "default" },
  rejected: { key: "rejected", variant: "destructive" },
  uploaded: { key: "uploaded", variant: "secondary" },
} as const satisfies Record<
  Media["status"],
  { readonly key: string; readonly variant: string }
>;

/** What the details say of a file's status, when the badge alone does not say it. */
export interface StatusFacts {
  readonly probe: string | null;
  readonly rejection: "sizeMismatch" | "typeMismatch" | null;
}

const probeWords = [
  "pending",
  "unavailable",
  "unreadable",
  "timedOut",
  "tooLarge",
  "toolFailed",
  "tooManyPages",
] as const;

const isProbeWord = (
  probe: string | null
): probe is (typeof probeWords)[number] =>
  probeWords.some((word) => word === probe);

/** What the status means, when the badge alone does not say it. */
export const StatusDetailView = ({
  facts,
  status,
}: {
  readonly facts: StatusFacts;
  readonly status: Media["status"];
}) => {
  const t = useTranslations("Media");

  if (status === "uploaded" && isProbeWord(facts.probe)) {
    return (
      <p className="text-muted-foreground text-xs">
        {t(`probe.${facts.probe}`)}
      </p>
    );
  }

  if (status === "rejected" && facts.rejection !== null) {
    return (
      <p className="text-destructive-text text-xs">
        {t(`rejected.${facts.rejection}`)}
      </p>
    );
  }

  return null;
};

// Deletes the file, once the member confirmed. The model refuses while a
// post or an article on its way holds it (`InUse`); the details say which
// hold it now, so the dialog says so before.
const DeleteMedia = ({
  holders,
  media,
  workspaceId,
}: {
  readonly holders: number;
  readonly media: Media;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Media.library");
  const remove = useAtomSet(deleteMedia, { mode: "promiseExit" });
  const [open, setOpen] = useState(false);
  const [deleting, startTransition] = useTransition();

  const handleDelete = () => {
    startTransition(async () => {
      const exit = await remove({ mediaId: media.id, workspaceId });

      setOpen(false);

      if (Exit.isSuccess(exit)) {
        toast.success(t("deleted"));

        return;
      }

      const inUse = Cause.findErrorOption(exit.cause).pipe(
        Option.exists((failure) => Predicate.isTagged(failure, "InUse"))
      );

      toast.error(inUse ? t("inUseFailed") : t("deleteFailed"));
    });
  };

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("deleteLabel", { kind: media.kind })}
          />
        }
      >
        <Trash2Icon aria-hidden />
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("deleteTitle", { kind: media.kind })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("deleteDescription")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {holders > 0 ? (
          <Alert variant="destructive">
            <AlertDescription>{t("inUseFailed")}</AlertDescription>
          </Alert>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>{t("keep")}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={deleting || holders > 0}
            focusableWhenDisabled
            onClick={handleDelete}
          >
            {deleting ? t("deleting") : t("deleteConfirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

// The thumbnail, a button that opens the file at full size, and gives the
// focus back to it when the dialog closes. Its focus ring is drawn inside
// it, as the card clips what overflows it.
const PreviewButton = ({ media }: { readonly media: Media }) => {
  const t = useTranslations("Media.library");
  const nameOf = useMediaName();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);

  return (
    <>
      <button
        ref={opener}
        type="button"
        aria-label={t("preview", { name: nameOf(media) })}
        aria-haspopup="dialog"
        className="focus-visible:ring-ring relative block aspect-square w-full cursor-zoom-in outline-none focus-visible:ring-3 focus-visible:ring-inset"
        onClick={() => {
          setOpen(true);
        }}
      >
        <MediaThumbnail media={media} sizes="(min-width: 768px) 16rem, 50vw" />
      </button>
      <MediaPreviewDialog
        media={media}
        open={open}
        returnFocusTo={() => opener.current}
        onOpenChange={setOpen}
      />
    </>
  );
};

// A ready image or video, shown from its address in the bucket, signed for
// a member for an hour (the media model's `Download`).
const AddressedPreview = ({
  media,
  workspaceId,
}: {
  readonly media: Media;
  readonly workspaceId: string;
}) => {
  const address = useAtomValue(mediaAddress(addressKey(workspaceId, media.id)));

  return (
    <PreviewButton
      media={{
        ...media,
        url: AsyncResult.isSuccess(address) ? address.value : media.url,
      }}
    />
  );
};

// A document or audio shows its kind's icon, and a file not ready yet has
// nothing to show: neither reads an address.
const MediaPreview = ({
  media,
  workspaceId,
}: {
  readonly media: Media;
  readonly workspaceId: string | null;
}) =>
  workspaceId !== null &&
  media.status === "ready" &&
  (media.kind === "image" || media.kind === "video") ? (
    <AddressedPreview media={media} workspaceId={workspaceId} />
  ) : (
    <PreviewButton media={media} />
  );

/**
 * One file's card, as a view: its thumbnail, status, name, what it is,
 * its description and when it was added; `actions` beside the status.
 */
export const MediaCardView = ({
  actions,
  facts,
  media,
  workspaceId = null,
}: {
  readonly actions: ReactNode;
  readonly facts: StatusFacts;
  readonly media: Media;
  /** The workspace whose member reads the file's address; none in a test, which shows its icon. */
  readonly workspaceId?: string | null;
}) => {
  const t = useTranslations("Media");
  const lines = useMediaFacts(media);
  const badge = statusBadge[media.status];

  return (
    <li className="flex flex-col overflow-hidden rounded-lg border">
      <MediaPreview media={media} workspaceId={workspaceId} />
      <div className="flex flex-1 flex-col gap-2 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="flex flex-wrap items-center gap-1">
            <Badge variant={badge.variant}>{t(`status.${badge.key}`)}</Badge>
            {media.aiGenerated ? (
              <Badge variant="secondary">{t("library.aiGenerated")}</Badge>
            ) : null}
          </span>
          <span className="flex items-center gap-1">{actions}</span>
        </div>
        {media.fileName === null ? null : (
          <p className="truncate text-sm font-medium" title={media.fileName}>
            {media.fileName}
          </p>
        )}
        <p className="text-muted-foreground text-xs">{lines.join(" · ")}</p>
        <StatusDetailView facts={facts} status={media.status} />
        <p
          className={
            media.altText === null
              ? "text-muted-foreground text-sm italic"
              : "line-clamp-3 text-sm"
          }
        >
          {media.altText ?? t("library.noAltText")}
        </p>
        <p className="text-muted-foreground mt-auto text-xs">
          {t("library.added", { date: DateTime.toDate(media.createdAt) })}
        </p>
      </div>
    </li>
  );
};

// A card of the list, completed by the file's details, followed live: its
// name and description (which a list's row never holds), what the probe
// read, and the posts that hold it.
const MediaCard = ({
  canDelete,
  media,
  workspaceId,
}: {
  readonly canDelete: boolean;
  readonly media: Media;
  readonly workspaceId: string;
}) => {
  // A file on its way follows its details live; a settled one reads them
  // once, so a page of the library opens no connection per file.
  const settled = media.status === "ready" || media.status === "rejected";
  const key = detailsKey(workspaceId, media.id);

  const details = useAtomValue(
    settled ? mediaDetails(key) : liveMediaDetails(key)
  );

  const known = AsyncResult.isSuccess(details) ? details.value : null;
  const shown = known === null ? media : withDetails(media, known);

  // The list's status until the details, which follow the file live, say.
  const status = known?.status ?? media.status;

  return (
    <MediaCardView
      workspaceId={workspaceId}
      media={{ ...shown, status }}
      facts={{
        probe: known?.probe ?? null,
        rejection: known?.rejection ?? null,
      }}
      actions={
        <>
          <CardTranscribe
            media={{ ...shown, status }}
            workspaceId={workspaceId}
          />
          {canDelete ? (
            <DeleteMedia
              holders={known?.holders.length ?? 0}
              media={shown}
              workspaceId={workspaceId}
            />
          ) : null}
        </>
      }
    />
  );
};

const grid = "grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4";

const LoadingGrid = () => {
  const t = useTranslations("Media.library");

  return (
    <div className={grid} aria-busy>
      <span className="sr-only">{t("loading")}</span>
      {Array.from({ length: 4 }, (_, index) => (
        <Skeleton key={index} className="aspect-square" />
      ))}
    </div>
  );
};

// A page of the library, then the pages after it that "Show more" opened.
// Each page starts where the one before now ends, so media uploaded or
// deleted meanwhile never leave a gap or show twice.
const MediaPages = ({
  canDelete,
  cursor,
  more,
  onClear,
  onMore,
  onUpload,
  search,
  workspaceId,
}: {
  readonly canDelete: boolean;
  readonly cursor: Option.Option<string>;
  readonly search: LibrarySearch;
  readonly onClear: () => void;
  // How many pages to show after this one.
  readonly more: number;
  readonly onMore: () => void;
  readonly onUpload: (() => void) | undefined;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Media.library");
  const page = mediaPage(workspaceId, cursor, search);
  const narrowed = isNarrowed(search);
  const result = useAtomValue(page);
  const reload = useAtomRefresh(page);

  return AsyncResult.match(result, {
    onFailure: () => (
      <Alert variant="destructive">
        <AlertDescription>
          <span className="flex flex-wrap items-center justify-between gap-2">
            {t("loadFailed")}
            <Button variant="outline" size="sm" onClick={reload}>
              {t("reload")}
            </Button>
          </span>
        </AlertDescription>
      </Alert>
    ),
    onInitial: () => <LoadingGrid />,
    onSuccess: ({ value }) => {
      const first = Option.isNone(cursor);

      if (first && value.entries.length === 0) {
        return (
          <>
            <SearchStatus count={0} more={false} narrowed={narrowed} />
            <LibraryEmptyView
              hidden={narrowed ? "unknown" : null}
              onClear={onClear}
              onUpload={onUpload}
            />
          </>
        );
      }

      const next = Option.fromNullOr(value.cursor);

      return (
        <>
          {first ? (
            <SearchStatus
              count={value.entries.length}
              more={Option.isSome(next)}
              narrowed={narrowed}
            />
          ) : null}
          <ul className={grid}>
            {value.entries.map((media) => (
              <MediaCard
                key={media.id}
                canDelete={canDelete}
                media={media}
                workspaceId={workspaceId}
              />
            ))}
          </ul>
          {Option.isSome(next) && more > 0 ? (
            <MediaPages
              canDelete={canDelete}
              cursor={next}
              more={more - 1}
              search={search}
              workspaceId={workspaceId}
              onClear={onClear}
              onMore={onMore}
              onUpload={onUpload}
            />
          ) : null}
          {Option.isSome(next) && more === 0 ? (
            <Button variant="outline" className="self-center" onClick={onMore}>
              {t("loadMore")}
            </Button>
          ) : null}
        </>
      );
    },
  });
};

/**
 * A workspace's media, newest first, a page at a time, each completed by
 * its details, and the uploader above them when the member may upload,
 * narrowed by a search of the names and a kind (the address keeps both,
 * written as they change and read when the page opens or the browser goes
 * back). A thumbnail opens the file.
 */
// Nothing to make: a member without the assistant.
const noMaking: Making = {
  describe: false,
  generate: false,
  transcribe: false,
};

export const MediaLibrary = ({
  canDelete,
  canUpload,
  making = noMaking,
  workspaceId,
}: {
  readonly canDelete: boolean;
  readonly canUpload: boolean;
  /** What the member may make with the assistant. */
  readonly making?: Making;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Media.library");
  const [more, setMore] = useState(0);
  const [search, setSearch] = useState<LibrarySearch>(everything);
  const asked = useDebounced(search, searchDelayMs);
  const field = useRef<HTMLInputElement>(null);

  // The address's search, when the page opens and on the way back; never
  // read as it is written, which would race the keys.
  useEffect(() => {
    const read = () => {
      setSearch(
        librarySearchOf(new URLSearchParams(globalThis.location.search))
      );
    };

    read();
    globalThis.addEventListener("popstate", read);

    return () => {
      globalThis.removeEventListener("popstate", read);
    };
  }, []);

  const onSearch = (next: LibrarySearch) => {
    setSearch(next);
    setMore(0);
    const query = libraryQueryStringOf(next);
    const address = `${globalThis.location.pathname}${query === "" ? "" : `?${query}`}`;

    globalThis.history.replaceState(globalThis.history.state, "", address);
  };

  const onClear = () => {
    onSearch(everything);
    field.current?.focus();
  };

  // The list is fetched with the visitor's cookies, which only the browser
  // sends.
  const hydrated = useHydrated();
  const uploader = useRef<MediaUploaderHandle>(null);

  const handleUpload = canUpload
    ? () => {
        uploader.current?.choose();
      }
    : undefined;

  return (
    <MakingProvider making={making}>
      <div className="flex flex-col gap-8">
        {canUpload ? (
          <MediaUploader ref={uploader} workspaceId={workspaceId} />
        ) : null}
        <MakingBar workspaceId={workspaceId} />
        <section
          className="flex flex-col gap-4"
          aria-labelledby="media-library"
        >
          <h2 id="media-library" className="text-xl font-semibold">
            {t("title")}
          </h2>
          <LibraryToolbarView
            inputRef={field}
            search={search}
            onSearch={onSearch}
          />
          {hydrated ? (
            <MediaPages
              canDelete={canDelete}
              cursor={Option.none()}
              more={more}
              search={asked}
              workspaceId={workspaceId}
              onClear={onClear}
              onMore={() => {
                setMore((current) => current + 1);
              }}
              onUpload={handleUpload}
            />
          ) : (
            <LoadingGrid />
          )}
        </section>
      </div>
    </MakingProvider>
  );
};
