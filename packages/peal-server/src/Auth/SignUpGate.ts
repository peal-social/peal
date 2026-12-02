import type { GenericEndpointContext } from "better-auth";
import type { AuthHooks } from "./AuthOptions.ts";
import type { AuthSettings } from "./AuthSettings.ts";

/** The secondary storage's keys of the first account's claim: its counter, and the address that holds it. */
const firstAccountClaim = "peal:first-account";
const firstAccountAddress = "peal:first-account:address";

/** How long a claim on the first account holds while its sign-up finishes, or fails and is tried again. */
const claimSeconds = 600;

/**
 * Whether this address may make the server's first account: while it has
 * none, the first sign-up to ask claims it, in one atomic step of the
 * secondary storage that every process shares (`increment`), for
 * {@link claimSeconds}. Another address asking meanwhile is refused, though
 * the server still counts no account: the user is made after this check,
 * in another statement, and two sign-ups at once would otherwise both see
 * none. The same address asking again (a form sent twice, a password the
 * sign-up refused) is still the one admitted. A claim whose sign-up never
 * finished lapses, and the next asks again.
 */
const claimsFirstAccount = async (ctx: GenericEndpointContext, email: string) => {
  if ((await ctx.context.internalAdapter.countTotalUsers()) !== 0) return false;
  const storage = ctx.context.secondaryStorage;
  // Every server's Better Auth has one (`AuthLive`); without it, the count alone decides.
  if (storage === undefined) return true;
  const address = email.trim().toLowerCase();
  if ((await storage.increment(firstAccountClaim, claimSeconds)) === 1) {
    await storage.set(firstAccountAddress, address, claimSeconds);
    return true;
  }
  return (await storage.get(firstAccountAddress)) === address;
};

/**
 * Whether the server's sign-up mode admits an address, with the invitation
 * the sign-up named: always on an open server; by invitation, a pending
 * invitation to that address, or the server's very first account, to one
 * address only however many ask at once ({@link claimsFirstAccount}).
 */
export const admitsSignUp = async (
  ctx: GenericEndpointContext,
  mode: AuthSettings["signUp"],
  hooks: Pick<AuthHooks, "invited">,
  email: string,
  invitationId: string | undefined,
) => {
  if (mode === "open") return true;
  if (invitationId !== undefined && (await hooks.invited(email, invitationId))) return true;
  return claimsFirstAccount(ctx, email);
};
