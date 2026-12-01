import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * A fact of an endpoint, as the workspace's members hear it: Peal turned
 * it off (`failing` too long, or `gone`), or a delivery to it failed for
 * good today (told once a day per endpoint). Its id, and its `host`, the
 * one part of its address that names no secret of the receiver's (null
 * once the endpoint is gone); never its whole address, whose path or
 * query may hold one.
 */
export type Fact =
  | {
      readonly _tag: "Disabled";
      readonly eventId: string;
      readonly workspaceId: WorkspaceId;
      readonly endpointId: string;
      readonly host: string | null;
      readonly reason: "failing" | "gone";
    }
  | {
      readonly _tag: "DeliveriesFailing";
      readonly eventId: string;
      readonly workspaceId: WorkspaceId;
      readonly endpointId: string;
      readonly host: string | null;
      readonly day: string;
    };

/**
 * The models that hear of an endpoint's trouble: the notices of the
 * members who manage webhooks. The server sends `IssueNotice` under an id
 * made from `eventId`, so a second telling tells once. A port.
 */
export class Announcements extends Context.Service<
  Announcements,
  { readonly announce: (fact: Fact) => Effect.Effect<void> }
>()("Peal/Webhooks/Announcements") {}
