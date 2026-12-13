import type { GenericEndpointContext } from "better-auth";
import { APIError, getSessionFromCtx } from "better-auth/api";
import * as Predicate from "effect/Predicate";

/**
 * Better Auth's routes that let an application act as the person, whose
 * tokens would outlive staff acting as them: authorizing a client,
 * agreeing to what it asks or widening what it was agreed to (it is then
 * given it without asking), and approving the command line's sign-in.
 */
const grantsAccess: ReadonlySet<string> = new Set([
  "/device/approve",
  "/oauth2/authorize",
  "/oauth2/consent",
  "/oauth2/continue",
  "/oauth2/update-consent",
]);

/**
 * The routes that change the account itself: its name, language, address
 * and password, and its sessions. Changed in the person's name, each would
 * outlive the impersonation, or end the person's own sessions.
 */
const changesAccount: ReadonlySet<string> = new Set([
  "/change-email",
  "/change-password",
  "/delete-user",
  "/revoke-other-sessions",
  "/revoke-session",
  "/revoke-sessions",
  "/set-password",
  "/update-user",
]);

/** Two-step verification's routes, every one: turning it on or off, its codes, verifying one. */
const twoStepRoutes = "/two-factor/";

/** Whether staff acting as someone are refused a Better Auth route. */
export const refusedWhileImpersonating = (path: string): boolean =>
  grantsAccess.has(path) || changesAccount.has(path) || path.startsWith(twoStepRoutes);

/** The answer to a request staff make as someone that would outlive it. */
export const impersonationRefused = {
  code: "IMPERSONATION_REFUSED",
  message: "Staff acting as someone may not do this.",
} as const;

/**
 * Better Auth's before hook: a browser's request, in a session staff act
 * as someone in, to a route that would outlive it (`refusedWhileImpersonating`)
 * is refused, 403 `IMPERSONATION_REFUSED`. Calls the server makes itself
 * carry no request and pass.
 */
export const refuseImpersonated = async (ctx: GenericEndpointContext): Promise<void> => {
  if (ctx.request === undefined || !refusedWhileImpersonating(ctx.path)) return;
  const session = await getSessionFromCtx(ctx, { disableCookieCache: true });
  const impersonatedBy: unknown = (
    session?.session as { readonly impersonatedBy?: unknown } | undefined
  )?.impersonatedBy;
  if (Predicate.isString(impersonatedBy) && impersonatedBy !== "") {
    throw APIError.from("FORBIDDEN", impersonationRefused);
  }
};
