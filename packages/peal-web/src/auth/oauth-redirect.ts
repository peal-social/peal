import { Schema } from "effect";

/**
 * Better Auth's answer during an OAuth authorization: the page to go to
 * next (the workspace picker, the consent page, or the client's redirect
 * URI). `AuthService` validates the URL scheme and hands it to the Effect UI
 * navigation command.
 */
export const OAuthRedirectSchema = Schema.Struct({
  redirect: Schema.Literal(true),
  url: Schema.String,
});

export const isOAuthRedirect = Schema.is(OAuthRedirectSchema);
