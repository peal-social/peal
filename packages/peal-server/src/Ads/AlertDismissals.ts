import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * Tracks dismissed ads alerts per workspace so `GET /api/v1/ads/alerts`
 * hides alerts a member dismissed and `POST /api/v1/ads/alerts/:alertId/dismiss`
 * persists across requests.
 */
export class AlertDismissals extends Context.Service<
  AlertDismissals,
  {
    readonly list: (workspaceId: WorkspaceId) => Effect.Effect<ReadonlySet<string>>;
    readonly dismiss: (workspaceId: WorkspaceId, alertId: string, now: Date) => Effect.Effect<void>;
  }
>()("Peal/Ads/AlertDismissals") {}

export const MemoryAlertDismissals = Layer.sync(AlertDismissals, () => {
  const byWorkspace = new Map<string, Set<string>>();
  return AlertDismissals.of({
    list: (workspaceId) => Effect.sync(() => new Set(byWorkspace.get(workspaceId) ?? [])),
    dismiss: (workspaceId, alertId) =>
      Effect.sync(() => {
        let set = byWorkspace.get(workspaceId);
        if (set === undefined) {
          set = new Set();
          byWorkspace.set(workspaceId, set);
        }
        set.add(alertId);
      }),
  });
});
