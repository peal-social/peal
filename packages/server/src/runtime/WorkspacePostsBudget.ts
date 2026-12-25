import { isFinishedPost, lengthOf, PostStatus, WorkspacePosts } from "@peal/domain";
import * as Context from "effect/Context";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

/**
 * Expected `WorkspacePosts` view generation, matching `@alchemy.run/domain`'s `DurableObjects`
 * `stale` check (`(snapshot.generation ?? 0) < kit.generation`) and Durable Object class naming.
 */
const WORKSPACE_POSTS_GENERATION = WorkspacePosts.definition.version ?? 0;
export const WORKSPACE_POSTS_VIEW_PREFIX =
  WORKSPACE_POSTS_GENERATION > 0
    ? `Peal.WorkspacePostsViewV${String(WORKSPACE_POSTS_GENERATION)}/`
    : "Peal.WorkspacePostsView/";

const POST_SOURCE_PREFIX = "Post/";
const VALID_POST_STATUSES: ReadonlySet<string> = new Set(PostStatus.literals);

const JsonRecord = Schema.Record(Schema.String, Schema.Unknown);
type JsonRecordMap = typeof JsonRecord.Type;

const isJsonRecord = <Value>(value: Value): value is Value & JsonRecordMap =>
  Predicate.isReadonlyObject(value);

const isValidPostStatus = (value: string): value is PostStatus => VALID_POST_STATUSES.has(value);

interface StoredPostRecord {
  readonly status: PostStatus;
}

const isStoredPostRecord = <Value>(value: Value): value is Value & StoredPostRecord =>
  isJsonRecord(value) &&
  Object.hasOwn(value, "status") &&
  Predicate.isString(value["status"]) &&
  isValidPostStatus(value["status"]);

type ExtractedPosts =
  | { readonly _tag: "Empty" }
  | { readonly _tag: "Invalid" }
  | { readonly _tag: "Posts"; readonly posts: JsonRecordMap };

const snapshotMatchesGeneration = (snapshot: JsonRecordMap): boolean => {
  if (!Object.hasOwn(snapshot, "generation")) {
    return WORKSPACE_POSTS_GENERATION === 0;
  }
  const generation = snapshot["generation"];
  return Predicate.isNumber(generation) && generation === WORKSPACE_POSTS_GENERATION;
};

const checkpointsFromSnapshot = <Value>(snapshot: Value): JsonRecordMap | undefined => {
  if (!isJsonRecord(snapshot) || !Object.hasOwn(snapshot, "checkpoints")) {
    return undefined;
  }
  const checkpoints = snapshot["checkpoints"];
  return isJsonRecord(checkpoints) ? checkpoints : undefined;
};

const checkpointOf = (checkpoints: JsonRecordMap | undefined, postId: string): number => {
  if (checkpoints === undefined) {
    return 0;
  }
  const key = `${POST_SOURCE_PREFIX}${postId}`;
  if (!Object.hasOwn(checkpoints, key)) {
    return 0;
  }
  const value = checkpoints[key];
  return Predicate.isNumber(value) ? value : 0;
};

const postsRecordFromSnapshot = <Value>(snapshot: Value): ExtractedPosts => {
  if (
    !isJsonRecord(snapshot) ||
    !snapshotMatchesGeneration(snapshot) ||
    !Object.hasOwn(snapshot, "state")
  ) {
    return { _tag: "Invalid" };
  }
  const state = snapshot["state"];
  if (state === null) {
    return { _tag: "Empty" };
  }
  if (!isJsonRecord(state) || !Object.hasOwn(state, "posts")) {
    return { _tag: "Invalid" };
  }
  const posts = state["posts"];
  return isJsonRecord(posts) ? { _tag: "Posts", posts } : { _tag: "Invalid" };
};

const parseRawJson = (raw: string): Option.Option<JsonRecordMap | null> => {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null) {
      return Option.some(null);
    }
    return isJsonRecord(parsed) ? Option.some(parsed) : Option.none();
  } catch {
    return Option.none();
  }
};

const extractPostIdFromInput = <Value>(entryValue: Value): string | undefined => {
  if (!isJsonRecord(entryValue) || !Object.hasOwn(entryValue, "delivery")) {
    return undefined;
  }
  const delivery = entryValue["delivery"];
  if (!isJsonRecord(delivery) || !Object.hasOwn(delivery, "source")) {
    return undefined;
  }
  const source = delivery["source"];
  if (!Predicate.isString(source) || !source.startsWith(POST_SOURCE_PREFIX)) {
    return undefined;
  }
  const postId = source.slice(POST_SOURCE_PREFIX.length);
  return postId.length > 0 ? postId : undefined;
};

interface OpenPostsIndex {
  checkpoints: JsonRecordMap | undefined;
  readonly openLengthsById: Map<string, number>;
  rawSnapshot: string;
  totalOpenLength: number;
}

interface PendingReservation {
  readonly bytes: number;
  targetSeq: number | undefined;
  readonly token: number;
}

type PostDelta = readonly [postId: string, prevLength: number, nextLength: number];

const buildIndexFromSnapshot = <Value>(
  rawSnapshot: string,
  snapshot: Value,
): OpenPostsIndex | undefined => {
  const extracted = postsRecordFromSnapshot(snapshot);
  if (extracted._tag === "Invalid") {
    return undefined;
  }
  const checkpoints = checkpointsFromSnapshot(snapshot);
  if (extracted._tag === "Empty") {
    return {
      checkpoints,
      openLengthsById: new Map(),
      rawSnapshot,
      totalOpenLength: 0,
    };
  }

  const { posts } = extracted;
  const openLengthsById = new Map<string, number>();
  let totalOpenLength = 0;

  for (const id in posts) {
    if (!Object.hasOwn(posts, id)) {
      continue;
    }
    const post = posts[id];
    if (!isStoredPostRecord(post)) {
      return undefined;
    }
    if (!isFinishedPost(post)) {
      const length = lengthOf(post);
      openLengthsById.set(id, length);
      totalOpenLength += length;
    }
  }

  return { checkpoints, openLengthsById, rawSnapshot, totalOpenLength };
};

const resolveBaseIndex = (
  current: OpenPostsIndex | undefined,
  prevRaw: string | undefined,
): OpenPostsIndex | undefined => {
  if (current !== undefined && current.rawSnapshot === prevRaw) {
    return current;
  }
  if (prevRaw === undefined) {
    return {
      checkpoints: undefined,
      openLengthsById: new Map<string, number>(),
      rawSnapshot: "",
      totalOpenLength: 0,
    };
  }
  return undefined;
};

const computePostDeltas = (
  baseIndex: OpenPostsIndex,
  posts: JsonRecordMap,
  changedPostIds: ReadonlySet<string>,
): readonly PostDelta[] | undefined => {
  const updates: PostDelta[] = [];
  for (const postId of changedPostIds) {
    const prevLength = baseIndex.openLengthsById.get(postId) ?? 0;
    if (!Object.hasOwn(posts, postId)) {
      updates.push([postId, prevLength, 0]);
      continue;
    }
    const post = posts[postId];
    if (!isStoredPostRecord(post)) {
      return undefined;
    }
    const nextLength = isFinishedPost(post) ? 0 : lengthOf(post);
    updates.push([postId, prevLength, nextLength]);
  }
  return updates;
};

const applyPostDeltas = (
  baseIndex: OpenPostsIndex,
  updates: readonly PostDelta[],
  nextRaw: string,
  checkpoints: JsonRecordMap | undefined,
): OpenPostsIndex => {
  for (const [postId, prevLength, nextLength] of updates) {
    baseIndex.totalOpenLength += nextLength - prevLength;
    if (nextLength === 0) {
      baseIndex.openLengthsById.delete(postId);
    } else {
      baseIndex.openLengthsById.set(postId, nextLength);
    }
  }
  baseIndex.rawSnapshot = nextRaw;
  baseIndex.checkpoints = checkpoints;
  return baseIndex;
};

const applyIncrementalCommit = (
  current: OpenPostsIndex | undefined,
  prevRaw: string | undefined,
  nextRaw: string,
  txDelta: WorkspacePostsTxDelta | undefined,
): OpenPostsIndex | undefined => {
  if (
    txDelta === undefined ||
    txDelta.fullReset ||
    txDelta.changedPostIds.size === 0 ||
    txDelta.stagedSnapshot?.encoded !== nextRaw
  ) {
    return undefined;
  }

  const baseIndex = resolveBaseIndex(current, prevRaw);
  if (baseIndex === undefined) {
    return undefined;
  }

  const extracted = postsRecordFromSnapshot(txDelta.stagedSnapshot.value);
  if (extracted._tag === "Invalid") {
    return undefined;
  }
  const checkpoints = checkpointsFromSnapshot(txDelta.stagedSnapshot.value);
  if (extracted._tag === "Empty") {
    return {
      checkpoints,
      openLengthsById: new Map(),
      rawSnapshot: nextRaw,
      totalOpenLength: 0,
    };
  }

  const updates = computePostDeltas(baseIndex, extracted.posts, txDelta.changedPostIds);
  return updates === undefined
    ? undefined
    : applyPostDeltas(baseIndex, updates, nextRaw, checkpoints);
};

const pruneCommittedPending = (
  pendingByPostId: Map<string, PendingReservation>,
  checkpoints: JsonRecordMap | undefined,
  postIds?: ReadonlySet<string>,
): void => {
  if (pendingByPostId.size === 0 || checkpoints === undefined) {
    return;
  }
  const candidates = postIds ?? pendingByPostId.keys();
  for (const postId of candidates) {
    const entry = pendingByPostId.get(postId);
    if (
      entry !== undefined &&
      entry.targetSeq !== undefined &&
      checkpointOf(checkpoints, postId) >= entry.targetSeq
    ) {
      pendingByPostId.delete(postId);
    }
  }
};

const pendingExcessForIndex = (
  pendingByPostId: ReadonlyMap<string, PendingReservation>,
  openLengthsById: ReadonlyMap<string, number>,
  exceptPostId: string,
): number => {
  let extra = 0;
  for (const [postId, entry] of pendingByPostId) {
    if (postId === exceptPostId) {
      continue;
    }
    const committed = openLengthsById.get(postId) ?? 0;
    if (entry.bytes > committed) {
      extra += entry.bytes - committed;
    }
  }
  return extra;
};

const pendingExcessForStoredPosts = (
  pendingByPostId: ReadonlyMap<string, PendingReservation>,
  storedPosts: Readonly<Record<string, { readonly status: PostStatus }>>,
  exceptPostId: string,
): number => {
  let extra = 0;
  for (const [postId, entry] of pendingByPostId) {
    if (postId === exceptPostId) {
      continue;
    }
    if (!Object.hasOwn(storedPosts, postId)) {
      extra += entry.bytes;
      continue;
    }
    const existing = storedPosts[postId];
    if (existing !== undefined && !isFinishedPost(existing)) {
      const committed = lengthOf(existing);
      if (entry.bytes > committed) {
        extra += entry.bytes - committed;
      }
    }
  }
  return extra;
};

export interface PostRoomReservation {
  readonly commit: (streamSeq: number) => void;
  readonly release: () => void;
}

export const noopPostRoomReservation: PostRoomReservation = {
  commit: () => {},
  release: () => {},
};

export interface WorkspacePostsTxDelta {
  readonly changedPostIds: Set<string>;
  fullReset: boolean;
  stagedSnapshot:
    | {
        readonly encoded: string;
        readonly value: JsonRecordMap | null;
      }
    | undefined;
}

export const makeWorkspacePostsTxDelta = (
  parent?: WorkspacePostsTxDelta,
): WorkspacePostsTxDelta => ({
  changedPostIds: new Set(parent?.changedPostIds),
  fullReset: parent?.fullReset ?? false,
  stagedSnapshot: parent?.stagedSnapshot,
});

export const mergeWorkspacePostsTxDelta = (
  parent: WorkspacePostsTxDelta,
  child: WorkspacePostsTxDelta,
): void => {
  parent.fullReset = parent.fullReset || child.fullReset;
  for (const postId of child.changedPostIds) {
    parent.changedPostIds.add(postId);
  }
  parent.stagedSnapshot = child.stagedSnapshot;
};

export interface WorkspacePostsTracker {
  readonly clear: () => void;
  readonly commitSnapshot: (
    prevRaw: string | undefined,
    nextRaw: string,
    txDelta: WorkspacePostsTxDelta | undefined,
  ) => void;
  readonly openPostsLength: (
    rawSnapshot: string | undefined,
    exceptPostId: string,
  ) => Option.Option<number>;
  readonly pendingBytesExcluding: (
    storedPosts: Readonly<Record<string, { readonly status: PostStatus }>>,
    exceptPostId: string,
  ) => number;
  readonly reserve: (postId: string, bytes: number) => PostRoomReservation;
  readonly stageDelete: (txDelta: WorkspacePostsTxDelta, key: string) => void;
  readonly stagePut: <Value>(
    txDelta: WorkspacePostsTxDelta,
    key: string,
    encoded: string,
    value: Value,
  ) => void;
}

/**
 * Maintains an O(1) open-posts length summary plus in-flight post byte reservations for one cached
 * `Peal.WorkspacePostsView/<workspace>` instance. Updated incrementally on committed transactions
 * using only the posts named in the transaction's `in:` deliveries, and cleared on refolds, resets,
 * evictions, or invalidations.
 */
export const makeWorkspacePostsTracker = (): WorkspacePostsTracker => {
  let index: OpenPostsIndex | undefined;
  let nextToken = 0;
  const pendingByPostId = new Map<string, PendingReservation>();

  const clear = (): void => {
    index = undefined;
    pendingByPostId.clear();
  };

  const stageDelete = (txDelta: WorkspacePostsTxDelta, key: string): void => {
    if (key === "snapshot" || key.startsWith("in:")) {
      txDelta.fullReset = true;
      if (key === "snapshot") {
        txDelta.stagedSnapshot = undefined;
      }
    }
  };

  const stagePut = <Value>(
    txDelta: WorkspacePostsTxDelta,
    key: string,
    encoded: string,
    value: Value,
  ): void => {
    if (key.startsWith("in:")) {
      const postId = extractPostIdFromInput(value);
      if (postId === undefined) {
        txDelta.fullReset = true;
      } else {
        txDelta.changedPostIds.add(postId);
      }
      return;
    }

    if (key === "snapshot") {
      if (value === null) {
        txDelta.stagedSnapshot = { encoded, value: null };
      } else if (isJsonRecord(value)) {
        txDelta.stagedSnapshot = { encoded, value };
      } else {
        txDelta.stagedSnapshot = undefined;
      }
    }
  };

  const commitSnapshot = (
    prevRaw: string | undefined,
    nextRaw: string,
    txDelta: WorkspacePostsTxDelta | undefined,
  ): void => {
    index = applyIncrementalCommit(index, prevRaw, nextRaw, txDelta);
    const checkpoints =
      index?.checkpoints ??
      (txDelta?.stagedSnapshot?.encoded === nextRaw
        ? checkpointsFromSnapshot(txDelta.stagedSnapshot.value)
        : undefined);
    pruneCommittedPending(
      pendingByPostId,
      checkpoints,
      txDelta !== undefined && !txDelta.fullReset ? txDelta.changedPostIds : undefined,
    );
  };

  const openPostsLength = (
    rawSnapshot: string | undefined,
    exceptPostId: string,
  ): Option.Option<number> => {
    if (rawSnapshot === undefined) {
      return Option.some(pendingExcessForIndex(pendingByPostId, new Map(), exceptPostId));
    }

    if (index === undefined || index.rawSnapshot !== rawSnapshot) {
      const parsed = parseRawJson(rawSnapshot);
      if (Option.isNone(parsed)) {
        return Option.none();
      }
      const built = buildIndexFromSnapshot(rawSnapshot, parsed.value);
      if (built === undefined) {
        return Option.none();
      }
      index = built;
      pruneCommittedPending(pendingByPostId, index.checkpoints);
    }

    const committed = index.totalOpenLength - (index.openLengthsById.get(exceptPostId) ?? 0);
    const pending =
      pendingByPostId.size === 0
        ? 0
        : pendingExcessForIndex(pendingByPostId, index.openLengthsById, exceptPostId);

    return Option.some(committed + pending);
  };

  const pendingBytesExcluding = (
    storedPosts: Readonly<Record<string, { readonly status: PostStatus }>>,
    exceptPostId: string,
  ): number =>
    pendingByPostId.size === 0
      ? 0
      : pendingExcessForStoredPosts(pendingByPostId, storedPosts, exceptPostId);

  const reserve = (postId: string, bytes: number): PostRoomReservation => {
    nextToken += 1;
    const token = nextToken;
    const previous = pendingByPostId.get(postId);
    const entry: PendingReservation = { bytes, targetSeq: undefined, token };
    pendingByPostId.set(postId, entry);

    return {
      commit: (streamSeq: number) => {
        const current = pendingByPostId.get(postId);
        if (current?.token !== token) {
          return;
        }
        if (checkpointOf(index?.checkpoints, postId) >= streamSeq) {
          pendingByPostId.delete(postId);
          return;
        }
        current.targetSeq = streamSeq;
      },
      release: () => {
        if (pendingByPostId.get(postId)?.token !== token) {
          return;
        }
        if (
          previous?.targetSeq !== undefined &&
          checkpointOf(index?.checkpoints, postId) < previous.targetSeq
        ) {
          pendingByPostId.set(postId, previous);
          return;
        }
        pendingByPostId.delete(postId);
      },
    };
  };

  return {
    clear,
    commitSnapshot,
    openPostsLength,
    pendingBytesExcluding,
    reserve,
    stageDelete,
    stagePut,
  };
};

export interface WorkspacePostsBudgetShape {
  /**
   * Returns the open posts JSON length for `workspaceId` excluding `exceptPostId` (including
   * in-flight reservations not yet committed to the view) when the workspace's `WorkspacePosts`
   * view snapshot is cached and loaded in memory. Returns `Option.none()` when the view is not yet
   * loaded or was invalidated, so the caller falls back to reading the view directly.
   */
  readonly openPostsLength: (workspaceId: string, exceptPostId: string) => Option.Option<number>;
  /**
   * Returns in-flight reserved bytes for posts in `workspaceId` (excluding `exceptPostId`) that
   * are not yet reflected in `storedPosts`.
   */
  readonly pendingBytesExcluding: (
    workspaceId: string,
    storedPosts: Readonly<Record<string, { readonly status: PostStatus }>>,
    exceptPostId: string,
  ) => number;
  /**
   * Reserves `bytes` for an in-flight `CreatePost` or `UpdatePost` on `(workspaceId, postId)`.
   */
  readonly reserve: (workspaceId: string, postId: string, bytes: number) => PostRoomReservation;
}

/** Fast O(1) open-posts length lookup backed by the Postgres runtime's cached view snapshots. */
export class WorkspacePostsBudget extends Context.Service<
  WorkspacePostsBudget,
  WorkspacePostsBudgetShape
>()("Peal/WorkspacePostsBudget") {}
