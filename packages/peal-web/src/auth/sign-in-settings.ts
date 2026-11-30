import { Schema } from "effect";

// What the sign-in pages know of how people sign in on this server: who
// may sign up, the identity providers beside the password, and the way
// this browser last signed in. The former server told these at
// `GET /api/captcha`; the server on the domain models has no such route,
// so the web app reads the same settings as the server, from its own
// environment (`#auth/captcha.ts`).

/**
 * Who may make an account on the server: anyone (`open`), or only an
 * address a workspace invited (`invitation`).
 */
export const SignUpModeSchema = Schema.Literals(["open", "invitation"]);

export type SignUpMode = typeof SignUpModeSchema.Type;

/**
 * The header a sign-up names its invitation in, on a server where accounts
 * are made by invitation (peal-server's `signUpInvitationHeader`).
 */
export const signUpInvitationHeader = "peal-invitation";

/**
 * An identity provider people may sign in and sign up with, besides their
 * password: Google, or the OpenID Connect provider the server's operator
 * set (`oidc`), with the name its button shows.
 */
export interface SignInProvider {
  readonly id: "google" | "oidc";
  readonly name: string;
}

/**
 * The cookie naming how this browser last signed in: with a password
 * (`email`) or a provider's id. The sign-in and sign-up pages offer that
 * way first. The server does not set it yet (MIGRATION.md in this folder),
 * so no way comes first.
 */
export const lastSignInCookie = "peal.last-sign-in";

/** What `lastSignInCookie` may hold. */
export const LastSignInSchema = Schema.Literals(["email", "google", "oidc"]);

export type LastSignIn = typeof LastSignInSchema.Type;
