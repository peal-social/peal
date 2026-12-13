import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { DigestTurnedOff } from "../Digest/DigestTurnedOff.event.ts";
import { DigestOpened, OpenDigest } from "../Digest/OpenDigest.command.ts";
import {
  DigestFailed,
  DigestSent,
  DigestSkipped,
  RecordDigest,
} from "../Digest/RecordDigest.command.ts";
import { StopDigest } from "../Digest/StopDigest.command.ts";
import { Week, weekOf } from "../Digest/Week.ts";
import { owner } from "../Owner.ts";
import {
  ChoosePreferences,
  DigestTurnedOn,
  PreferencesChosen,
} from "./ChoosePreferences.command.ts";
import { changed, defaultEmail, Email } from "./Email.ts";

/**
 * A person's choices, and where their weekly digest stands: how many times
 * it was turned on, the last week opened, and the last week whose run
 * ended.
 */
export const PreferencesState = Schema.Struct({
  email: Email,
  everyPost: Schema.Boolean,
  generation: Schema.Int,
  opened: Schema.NullOr(Week),
  recorded: Schema.NullOr(Week),
});
export type PreferencesState = typeof PreferencesState.Type;

/**
 * One person's notification choices, across every workspace they belong
 * to, keyed by their user id. A person who never chose holds the defaults.
 */
export class Preferences extends Domain.Aggregate("Preferences", {
  id: UserId,
  state: PreferencesState,
  initial: { email: defaultEmail, everyPost: false, generation: 0, opened: null, recorded: null },
  commands: [ChoosePreferences, StopDigest, OpenDigest, RecordDigest],
  keyOf: (command) => command.userId,
  decide: {
    ChoosePreferences: Effect.fn(function* (s, cmd) {
      yield* owner(cmd.userId, true);

      const email = cmd.email === undefined ? s.email : changed(s.email, cmd.email);
      const everyPost = cmd.everyPost ?? s.everyPost;
      const same =
        everyPost === s.everyPost &&
        (Object.keys(email) as ReadonlyArray<keyof Email>).every(
          (category) => email[category] === s.email[category],
        );
      if (same) return [];
      const chosen = PreferencesChosen.make({ email, everyPost });
      if (email.weeklyDigest && !s.email.weeklyDigest) {
        return [chosen, DigestTurnedOn.make({ generation: s.generation + 1 })];
      }
      if (!email.weeklyDigest && s.email.weeklyDigest) {
        return [chosen, DigestTurnedOff.make()];
      }
      return [chosen];
    }),
    StopDigest: (s, cmd) =>
      s.email.weeklyDigest && cmd.generation === s.generation ? [DigestTurnedOff.make()] : [],
    OpenDigest: (s, _, { now }) =>
      s.email.weeklyDigest && s.opened !== weekOf(now)
        ? [DigestOpened.make({ week: weekOf(now) })]
        : [],
    RecordDigest: (s, cmd) => {
      if (cmd.week !== s.opened || cmd.week === s.recorded) return [];
      const outcome = cmd.outcome;
      if (outcome._tag === "Sent") return [DigestSent.make({ week: cmd.week })];
      if (outcome._tag === "Skipped") {
        return [DigestSkipped.make({ week: cmd.week, reason: outcome.reason })];
      }
      return [DigestFailed.make({ week: cmd.week, reason: outcome.reason })];
    },
  },
  evolve: {
    PreferencesChosen: (s, e) => ({ ...s, email: e.email, everyPost: e.everyPost }),
    DigestTurnedOn: (s, e) => ({ ...s, generation: e.generation }),
    DigestTurnedOff: (s) => ({ ...s, email: { ...s.email, weeklyDigest: false } }),
    DigestOpened: (s, e) => ({ ...s, opened: e.week }),
    DigestSent: (s, e) => ({ ...s, recorded: e.week }),
    DigestSkipped: (s, e) => ({ ...s, recorded: e.week }),
    DigestFailed: (s, e) => ({ ...s, recorded: e.week }),
  },
  reply: { ChoosePreferences: (s) => ({ email: s.email, everyPost: s.everyPost }) },
}) {}
