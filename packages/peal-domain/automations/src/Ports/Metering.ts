import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** Result of claiming one `automationRuns` billing unit for a run. */
export type MeteringClaimResult =
  | { readonly _tag: "Allowed" }
  | { readonly _tag: "Paused"; readonly reason: string; readonly resetsAt: DateTime.Utc | null };

/**
 * Billing metering port for `automationRuns`: idempotent per-run metering
 * (`automationRuns:<runId>`) and workspace pause check when allowance is
 * exhausted without a payment method.
 */
export class Metering extends Context.Service<
  Metering,
  {
    readonly checkAllowance: (workspaceId: WorkspaceId) => Effect.Effect<MeteringClaimResult>;
    readonly claimRun: (args: {
      readonly workspaceId: WorkspaceId;
      readonly runId: string;
      readonly at: DateTime.Utc;
    }) => Effect.Effect<MeteringClaimResult>;
  }
>()("Peal/Automations/Metering") {}

/** Unmetered default for self-hosted deployments and unit stories. */
export const Unmetered = Layer.succeed(
  Metering,
  Metering.of({
    checkAllowance: () => Effect.succeed({ _tag: "Allowed" }),
    claimRun: () => Effect.succeed({ _tag: "Allowed" }),
  }),
);
