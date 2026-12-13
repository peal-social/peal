import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  AcknowledgementClaimed,
  AcknowledgementsWithheld,
  acknowledgementsPerDay,
  acknowledgementWindowMillis,
  ClaimAcknowledgement,
} from "./ClaimAcknowledgement.command.ts";
import { RecipientKey } from "./Sender.ts";

const Claims = Schema.Array(
  Schema.Struct({ claim: Schema.NonEmptyString, at: Schema.DateTimeUtc }),
);
type Claims = typeof Claims.Type;

/** The claims made in the day before `now`. */
const within = (claims: Claims, now: DateTime.Utc): Claims =>
  claims.filter(
    ({ at }) =>
      DateTime.toEpochMillis(now) - DateTime.toEpochMillis(at) < acknowledgementWindowMillis,
  );

/**
 * One address the form's acknowledgements go to, by its keyed pseudonym:
 * the acknowledgements it was sent in the last day, so it is never sent
 * more than `acknowledgementsPerDay`. It holds no address.
 */
export class Recipient extends Domain.Aggregate(
  "Recipient",
  {
    id: RecipientKey,
    state: Schema.Struct({ claims: Claims }),
    initial: { claims: [] },
    commands: [ClaimAcknowledgement],
    keyOf: (command) => command.recipient,
    decide: {
      ClaimAcknowledgement: Effect.fn(function* (s, cmd, { now }) {
        const recent = within(s.claims, now);
        if (recent.some(({ claim }) => claim === cmd.claim)) return [];
        if (recent.length >= acknowledgementsPerDay) return yield* AcknowledgementsWithheld.make();

        return [AcknowledgementClaimed.make({ claim: cmd.claim, at: now })];
      }),
    },
    evolve: {
      AcknowledgementClaimed: (s, e) => ({
        claims: [...within(s.claims, e.at), { claim: e.claim, at: e.at }],
      }),
    },
    invariants: {
      NeverMoreThanADay: (s) => s.claims.length <= acknowledgementsPerDay,
    },
  },
  {
    description: "An address the form's acknowledgements go to, by pseudonym: at most five a day.",
  },
) {}
