import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { controlAutomations } from "../Permissions.ts";
import {
  AdAccountControl,
  AdAccountControlUpdated,
  AllowancePauseChanged,
  ControlsErased,
  ControlsUpdated,
  EraseControls,
  SetAllowancePause,
  UpdateAdAccountControl,
  UpdateControls,
} from "./UpdateControls.command.ts";

/** Workspace-level automation safety controls state. */
export const ControlsState = Schema.Struct({
  /** Manual kill switch pausing all automations in the workspace. */
  paused: Schema.Boolean,
  /** Automatic pause set when `automationRuns` allowance is exhausted without a payment method. */
  allowancePaused: Schema.Boolean,
  allowancePauseReason: Schema.NullOr(Schema.String),
  defaultDailyRaiseLimitPercent: Schema.NullOr(Schema.Finite),
  adAccounts: Schema.Record(Schema.String, AdAccountControl),
});
export type ControlsState = typeof ControlsState.Type;

export const initialControls: ControlsState = {
  paused: false,
  allowancePaused: false,
  allowancePauseReason: null,
  defaultDailyRaiseLimitPercent: 20,
  adAccounts: {},
};

export const foldControls = {
  ControlsUpdated: (s: ControlsState, e: ControlsUpdated): ControlsState => ({
    ...s,
    paused: e.paused,
    defaultDailyRaiseLimitPercent: e.defaultDailyRaiseLimitPercent,
  }),
  AdAccountControlUpdated: (s: ControlsState, e: AdAccountControlUpdated): ControlsState => ({
    ...s,
    adAccounts: { ...s.adAccounts, [e.adAccountId]: e.control },
  }),
  AllowancePauseChanged: (s: ControlsState, e: AllowancePauseChanged): ControlsState => ({
    ...s,
    allowancePaused: e.paused,
    allowancePauseReason: e.reason,
  }),
  ControlsErased: (): ControlsState => initialControls,
};

/**
 * Workspace-scoped automation kill switches, allowance pause state, and
 * per-ad-account daily budget raise limits.
 */
export class Controls extends Domain.Aggregate(
  "Controls",
  {
    id: WorkspaceId,
    state: ControlsState,
    initial: initialControls,
    commands: [UpdateControls, UpdateAdAccountControl, SetAllowancePause, EraseControls],
    keyOf: (cmd) => cmd.workspaceId,
    decide: {
      UpdateControls: Effect.fn(function* (s, cmd) {
        yield* memberWith(controlAutomations, cmd.workspaceId);

        const paused = cmd.paused ?? s.paused;
        const defaultDailyRaiseLimitPercent =
          cmd.defaultDailyRaiseLimitPercent === undefined
            ? s.defaultDailyRaiseLimitPercent
            : cmd.defaultDailyRaiseLimitPercent;
        return [ControlsUpdated.make({ paused, defaultDailyRaiseLimitPercent })];
      }),
      UpdateAdAccountControl: Effect.fn(function* (s, cmd) {
        yield* memberWith(controlAutomations, cmd.workspaceId);

        const prev = s.adAccounts[cmd.adAccountId] ?? {
          paused: false,
          dailyRaiseLimitPercent: s.defaultDailyRaiseLimitPercent,
          dailyRaiseLimitAmount: null,
        };
        const control: AdAccountControl = {
          paused: cmd.paused ?? prev.paused,
          dailyRaiseLimitPercent:
            cmd.dailyRaiseLimitPercent === undefined
              ? prev.dailyRaiseLimitPercent
              : cmd.dailyRaiseLimitPercent,
          dailyRaiseLimitAmount:
            cmd.dailyRaiseLimitAmount === undefined
              ? prev.dailyRaiseLimitAmount
              : cmd.dailyRaiseLimitAmount,
        };
        return [AdAccountControlUpdated.make({ adAccountId: cmd.adAccountId, control })];
      }),
      SetAllowancePause: (s, cmd) =>
        s.allowancePaused === cmd.paused && s.allowancePauseReason === cmd.reason
          ? []
          : [AllowancePauseChanged.make({ paused: cmd.paused, reason: cmd.reason })],
      EraseControls: () => [ControlsErased.make()],
    },
    evolve: {
      ControlsUpdated: (s, e) => foldControls.ControlsUpdated(s, e),
      AdAccountControlUpdated: (s, e) => foldControls.AdAccountControlUpdated(s, e),
      AllowancePauseChanged: (s, e) => foldControls.AllowancePauseChanged(s, e),
      ControlsErased: () => foldControls.ControlsErased(),
    },
    reply: {
      UpdateControls: (s) => ({
        paused: s.paused,
        defaultDailyRaiseLimitPercent: s.defaultDailyRaiseLimitPercent,
      }),
      UpdateAdAccountControl: (s, events) => {
        const updated = events.find((e) => e._tag === "AdAccountControlUpdated");
        const adAccountId = updated?.adAccountId ?? "";
        return {
          adAccountId,
          control: updated?.control ??
            s.adAccounts[adAccountId] ?? {
              paused: false,
              dailyRaiseLimitPercent: s.defaultDailyRaiseLimitPercent,
              dailyRaiseLimitAmount: null,
            },
        };
      },
    },
  },
  {
    description:
      "Workspace global and per-ad-account automation kill switches, allowance pause state, and daily raise limits.",
  },
) {}
