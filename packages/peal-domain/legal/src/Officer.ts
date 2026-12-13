import * as Effect from "effect/Effect";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { CurrentOfficer } from "./CurrentOfficer.context.ts";
import { NotOfficer } from "./NotOfficer.rejection.ts";

/**
 * The staff member asking, when they hold the legal role; `NotOfficer`
 * otherwise, for other staff, members, people and the server alike. Staff
 * are staff only in their own session, so this is the officer in person:
 * staff acting as someone arrive as that person, never as staff.
 */
export const officerInPerson = Effect.fn(function* () {
  const actor = yield* CurrentActor;
  const { officer } = yield* CurrentOfficer;
  if (actor._tag !== "Staff" || !officer) return yield* NotOfficer.make();

  return actor.staffId;
});
