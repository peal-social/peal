import { DateTime, Effect, Option, Stream } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime, liveView, sendOnce } from "#api/atoms.ts";
import { inWorkspace, MediaApi } from "#api/domain.ts";
import {
  everything,
  pageKeyOf,
  pageOfKey,
  queryOf,
} from "#media/library-search.ts";
import type { LibrarySearch } from "#media/library-search.ts";
import { mediaOfRow, readAgainIn } from "#media/media.ts";
import type { Media } from "#media/media.ts";
import { browserTransfer, Transfer } from "#media/transfer.ts";
import { uploadApiOf } from "#media/upload-api.ts";
import type { DeclaredReceipt } from "#media/upload-api.ts";
import { uploadFile } from "#media/upload-file.ts";

// The media model as the screens read and change it: a workspace's
// library a page at a time (the `List` query, newest first), one file's
// details followed live, what the files count against the storage, and
// uploading, describing and deleting a file.

/** What lists a workspace's media, which uploads and deletions refresh. */
export const mediaKey = (workspaceId: string): string => `media:${workspaceId}`;

/** How many files a page of the library holds. */
export const pageSize = 30;

/**
 * The last file this tab declared in each workspace, by its receipt: the
 * library's first page waits until the list holds it, so a file shows as
 * soon as it is declared.
 */
const lastDeclared = Atom.family((_workspaceId: string) =>
  Atom.make<DeclaredReceipt | null>(null)
);

// The write a read waits for: its stream and version, and the server's
// signature of them when it signs its receipts.
const atLeastOf = ({ sig, stream, version }: DeclaredReceipt) =>
  sig === undefined ? { stream, version } : { sig, stream, version };

const pages = Atom.family((key: string) => {
  const { cursor: after, search: narrowed, workspaceId } = pageOfKey(key);
  const cursor = Option.getOrElse(after, () => "");
  const search = queryOf(narrowed);

  return domainRuntime
    .atom((get) =>
      MediaApi.Client.pipe(
        Effect.flatMap((media) => {
          const receipt = get(lastDeclared(workspaceId));

          if (cursor !== "") {
            return media.List(search, {
              ...inWorkspace(workspaceId),
              after: cursor,
              take: pageSize,
            });
          }

          // The first page waits until the list holds the file this tab declared last.
          return receipt === null
            ? media.List(search, {
                ...inWorkspace(workspaceId),
                take: pageSize,
              })
            : media.List(search, {
                ...inWorkspace(workspaceId),
                atLeast: atLeastOf(receipt),
                take: pageSize,
              });
        }),
        Effect.map((page) => ({
          cursor: page.cursor,
          entries: page.entries.map(mediaOfRow),
        }))
      )
    )
    .pipe(Atom.withReactivity([mediaKey(workspaceId)]));
});

/**
 * A page of a workspace's media, newest first: the first, or the one at
 * `cursor`, with the cursor of the next (null on the last).
 */
export const mediaPage = (
  workspaceId: string,
  cursor: Option.Option<string> = Option.none(),
  search: LibrarySearch = everything
) => pages(pageKeyOf(workspaceId, search, cursor));

/**
 * A ready file's address in the bucket, signed for the member for a few
 * minutes (the media model's `Download`), for its thumbnail and its
 * preview. Read again a minute before it stops working (`readAgainIn`),
 * while something shows it.
 */
export const mediaAddress = Atom.family((key: string) => {
  const [workspaceId = "", mediaId = ""] = key.split(" ");

  return domainRuntime.atom((get) =>
    MediaApi.Client.pipe(
      Effect.flatMap((media) =>
        media.Download(
          { assetId: MediaAssetId.make(mediaId) },
          inWorkspace(workspaceId)
        )
      ),
      Effect.flatMap((read) =>
        DateTime.now.pipe(
          Effect.map((now) => {
            const timer = setTimeout(
              () => {
                get.refreshSelf();
              },
              readAgainIn(read.download.expiresAt, now)
            );

            get.addFinalizer(() => {
              clearTimeout(timer);
            });

            return read.download.url;
          })
        )
      )
    )
  );
});

/** The key of one file's address. */
export const addressKey = (workspaceId: string, mediaId: string) =>
  `${workspaceId} ${mediaId}`;

/**
 * Lists the workspace's media again, for a file that arrived without a
 * request of this page's.
 */
export const libraryChanged = domainRuntime.fn((workspaceId: string) =>
  Reactivity.invalidate([mediaKey(workspaceId)])
);

/**
 * One file's details, read once (again after each change of this tab's):
 * its name, description, what the probe read, the posts that hold it.
 */
export const mediaDetails = Atom.family((key: string) => {
  const [workspaceId = "", mediaId = ""] = key.split(" ");

  return domainRuntime
    .atom(
      MediaApi.Client.pipe(
        Effect.flatMap((media) =>
          media.Details.get(
            MediaAssetId.make(mediaId),
            inWorkspace(workspaceId)
          )
        )
      )
    )
    .pipe(Atom.withReactivity([mediaKey(workspaceId)]));
});

/**
 * One file's details, read once then followed live: for a file still on
 * its way to ready, whose status the server moves on by itself.
 */
export const liveMediaDetails = Atom.family((key: string) => {
  const [workspaceId = "", mediaId = ""] = key.split(" ");
  const assetId = MediaAssetId.make(mediaId);

  return liveView({
    follow: Stream.unwrap(
      MediaApi.Client.pipe(
        Effect.map((media) =>
          media.Details.watch(assetId, inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: [mediaKey(workspaceId)],
    read: MediaApi.Client.pipe(
      Effect.flatMap((media) =>
        media.Details.get(assetId, inWorkspace(workspaceId))
      )
    ),
  });
});

/** The key of one file's details. */
export const detailsKey = (workspaceId: string, mediaId: string) =>
  `${workspaceId} ${mediaId}`;

/** What the workspace's files count against its storage, in bytes, live. */
export const storageUsage = Atom.family((workspaceId: string) => {
  const key = WorkspaceId.make(workspaceId);

  return liveView({
    follow: Stream.unwrap(
      MediaApi.Client.pipe(
        Effect.map((media) => media.Usage.watch(key, inWorkspace(workspaceId)))
      )
    ).pipe(Stream.map(({ state }) => state?.bytes ?? 0)),
    keys: [mediaKey(workspaceId)],
    read: MediaApi.Client.pipe(
      Effect.flatMap((media) => media.Usage.get(key, inWorkspace(workspaceId))),
      Effect.map((usage) => usage?.bytes ?? 0)
    ),
  });
});

/** Deletes a file, then lists the workspace's media again. */
export const deleteMedia = domainRuntime.fn(
  (input: {
    readonly mediaId: string;
    readonly workspaceId: string;
    readonly commandId?: string;
  }) =>
    MediaApi.Client.pipe(
      Effect.flatMap((media) =>
        sendOnce(
          (commandId) =>
            media.DeleteAsset(
              {
                assetId: MediaAssetId.make(input.mediaId),
                workspaceId: WorkspaceId.make(input.workspaceId),
              },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation([mediaKey(input.workspaceId)]))
);

/** Where an upload stands while it runs. */
export interface UploadProgress {
  readonly phase: "preparing" | "sending" | "completing";
  /** How much of the file has gone, from 0 to 1. */
  readonly sent: number;
  /** The media, once the model declared it. */
  readonly media: Option.Option<Media>;
}

const starting: UploadProgress = {
  media: Option.none(),
  phase: "preparing",
  sent: 0,
};

/** The progress of the upload with this id (one per file the uploader takes). */
export const uploadProgress = Atom.family((_id: string) =>
  Atom.make<UploadProgress>(starting)
);

/** A file to upload into a workspace. */
export interface UploadRequest {
  readonly altText: string;
  readonly file: File;
  readonly workspaceId: string;
}

/**
 * The upload with this id: writing a request starts it (again), writing
 * `Atom.Interrupt` cancels it. Its result is the uploaded media. The
 * workspace's media lists refresh when it ends.
 */
export const upload = Atom.family((id: string) =>
  domainRuntime.fn((request: UploadRequest, get) =>
    Effect.gen(function* runUpload() {
      const client = yield* MediaApi.Client;
      const progress = uploadProgress(id);

      get.set(progress, starting);

      const update = (change: Partial<UploadProgress>) => {
        get.set(progress, { ...get(progress), ...change });
      };

      return yield* uploadFile(
        uploadApiOf(client, request.workspaceId, (receipt) => {
          // The library lists the file at once: its first page reads again, waiting for it.
          get.set(lastDeclared(request.workspaceId), receipt);
        }),
        request.file,
        {
          altText: request.altText,
          events: {
            onCompleting: () => {
              update({ phase: "completing", sent: 1 });
            },
            onPrepared: (media) => {
              update({ media: Option.some(media), phase: "sending" });
            },
            onProgress: (sent) => {
              update({ sent });
            },
          },
        }
      ).pipe(
        Effect.provideService(Transfer, browserTransfer),
        Reactivity.mutation([mediaKey(request.workspaceId)])
      );
    })
  )
);

/** A description to save. */
export interface DescribeRequest {
  readonly altText: string;
  readonly mediaId: string;
  readonly workspaceId: string;
}

/**
 * Saves a file's description (empty clears it), one atom per upload or
 * file so that describing one never cancels saving another.
 */
export const describeUpload = Atom.family((_id: string) =>
  domainRuntime.fn(({ altText, mediaId, workspaceId }: DescribeRequest) =>
    MediaApi.Client.pipe(
      Effect.flatMap((media) =>
        sendOnce((commandId) =>
          media.DescribeAsset(
            {
              altText: altText.trim(),
              assetId: MediaAssetId.make(mediaId),
              workspaceId: WorkspaceId.make(workspaceId),
            },
            { ...inWorkspace(workspaceId), commandId }
          )
        )
      ),
      Reactivity.mutation([mediaKey(workspaceId)])
    )
  )
);
