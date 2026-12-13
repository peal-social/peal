import * as DateTime from "effect/DateTime";
import * as Match from "effect/Match";
import * as Option from "effect/Option";

// What staff may do to an account, read before Better Auth is asked: the
// former staff console's rules, kept.

/** What staff do to an account from the console. */
export type AccountAction =
  | "ban"
  | "unban"
  | "impersonate"
  | "signOut"
  | "resendConfirmation"
  | "resetTwoStep";

/** What the rules read of the account staff act on. */
export interface AccountTarget {
  readonly userId: string;
  /** Whether a ban holds now. */
  readonly banned: boolean;
  /** Whether the account is staff's (it holds the `admin` role). */
  readonly staff: boolean;
  /** Whether its address is confirmed. */
  readonly confirmed: boolean;
  /** Whether it signs in with a second step. */
  readonly twoStep: boolean;
}

/**
 * Why the console refuses an action, as the route answers it (409, with
 * the refusal's tag, `refusalTags`, and `reason`):
 * - `self`: staff never ban, nor act as, themselves;
 * - `staff`: staff never act as other staff, who would then act with
 *   their rights;
 * - `banned`: an account a ban holds cannot sign in, nor be signed in as;
 * - `notBanned`: no ban to lift;
 * - `expired`: a ban ends in the future, if it ends;
 * - `confirmed`: an address confirmed already needs no confirmation;
 * - `noTwoStep`: an account without a second step has none to reset.
 *
 * Staff sign out every session of, and reset the second step of, anyone
 * but themselves (their own are their settings'), and never another
 * staff member's second step, which guards the console.
 */
export type ActionRefusal =
  | "self"
  | "staff"
  | "banned"
  | "notBanned"
  | "expired"
  | "confirmed"
  | "noTwoStep";

/** Each refusal's tag, as the route answers it and the staff's audit log keeps it. */
export const refusalTags: Readonly<Record<ActionRefusal, string>> = {
  self: "OwnAccount",
  staff: "StaffAccount",
  banned: "AccountBanned",
  notBanned: "AccountNotBanned",
  expired: "BanEnded",
  confirmed: "AddressConfirmed",
  noTwoStep: "NoSecondStep",
};

/** Whether a ban that ends at `expiresAt`, if it ends, still holds at `now`. */
export const banHolds = (
  banned: boolean,
  expiresAt: Option.Option<DateTime.Utc>,
  now: DateTime.Utc,
): boolean =>
  banned &&
  Option.match(expiresAt, {
    onNone: () => true,
    onSome: (end) => DateTime.isGreaterThan(end, now),
  });

/** What staff ask for, with what the rules read of it. */
export type RuledRequest =
  | { readonly action: "ban"; readonly expiresAt: Option.Option<DateTime.Utc> }
  | {
      readonly action: "unban" | "impersonate" | "signOut" | "resendConfirmation" | "resetTwoStep";
    };

/** Why staff may not do `action` to `target` at `now`; none when they may. */
export const refusalOf = (
  staffId: string,
  target: AccountTarget,
  request: RuledRequest,
  now: DateTime.Utc,
): Option.Option<ActionRefusal> => {
  if (request.action === "ban") {
    if (target.userId === staffId) return Option.some("self");
    if (target.banned) return Option.some("banned");
    return Option.exists(request.expiresAt, (end) => !DateTime.isGreaterThan(end, now))
      ? Option.some("expired")
      : Option.none();
  }
  return Match.value(request.action).pipe(
    Match.withReturnType<Option.Option<ActionRefusal>>(),
    Match.literalsExhaustive({
      unban: () => (target.banned ? Option.none() : Option.some("notBanned")),
      impersonate: () => {
        if (target.userId === staffId) return Option.some("self");
        if (target.staff) return Option.some("staff");
        return target.banned ? Option.some("banned") : Option.none();
      },
      signOut: () => (target.userId === staffId ? Option.some("self") : Option.none()),
      resendConfirmation: () => (target.confirmed ? Option.some("confirmed") : Option.none()),
      resetTwoStep: () => {
        if (target.userId === staffId) return Option.some("self");
        if (target.staff) return Option.some("staff");
        return target.twoStep ? Option.none() : Option.some("noTwoStep");
      },
    }),
  );
};
