import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { type Month, monthsTouched } from "../Ceiling/Month.ts";
import type { TimeZone } from "../TimeZone.ts";
import { type Budget, commitmentOf } from "./Budget.ts";
import { reachesEu, type SpecialAdCategory, type Targeting } from "./Targeting.ts";

/** The shortest run: a day. A daily budget needs a longer one, as Meta asks. */
export const minRun = Duration.hours(24);

/** The longest run Peal takes. */
export const maxRunDays = 90;

/** How far ahead a run may start. */
export const maxStartAheadDays = 30;

/**
 * Why a boost as asked cannot be made, found before anything is counted or
 * sent: each names the field at fault. The old server's names, kept.
 */
export const Violation = Schema.Literals([
  "budgetEmpty",
  "endsBeforeStart",
  "runTooShort",
  "runTooLong",
  "startsTooFarAhead",
  "ageRange",
  "specialCategory",
  "beneficiaryRequired",
]);
export type Violation = typeof Violation.Type;

/** What a member asks a boost to be, as far as its plan goes. */
export interface Ask {
  readonly budget: Budget;
  readonly startsAt: DateTime.Utc | null;
  readonly endsAt: DateTime.Utc;
  readonly targeting: Targeting;
  readonly specialAdCategory: SpecialAdCategory;
  readonly beneficiary: string | null;
  readonly payer: string | null;
}

/** A boost that passed Peal's rules: its run, the months it touches, and what it commits. */
export interface Plan {
  readonly startsAt: DateTime.Utc;
  readonly endsAt: DateTime.Utc;
  readonly months: ReadonlyArray<Month>;
  readonly committed: number;
}

const runViolations = (
  ask: Ask,
  startsAt: DateTime.Utc,
  now: DateTime.Utc,
): ReadonlyArray<Violation> => {
  if (
    DateTime.isLessThanOrEqualTo(ask.endsAt, startsAt) ||
    DateTime.isLessThanOrEqualTo(ask.endsAt, now)
  ) {
    return ["endsBeforeStart"];
  }
  const run = DateTime.distance(startsAt, ask.endsAt);
  const tooShort =
    ask.budget._tag === "Daily"
      ? Duration.isLessThanOrEqualTo(run, minRun)
      : Duration.isLessThan(run, minRun);
  return [
    ...(tooShort ? (["runTooShort"] as const) : []),
    ...(Duration.isGreaterThan(run, Duration.days(maxRunDays)) ? (["runTooLong"] as const) : []),
    ...(Duration.isGreaterThan(DateTime.distance(now, startsAt), Duration.days(maxStartAheadDays))
      ? (["startsTooFarAhead"] as const)
      : []),
  ];
};

/**
 * Checks a boost against Peal's own rules, in the account's time zone, and
 * says what it commits. Nothing here asks the network: a boost is validated
 * in Peal, never by a trial request, which networks count as a write. A run
 * asked to start in the past starts now.
 */
export const planOf = (
  ask: Ask,
  timeZone: TimeZone,
  now: DateTime.Utc,
):
  | { readonly _tag: "Plan"; readonly plan: Plan }
  | { readonly _tag: "Invalid"; readonly violations: ReadonlyArray<Violation> } => {
  const startsAt =
    ask.startsAt !== null && DateTime.isGreaterThan(ask.startsAt, now) ? ask.startsAt : now;
  const violations: ReadonlyArray<Violation> = [
    ...(ask.budget.amount > 0 ? [] : (["budgetEmpty"] as const)),
    ...runViolations(ask, startsAt, now),
    ...(ask.targeting.ageMin > ask.targeting.ageMax ? (["ageRange"] as const) : []),
    ...(ask.specialAdCategory === "none" ? [] : (["specialCategory"] as const)),
    ...(reachesEu(ask.targeting) && (ask.beneficiary === null || ask.payer === null)
      ? (["beneficiaryRequired"] as const)
      : []),
  ];
  if (violations.length > 0) return { _tag: "Invalid", violations };
  return {
    _tag: "Plan",
    plan: {
      startsAt,
      endsAt: ask.endsAt,
      months: monthsTouched(startsAt, ask.endsAt, timeZone),
      committed: commitmentOf(ask.budget, startsAt, ask.endsAt, timeZone),
    },
  };
};

/** Where a run asked to start in the past starts: now. */
export const startOf = (ask: Pick<Ask, "startsAt">, now: DateTime.Utc): DateTime.Utc =>
  ask.startsAt !== null && DateTime.isGreaterThan(ask.startsAt, now) ? ask.startsAt : now;

/** Whether a boost breaks none of Peal's rules. */
export const isValid = (ask: Ask, timeZone: TimeZone, now: DateTime.Utc): boolean =>
  planOf(ask, timeZone, now)._tag === "Plan";

/** The rules a boost breaks, none when it is valid. */
export const violationsOf = (
  ask: Ask,
  timeZone: TimeZone,
  now: DateTime.Utc,
): ReadonlyArray<Violation> => {
  const planned = planOf(ask, timeZone, now);
  return planned._tag === "Invalid" ? planned.violations : [];
};

/** The calendar months of the account's zone a valid boost's run touches. */
export const monthsOf = (ask: Ask, timeZone: TimeZone, now: DateTime.Utc): ReadonlyArray<Month> =>
  monthsTouched(startOf(ask, now), ask.endsAt, timeZone);

/** What a valid boost commits against the ceiling. */
export const committedOf = (ask: Ask, timeZone: TimeZone, now: DateTime.Utc): number =>
  commitmentOf(ask.budget, startOf(ask, now), ask.endsAt, timeZone);
