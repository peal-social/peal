import type * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { answer, atSurface } from "./Domain.ts";

/** What a workspace saves, by the publishing model's word for each kind. */
export type ShelfKind = "queue" | "tag" | "signature" | "set";

type PublishingClient = Domain.Api.ClientOf<typeof PublishingApi>;

/**
 * The workspace's full shelf state, read from `Shelf` through `from`
 * (the caller's client by default, or `PostAnswers` after a command).
 */
export const shelfOf = (
  workspaceId: WorkspaceId,
  headers: Headers.Headers,
  from?: PublishingClient,
) =>
  (from === undefined ? PublishingApi.Client : Effect.succeed(from)).pipe(
    Effect.flatMap((publishing) =>
      publishing.Shelf.get(workspaceId, { headers: atSurface("api", headers) }).pipe(answer({})),
    ),
  );

/**
 * The workspace's default queue id, or null when no default queue is set.
 */
export const defaultQueueOf = (
  workspaceId: WorkspaceId,
  headers: Headers.Headers,
  from?: PublishingClient,
) =>
  shelfOf(workspaceId, headers, from).pipe(
    Effect.map((shelf): QueueId | null =>
      shelf === null || shelf.defaultQueue === null ? null : QueueId.make(shelf.defaultQueue),
    ),
  );

/**
 * The ids of one kind of what a workspace saved, oldest first, read from
 * the publishing model's `Shelf` as the request's caller: the model judges
 * whether they may read the workspace's posts.
 */
export const shelved = (workspaceId: WorkspaceId, kind: ShelfKind, headers: Headers.Headers) =>
  shelfOf(workspaceId, headers).pipe(
    Effect.map((shelf): ReadonlyArray<string> => (shelf === null ? [] : shelf[kind])),
  );
