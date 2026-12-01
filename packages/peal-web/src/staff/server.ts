import { Effect, Option, Schema } from "effect";
import { notFound } from "next/navigation";
import { cache } from "react";

import { serverStaff, staffQuery, StaffRefused } from "#api/staff.ts";
import type { StaffFailure } from "#api/staff.ts";
import { currentUser, requestCookie } from "#auth/session.ts";
import { holdsRole } from "#staff/roles.ts";

type Target = Effect.Success<ReturnType<typeof serverStaff>>;

/** Who opens the console. */
export type ConsoleVisitor =
  | {
      readonly _tag: "staff";
      readonly email: string;
      /** Whether they hold the legal role too, so answer authorities' requests. */
      readonly legal: boolean;
    }
  // Staff whose account lacks the second step this server asks of them.
  | { readonly _tag: "twoStepRequired" };

const StandingAnswer = Schema.Struct({ staffId: Schema.String });

/**
 * Who opens the console, read once per request: staff (the account's
 * roles hold `admin`) in their own session, never staff acting as
 * someone. Anyone else gets the not-found page, as the server's staff
 * calls answer them nothing. Whether they answer legal requests, or must
 * first turn on two-step verification, is the legal model's `Standing`,
 * whose session refuses staff without the second step the server asks of
 * them (`PEAL_STAFF_TWO_STEP`) before it says whether they are officers.
 */
export const consoleVisitor = cache(async (): Promise<ConsoleVisitor> => {
  const visitor = await currentUser();
  const cookie = await requestCookie();

  const staff = visitor.pipe(
    Option.filter(
      ({ impersonatedBy, user }) =>
        impersonatedBy === null && holdsRole(user.role, "admin")
    )
  );

  if (Option.isNone(staff) || cookie === null) {
    notFound();
  }

  const standing = await Effect.runPromise(
    serverStaff(cookie).pipe(
      Effect.flatMap((target) =>
        staffQuery(target, {
          input: {},
          model: "legal",
          name: "Standing",
          success: StandingAnswer,
        })
      ),
      Effect.map(() => "officer" as const),
      Effect.catchTag("StaffRefused", ({ tag }) =>
        Effect.succeed(tag === "SecondStepRequired" ? tag : ("staff" as const))
      ),
      Effect.orElseSucceed(() => "staff" as const)
    )
  );

  return standing === "SecondStepRequired"
    ? { _tag: "twoStepRequired" }
    : {
        _tag: "staff",
        email: staff.value.user.email,
        legal: standing === "officer",
      };
});

/**
 * For the console's Server Components: what the staff calls answer, read
 * with the visitor's cookie from the server at PEAL_API_URL. A refusal
 * that says the visitor is not staff, or not an officer, gets the
 * not-found page; any other failure goes to the error page.
 */
export const staffRead = async <A>(
  read: (target: Target) => Effect.Effect<A, StaffFailure>
): Promise<A> => {
  const cookie = await requestCookie();

  if (cookie === null) {
    notFound();
  }

  const answered = await Effect.runPromise(
    serverStaff(cookie).pipe(
      Effect.flatMap(read),
      Effect.map(Option.some),
      Effect.catchIf(
        (failure): failure is StaffRefused =>
          failure instanceof StaffRefused &&
          ["NotOfficer", "StaffOnly", "Unauthorized"].includes(failure.tag),
        () => Effect.succeedNone
      ),
      Effect.timeout("10 seconds")
    )
  );

  return Option.getOrElse(answered, () => notFound());
};
