import * as Domain from "@alchemy.run/domain";
import { UserId } from "peal-domain-shared/User.id";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { DigestTurnedOff } from "../Digest/DigestTurnedOff.event.ts";
import { DigestOpened, OpenDigest } from "../Digest/OpenDigest.command.ts";
import { DigestFailed, DigestSent, DigestSkipped, RecordDigest } from "../Digest/RecordDigest.command.ts";
import { StopDigest } from "../Digest/StopDigest.command.ts";
import { Week, weekOf } from "../Digest/Week.ts";
import { owner } from "../Owner.ts";
import { changed, defaultEmail, Email } from "./Email.ts";
import { ChoosePreferences, DigestTurnedOn, PreferencesChosen } from "./ChoosePreferences.command.ts";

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
        (Object.keys(email) as ReadonlyArray<keyof Email>).every((category) => email[category] === s.email[category]);
      if (same) return [];
      const digest =
        email.weeklyDigest && !s.email.weeklyDigest
          ? [new DigestTurnedOn({ generation: s.generation + 1 })]
          : !email.weeklyDigest && s.email.weeklyDigest
            ? [new DigestTurnedOff()]
            : [];
      return [new PreferencesChosen({ email, everyPost }), ...digest];
    }),
    StopDigest: (s, cmd) =>
      s.email.weeklyDigest && cmd.generation === s.generation ? [new DigestTurnedOff()] : [],
    OpenDigest: (s, _, { now }) =>
      s.email.weeklyDigest && s.opened !== weekOf(now) ? [new DigestOpened({ week: weekOf(now) })] : [],
    RecordDigest: (s, cmd) => {
      if (cmd.week !== s.opened || cmd.week === s.recorded) return [];
      const outcome = cmd.outcome;
      return outcome._tag === "Sent"
        ? [new DigestSent({ week: cmd.week })]
        : outcome._tag === "Skipped"
          ? [new DigestSkipped({ week: cmd.week, reason: outcome.reason })]
          : [new DigestFailed({ week: cmd.week, reason: outcome.reason })];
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
