import { Option, Schema } from "effect";

// What the server's `POST /api/auth/confirm-email` answers with the
// emailed token: Better Auth's own confirmation, which signs the person in
// (peal-server's Routes.ts). The confirmation page posts it once the
// person presses its button, so opening the link confirms nothing.

const ErrorSchema = Schema.Struct({
  code: Schema.Literals(["INVALID_TOKEN", "TOKEN_EXPIRED"]),
});

const decodeError = Schema.decodeUnknownOption(ErrorSchema);

/**
 * What the confirmation page shows once the server answered: the address
 * confirmed and the person signed in, a link that no longer works
 * (`expired`, `invalid`), or a failure to try again (`failed`).
 */
export type ConfirmationResult = "expired" | "failed" | "invalid" | "signedIn";

/** The result of the route's answer, as Better Auth's client reports it. */
export const confirmationResultOf = (answer: {
  readonly data: unknown;
  readonly error: unknown;
}): ConfirmationResult =>
  answer.error === null || answer.error === undefined
    ? "signedIn"
    : Option.match(decodeError(answer.error), {
        onNone: (): ConfirmationResult => "failed",
        onSome: ({ code }) =>
          code === "TOKEN_EXPIRED" ? "expired" : "invalid",
      });
