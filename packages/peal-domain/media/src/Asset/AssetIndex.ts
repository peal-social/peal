import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { pageCursor } from "peal-domain-shared/PageCursor";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ContentType, Kind, kindOf } from "./Format.ts";

/**
 * Where a file stands on the list: declared and not checked yet
 * (`pending`), stored and being probed (`uploaded`), `ready`, or `rejected`.
 * A file that expired or was deleted leaves the list.
 */
export const Listed = Schema.Literals(["pending", "uploaded", "ready", "rejected"]);
export type Listed = typeof Listed.Type;

/** One file on its workspace's list: never its name or its description, which are personal data. */
export const AssetRow = Schema.Struct({
  assetId: MediaAssetId,
  workspaceId: WorkspaceId,
  contentType: ContentType,
  byteSize: Schema.Int,
  status: Listed,
  /** Whether the file was made or changed by AI: what the platforms' AI labels are offered from. */
  aiGenerated: Schema.Boolean,
  createdAt: Schema.DateTimeUtc,
});
export type AssetRow = typeof AssetRow.Type;

/** Where a page ends, newest first: the last file's time, then its id. */
const PageEnd = Schema.Struct({ createdAt: Schema.Finite, id: Schema.String });
export type PageEnd = typeof PageEnd.Type;
const PageCursor = pageCursor(PageEnd);

/**
 * What a page is narrowed to beyond its status: the files of one kind, and
 * those whose name holds `name`, letter case aside.
 */
export interface Search {
  readonly kind?: Kind;
  readonly name?: string;
}

/**
 * A file as the projection keeps it: its row, and the name it came with,
 * which only a search reads. A name is personal data: the index holds it
 * only while the file is listed (a deletion, an expiry and an erasure's
 * rewrite remove the row), and never answers it.
 */
export type Indexed = AssetRow & { readonly fileName?: string | null };

/** Whether a file's kind and name match a search. */
export const matches = (
  search: Search,
  contentType: ContentType,
  fileName: string | null | undefined,
): boolean =>
  (search.kind === undefined || kindOf(contentType) === search.kind) &&
  (search.name === undefined ||
    (fileName ?? "").toLocaleLowerCase("en").includes(search.name.toLocaleLowerCase("en")));

export const cursorOf = (row: AssetRow): string =>
  PageCursor.encode({
    createdAt: DateTime.toEpochMillis(row.createdAt),
    id: row.assetId,
  });

/** Where the next page starts; none for a string that is no cursor of this list. */
export const parseCursor = Schema.decodeUnknownOption(PageCursor.codec);

/**
 * Every workspace's files, outside the model: the `AssetLedger` projection
 * writes it and the `List` query reads it. Production backs it with
 * Postgres; stories and tests with memory.
 */
export class AssetIndex extends Context.Service<
  AssetIndex,
  {
    /** Keeps a file just declared, with the name only a search reads; one the index has stays as it is. */
    readonly insert: (row: Indexed) => Effect.Effect<void>;
    /** Moves a file to `status`; an unknown file changes nothing. */
    readonly setStatus: (assetId: MediaAssetId, status: Listed) => Effect.Effect<void>;
    /** Says whether a file was made by AI; an unknown file changes nothing. */
    readonly setAiGenerated: (assetId: MediaAssetId, aiGenerated: boolean) => Effect.Effect<void>;
    /** Forgets a file that expired or was deleted. */
    readonly remove: (assetId: MediaAssetId) => Effect.Effect<void>;
    /**
     * What the workspaces' files count, in bytes: every file listed but a
     * rejected one, uploads not finished yet included. What the server sums
     * for a billing pool's other workspaces.
     */
    readonly bytes: (workspaces: ReadonlyArray<WorkspaceId>) => Effect.Effect<number>;
    /**
     * Where each of these files stands, for those the index has: what the
     * bucket's orphan sweep asks before it deletes a key no file names.
     */
    readonly statuses: (
      assetIds: ReadonlyArray<MediaAssetId>,
    ) => Effect.Effect<ReadonlyMap<MediaAssetId, Listed>>;
    /** One page of a workspace's files, newest first, of one status or all, narrowed by `search`. */
    readonly page: (
      workspaceId: WorkspaceId,
      status: Option.Option<Listed>,
      page: { readonly after: Option.Option<PageEnd>; readonly take: number },
      search?: Search,
    ) => Effect.Effect<Domain.Query.Page<AssetRow>>;
  }
>()("Peal/Media/AssetIndex") {}

const newestFirst = (a: AssetRow, b: AssetRow): number => {
  const diff = DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt);
  if (diff !== 0) return diff;
  if (a.assetId < b.assetId) return 1;
  if (a.assetId > b.assetId) return -1;
  return 0;
};

const after =
  (end: PageEnd) =>
  (row: AssetRow): boolean => {
    const at = DateTime.toEpochMillis(row.createdAt);
    return at < end.createdAt || (at === end.createdAt && row.assetId < end.id);
  };

/** An index in memory, for stories and tests. */
export const memoryAssetIndex = () => {
  const rows = new Map<string, Indexed>();
  return Layer.succeed(AssetIndex, {
    insert: (row) =>
      Effect.sync(() => {
        if (!rows.has(row.assetId)) rows.set(row.assetId, row);
      }),
    setStatus: (assetId, status) =>
      Effect.sync(() => {
        const row = rows.get(assetId);
        if (row !== undefined) rows.set(assetId, { ...row, status });
      }),
    setAiGenerated: (assetId, aiGenerated) =>
      Effect.sync(() => {
        const row = rows.get(assetId);
        if (row !== undefined) rows.set(assetId, { ...row, aiGenerated });
      }),
    remove: (assetId) => Effect.sync(() => void rows.delete(assetId)),
    bytes: (workspaces) =>
      Effect.sync(() =>
        [...rows.values()]
          .filter((row) => row.status !== "rejected" && workspaces.includes(row.workspaceId))
          .reduce((sum, row) => sum + row.byteSize, 0),
      ),
    statuses: (assetIds) =>
      Effect.sync(
        () =>
          new Map(
            assetIds.flatMap((assetId) => {
              const row = rows.get(assetId);
              return row === undefined ? [] : [[assetId, row.status] as const];
            }),
          ),
      ),
    page: (workspaceId, status, page, search = {}) =>
      Effect.sync(() => {
        const found = [...rows.values()]
          .filter(
            (row) =>
              row.workspaceId === workspaceId &&
              Option.match(status, {
                onNone: () => true,
                onSome: (wanted) => wanted === row.status,
              }) &&
              matches(search, row.contentType, row.fileName),
          )
          .sort(newestFirst)
          .filter(Option.match(page.after, { onNone: () => () => true, onSome: after }));
        const entries = found.slice(0, page.take).map(({ fileName: _name, ...row }) => row);
        const last = entries.at(-1);
        return {
          entries,
          cursor: found.length > page.take && last !== undefined ? cursorOf(last) : null,
        };
      }),
  });
};

/** A fresh index in memory each time it is built. */
export const MemoryAssetIndex = Layer.suspend(memoryAssetIndex);
