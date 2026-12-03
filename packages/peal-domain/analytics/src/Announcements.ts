import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { PostTargetId } from "peal-domain-shared/PostTarget.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Platform } from "./Platform.ts";

/** Fact emitted when fresh metrics are saved for a tracked post or social account. */
export interface AnalyticsSynced {
  readonly eventId: string;
  readonly workspaceId: WorkspaceId;
  readonly kind: "post" | "socialAccount";
  readonly socialAccountId: SocialAccountId;
  readonly platform: Platform;
  readonly targetId: PostTargetId | null;
  readonly syncedAt: DateTime.Utc;
}

/** Outbound announcements from the analytics model (wired to webhooks on the server). */
export class Announcements extends Context.Service<
  Announcements,
  { readonly synced: (fact: AnalyticsSynced) => Effect.Effect<void> }
>()("Analytics/Announcements") {}

/** No-op announcements for tests and hosts without webhooks. */
export const SilentAnnouncements = Layer.succeed(Announcements, {
  synced: () => Effect.void,
});
