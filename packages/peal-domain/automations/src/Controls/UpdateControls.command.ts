import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** Per-ad-account automation safety controls: kill switch and daily budget raise limit. */
export const AdAccountControl = Schema.Struct({
  paused: Schema.Boolean,
  /** Maximum cumulative daily budget raise percent (0-1000); null for no percentage cap. */
  dailyRaiseLimitPercent: Schema.NullOr(Schema.Number.check(Schema.isGreaterThanOrEqualTo(0))),
  /** Maximum cumulative daily budget raise in minor units; null for no flat cap. */
  dailyRaiseLimitAmount: Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
});
export type AdAccountControl = typeof AdAccountControl.Type;

/** Recorded when workspace-wide automation controls change. */
export class ControlsUpdated extends Domain.Event("ControlsUpdated", {
  paused: Schema.Boolean,
  defaultDailyRaiseLimitPercent: Schema.NullOr(Schema.Number),
}) {}

/** Update global workspace automation kill switch and default daily raise limit. */
export class UpdateControls extends Domain.Command(
  "UpdateControls",
  {
    middleware: [Session, Audited],
    input: {
      workspaceId: WorkspaceId,
      paused: Schema.optionalKey(Schema.Boolean),
      defaultDailyRaiseLimitPercent: Schema.Number.check(
        Schema.isBetween({ minimum: 0, maximum: 1000 }),
      ).pipe(Schema.NullOr, Schema.optionalKey),
    },
    events: [ControlsUpdated],
    rejects: [MissingPermission],
    reply: {
      paused: Schema.Boolean,
      defaultDailyRaiseLimitPercent: Schema.NullOr(Schema.Number),
    },
  },
  {
    description:
      "Updates global automation controls for the workspace (kill switch and default daily raise limit). Needs automations:controls.",
  },
) {}

/** Recorded when per-ad-account automation controls change. */
export class AdAccountControlUpdated extends Domain.Event("AdAccountControlUpdated", {
  adAccountId: Schema.String,
  control: AdAccountControl,
}) {}

/** Update kill switch or daily raise limit for a specific ad account. */
export class UpdateAdAccountControl extends Domain.Command(
  "UpdateAdAccountControl",
  {
    middleware: [Session, Audited],
    input: {
      workspaceId: WorkspaceId,
      adAccountId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
      paused: Schema.optionalKey(Schema.Boolean),
      dailyRaiseLimitPercent: Schema.Number.check(
        Schema.isBetween({ minimum: 0, maximum: 1000 }),
      ).pipe(Schema.NullOr, Schema.optionalKey),
      dailyRaiseLimitAmount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(
        Schema.NullOr,
        Schema.optionalKey,
      ),
    },
    events: [AdAccountControlUpdated],
    rejects: [MissingPermission],
    reply: {
      adAccountId: Schema.String,
      control: AdAccountControl,
    },
  },
  {
    description:
      "Updates per-ad-account automation kill switch and daily raise limit. Needs automations:controls.",
  },
) {}

/** Recorded when a workspace's automations are paused or resumed due to `automationRuns` billing allowance. */
export class AllowancePauseChanged extends Domain.Event("AllowancePauseChanged", {
  paused: Schema.Boolean,
  reason: Schema.NullOr(Schema.String),
}) {}

/** Internal command setting or clearing the billing-allowance pause flag for a workspace. */
export class SetAllowancePause extends Domain.Command(
  "SetAllowancePause",
  {
    input: {
      workspaceId: WorkspaceId,
      paused: Schema.Boolean,
      reason: Schema.NullOr(Schema.String),
    },
    events: [AllowancePauseChanged],
  },
  {
    description:
      "Pauses or resumes a workspace's automations when its automationRuns allowance is exhausted or restored.",
  },
) {}

/** Recorded when workspace controls are cleared during workspace erasure. */
export class ControlsErased extends Domain.Event("ControlsErased", {}) {}

/** Internal command erasing a workspace's automation controls. */
export class EraseControls extends Domain.Command(
  "EraseControls",
  {
    input: { workspaceId: WorkspaceId },
    events: [ControlsErased],
  },
  {
    description: "Erases a workspace's automation controls during workspace erasure.",
  },
) {}
