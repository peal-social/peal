import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { CheckWelcome, WelcomeDue } from "./CheckWelcome.command.ts";
import {
  checks,
  RecordWelcome,
  SkipReason,
  WelcomeExpired,
  WelcomePostponed,
  WelcomeSent,
  WelcomeSkipped,
} from "./RecordWelcome.command.ts";
import { StartWelcome, WelcomeStarted } from "./StartWelcome.command.ts";

/**
 * Where an account's welcome stands: none asked for; waiting for check
 * `check`, which is `due` once its time came; or ended.
 */
export const WelcomeState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Waiting", { check: Schema.Int, due: Schema.Boolean }),
  Schema.TaggedStruct("Ended", {
    outcome: Schema.Union([
      Schema.TaggedStruct("Sent", {}),
      Schema.TaggedStruct("Skipped", { reason: SkipReason }),
      Schema.TaggedStruct("Expired", {}),
    ]),
  }),
]);
export type WelcomeState = typeof WelcomeState.Type;

/**
 * One account's welcome, keyed by its user id: one email at most, checked
 * on a fixed schedule, from its start to about four days on.
 */
export class Welcome extends Domain.Aggregate("Welcome", {
  id: UserId,
  state: WelcomeState,
  initial: { _tag: "Absent" },
  commands: [StartWelcome, CheckWelcome, RecordWelcome],
  keyOf: (command) => command.userId,
  decide: {
    StartWelcome: (s) => (s._tag === "Absent" ? [WelcomeStarted.make()] : []),
    CheckWelcome: (s, cmd) =>
      s._tag === "Waiting" && s.check === cmd.check && !s.due
        ? [WelcomeDue.make({ check: cmd.check })]
        : [],
    RecordWelcome: (s, cmd) => {
      if (s._tag !== "Waiting" || s.check !== cmd.check || !s.due) return [];
      const outcome = cmd.outcome;
      if (outcome._tag === "Sent") return [WelcomeSent.make({ check: cmd.check })];
      if (outcome._tag === "Skipped") {
        return [WelcomeSkipped.make({ check: cmd.check, reason: outcome.reason })];
      }
      return cmd.check < checks.length
        ? [WelcomePostponed.make({ check: cmd.check + 1 })]
        : [WelcomeExpired.make()];
    },
  },
  evolve: {
    WelcomeStarted: () => ({ _tag: "Waiting" as const, check: 1, due: false }),
    WelcomeDue: (s) => (s._tag === "Waiting" ? { ...s, due: true } : s),
    WelcomePostponed: (_, e) => ({ _tag: "Waiting" as const, check: e.check, due: false }),
    WelcomeSent: () => ({ _tag: "Ended" as const, outcome: { _tag: "Sent" as const } }),
    WelcomeSkipped: (_, e) => ({
      _tag: "Ended" as const,
      outcome: { _tag: "Skipped" as const, reason: e.reason },
    }),
    WelcomeExpired: () => ({ _tag: "Ended" as const, outcome: { _tag: "Expired" as const } }),
  },
}) {}
