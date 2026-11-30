import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { ClaimKey } from "./Account/Claim.id.ts";
import type { DisconnectCause } from "./Account/DisconnectAccount.command.ts";
import type { Platform } from "./Platform.ts";
import type { RejectionCause } from "./Token/RejectToken.command.ts";

/** What every fact names: the event it comes from, where and when. Ids, codes and instants only. */
interface Told {
  /** The told event's `<stream>:<seq>`: told twice, each model acts once. */
  readonly eventId: string;
  readonly workspaceId: WorkspaceId;
  readonly occurredAt: DateTime.Utc;
  readonly socialAccountId: SocialAccountId;
  readonly platform: Platform;
}

/**
 * A fact of a social account's life, as the other models hear it:
 *
 * - `Connected`: it joined the workspace (`reconnected` when a member
 *   connected it again, with a new token); `claim` is the platform
 *   account's key, which analytics reads to keep its figures apart.
 * - `Disconnected`: it left, for `cause` (`moved` to another workspace).
 * - `Disabled`, `Enabled`: a member turned it off or back on.
 * - `ReconnectNeeded`: its token stopped working, for `cause`.
 * - `Expiring`: its token cannot be renewed and ends at `expiresAt`.
 */
export type Fact =
  | (Told & { readonly _tag: "Connected"; readonly reconnected: boolean; readonly claim: ClaimKey })
  | (Told & { readonly _tag: "Disconnected"; readonly cause: DisconnectCause })
  | (Told & { readonly _tag: "Disabled" })
  | (Told & { readonly _tag: "Enabled" })
  | (Told & { readonly _tag: "ReconnectNeeded"; readonly cause: RejectionCause | "expired" })
  | (Told & { readonly _tag: "Expiring"; readonly expiresAt: DateTime.Utc });

/**
 * The models that hear of a social account's life: the workspace's webhook
 * endpoints, its members' notices, the inbox (which stops following a
 * social account that left) and analytics (which counts a social
 * account's figures while it is connected). The server sends each model's
 * command under an id made from `eventId`, so a second telling acts once.
 * It answers nothing the model decides on: a port.
 */
export class Announcements extends Context.Service<
  Announcements,
  { readonly announce: (fact: Fact) => Effect.Effect<void> }
>()("Peal/SocialAccounts/Announcements") {}
