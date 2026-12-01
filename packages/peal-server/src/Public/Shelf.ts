import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import { answer, atSurface } from "./Domain.ts";

/** What a workspace saves, by the publishing model's word for each kind. */
export type ShelfKind = "queue" | "tag" | "signature" | "set";

/**
 * The ids of one kind of what a workspace saved, oldest first, read from
 * the publishing model's `Shelf` as the request's caller: the model judges
 * whether they may read the workspace's posts.
 */
export const shelved = (workspaceId: WorkspaceId, kind: ShelfKind, headers: Headers.Headers) =>
  Effect.flatMap(PublishingApi.Client, (publishing) =>
    publishing.Shelf.get(workspaceId, { headers: atSurface("api", headers) }).pipe(
      answer({}),
      Effect.map((shelf): ReadonlyArray<string> => (shelf === null ? [] : shelf[kind])),
    ),
  );
