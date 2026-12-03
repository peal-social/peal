import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import type { PostId } from "peal-domain-shared/Post.id";
import type { UserId } from "peal-domain-shared/User.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Network } from "./Network.ts";

/** What every fact names: the event it comes from, where and when. Ids, amounts, codes and instants only. */
interface Told {
  /** The told event's `<stream>:<seq>`: told twice, each model acts once. */
  readonly eventId: string;
  readonly workspaceId: WorkspaceId;
  readonly occurredAt: DateTime.Utc;
}

/**
 * A fact of the ads, as the other models hear it. Never who a boost is
 * shown to, who it is for or who pays:
 *
 * - `BoostChanged`: a boost started, may be spending (`unconfirmed`),
 *   failed (with its reason's code), was stopped, or completed; with its
 *   budget, what it commits and who asked for it.
 * - `ReconnectNeeded`: a network refused a person's sign-in: its ad
 *   accounts are not read again until that person signs in again.
 */
export type Fact =
  | (Told & {
      readonly _tag: "BoostChanged";
      readonly change:
        | "started"
        | "unconfirmed"
        | "failed"
        | "stopped"
        | "completed"
        | "paused"
        | "resumed";
      readonly boostId: string;
      readonly postId: PostId;
      readonly adAccountId: string;
      readonly budget: { readonly amount: number; readonly kind: "total" | "daily" };
      readonly committed: number;
      readonly currency: string;
      readonly endsAt: DateTime.Utc;
      readonly reason: string | null;
      readonly requestedBy: string;
    })
  | (Told & {
      readonly _tag: "ReconnectNeeded";
      readonly network: Network;
      readonly userId: UserId;
    });

/**
 * The models that hear of the ads' facts: the workspace's webhook
 * endpoints and its owners' and the asker's notices. The server sends each
 * model's command under an id made from `eventId`, so a second telling
 * acts once. A port.
 */
export class Announcements extends Context.Service<
  Announcements,
  { readonly announce: (fact: Fact) => Effect.Effect<void> }
>()("Peal/Ads/Announcements") {}
