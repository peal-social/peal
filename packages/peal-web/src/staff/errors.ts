import { Cause, Exit, Option, Schema } from "effect";

/** Why a staff action failed, as the Staff.errors catalogue explains it. */
export const StaffErrorKeySchema = Schema.Literals([
  "answeredAlready",
  "banned",
  "creditProblemGone",
  "expired",
  "gone",
  "invalidPeriod",
  "linkGone",
  "notBanned",
  "notBillingWorkspace",
  "notOfficer",
  "notStaff",
  "self",
  "staff",
  "twoStepRequired",
  "unknown",
]);

export type StaffErrorKey = typeof StaffErrorKeySchema.Type;

// The models' refusals, by tag, as the staff's HTTP calls answer them
// (`StaffRefused`): the session's first (nobody signed in, or not staff,
// or staff without the second step the server asks of them), then each
// model's own.
const reasons: ReadonlyMap<string, StaffErrorKey> = new Map([
  ["Unauthorized", "notStaff"],
  ["StaffOnly", "notStaff"],
  ["SecondStepRequired", "twoStepRequired"],
  ["NotOfficer", "notOfficer"],
  ["LinkNotFound", "linkGone"],
  ["NotBillingWorkspace", "notBillingWorkspace"],
  ["CreditProblemNotFound", "creditProblemGone"],
  ["RequestAlreadyAnswered", "answeredAlready"],
  ["InvalidPeriod", "invalidPeriod"],
  // The server's own refusals of an action on an account (its staff routes).
  ["UserNotFound", "gone"],
  ["OwnAccount", "self"],
  ["StaffAccount", "staff"],
  ["AccountBanned", "banned"],
  ["AccountNotBanned", "notBanned"],
  ["BanEnded", "expired"],
]);

const decodeRefused = Schema.decodeUnknownOption(
  Schema.Struct({ _tag: Schema.Literal("StaffRefused"), tag: Schema.String })
);

/** The catalogue key of a refusal's tag; anything else is unknown. */
export const staffErrorKeyOfTag = (tag: string): StaffErrorKey =>
  reasons.get(tag) ?? "unknown";

/**
 * The catalogue key that explains how a staff action ended, or none if it
 * worked. Anything but the models' own refusals, such as the server being
 * down, is unknown.
 */
export const staffErrorKey = <A, E>(
  exit: Exit.Exit<A, E>
): Option.Option<StaffErrorKey> =>
  Exit.isSuccess(exit)
    ? Option.none()
    : Option.some(
        Cause.findErrorOption(exit.cause).pipe(
          Option.flatMap(decodeRefused),
          Option.map(({ tag }) => staffErrorKeyOfTag(tag)),
          Option.getOrElse((): StaffErrorKey => "unknown")
        )
      );
