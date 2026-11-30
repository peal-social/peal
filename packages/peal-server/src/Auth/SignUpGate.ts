import type { GenericEndpointContext } from "better-auth";
import type { AuthHooks } from "./AuthOptions.ts";
import type { AuthSettings } from "./AuthSettings.ts";

/**
 * Whether the server's sign-up mode admits an address, with the invitation
 * the sign-up named: always on an open server; by invitation, a pending
 * invitation to that address, or the server's very first account.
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
  return (await ctx.context.internalAdapter.countTotalUsers()) === 0;
};
