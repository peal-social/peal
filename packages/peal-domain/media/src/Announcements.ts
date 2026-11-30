import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** What every fact names: the event it comes from, where and when. Ids, codes and instants only. */
interface Told {
  /** The told event's `<stream>:<seq>`: told twice, each model acts once. */
  readonly eventId: string;
  readonly workspaceId: WorkspaceId;
  readonly occurredAt: DateTime.Utc;
  readonly assetId: MediaAssetId;
}

/**
 * What became of an upload, as the workspace's webhook endpoints hear it:
 * `Ready` once probed and usable (with its content type), `Failed` once it
 * was refused or could not be read for good (with the reason's code). Never
 * its name, its description or its bytes.
 */
export type Fact =
  | (Told & { readonly _tag: "Ready"; readonly contentType: string })
  | (Told & { readonly _tag: "Failed"; readonly reason: string });

/**
 * The models that hear what became of a workspace's uploads: its webhook
 * endpoints. The server sends `PublishEvent` under an id made from
 * `eventId`, so a second telling publishes once. A port.
 */
export class Announcements extends Context.Service<
  Announcements,
  { readonly announce: (fact: Fact) => Effect.Effect<void> }
>()("Peal/Media/Announcements") {}
