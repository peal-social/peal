import type { BetterAuthOptions } from "better-auth";
import { getOAuthState } from "better-auth/api";
import * as DateTime from "effect/DateTime";
import * as Predicate from "effect/Predicate";
import type { AuthHooks } from "./AuthOptions.ts";
import type { SignUpMode } from "./AuthSettings.ts";
import { admitsSignUp } from "./SignUpGate.ts";

type ValidateUserInfo = NonNullable<NonNullable<BetterAuthOptions["user"]>["validateUserInfo"]>;

/**
 * The codes a provider's sign-in is refused with, written into the address
 * the browser is sent back to (`?error=<code>`), which the web app says in
 * words.
 */
export const providerRefusals = {
  /** The provider did not say it confirmed the address (`email_verified`). */
  unverified: "provider_email_unverified",
  /** What the provider gave as the address is none. */
  invalid: "provider_email_invalid",
  /** Google confirmed the address once but is not its authority: neither Gmail nor a domain it manages (`hd`). */
  notAuthoritative: "provider_email_not_authoritative",
  /** The account has two-step verification: it signs in with its password and its code. */
  twoStepPassword: "two_step_password",
  /** The server makes accounts by invitation, and none went to the address. */
  invitationOnly: "sign_up_by_invitation",
  /** The account is banned, or could not be read. */
  banned: "account_banned",
} as const;

/**
 * Whether Google is the authority for an address, as its guide to ID tokens
 * says: a Gmail address, or one of the domain Google Workspace manages it
 * for (`hd`). For any other, the mailbox may have changed hands since.
 */
export const googleVouchesFor = (email: string, hd: string | undefined) => {
  const address = email.trim().toLowerCase();
  const domain = address.slice(address.lastIndexOf("@") + 1);
  return address.endsWith("@gmail.com") || (hd !== undefined && hd.trim().toLowerCase() === domain);
};

const isAddress = (email: string) =>
  email.length <= 254 && /^[^\s@\p{Cc}]+@[^\s@\p{Cc}]+\.[^\s@\p{Cc}]+$/u.test(email);

const refusal = (error: string) => ({ error });

/**
 * Who a sign-in provider lets in, before Better Auth makes an account, links
 * a provider's identity or signs one in again. Other ways in keep their own
 * rules.
 *
 * 1. The provider confirmed the address, on every action, and Google is its
 *    authority (`googleVouchesFor`).
 * 2. An account with two-step verification signs in with its password: a
 *    provider's sign-in has no second step.
 * 3. A new account passes the server's sign-up mode, with the invitation
 *    the sign-up page put in the sign-in's state.
 */
export const admitProviderUser =
  (mode: SignUpMode, hooks: Pick<AuthHooks, "invited">): ValidateUserInfo =>
  async ({ user, source }, ctx) => {
    if (source.method !== "oauth") return undefined;
    if (user.emailVerified !== true) return refusal(providerRefusals.unverified);
    const email = Predicate.isString(user.email) ? user.email : undefined;
    if (email === undefined || !isAddress(email)) return refusal(providerRefusals.invalid);
    const rawHd = source.oauth?.profile?.["hd"];
    if (
      source.oauth?.providerId === "google" &&
      !googleVouchesFor(email, Predicate.isString(rawHd) ? rawHd : undefined)
    ) {
      return refusal(providerRefusals.notAuthoritative);
    }
    if (source.action === "create-user") {
      const state = (await getOAuthState().catch(() => null)) as {
        readonly invitationId?: unknown;
      } | null;
      const rawInvitationId = state?.invitationId;
      const invitationId = Predicate.isString(rawInvitationId) ? rawInvitationId : undefined;
      const admitted = await admitsSignUp(ctx, mode, hooks, email, invitationId).catch(() => false);
      return admitted ? undefined : refusal(providerRefusals.invitationOnly);
    }
    if (!Predicate.isString(user.id)) return refusal(providerRefusals.banned);
    const account = (await ctx.context.internalAdapter.findUserById(user.id).catch(() => null)) as {
      readonly banned?: boolean | null;
      readonly banExpires?: Date | null;
      readonly twoFactorEnabled?: boolean | null;
    } | null;
    if (account === null) return refusal(providerRefusals.banned);
    const banned =
      account.banned === true &&
      (account.banExpires == null ||
        account.banExpires.getTime() > DateTime.toEpochMillis(DateTime.nowUnsafe()));
    if (banned) return refusal(providerRefusals.banned);
    return account.twoFactorEnabled === true
      ? refusal(providerRefusals.twoStepPassword)
      : undefined;
  };
