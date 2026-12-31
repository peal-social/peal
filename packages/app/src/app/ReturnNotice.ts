import { socialPlatformMeta } from "@peal/ui/app";
import type { PealToastItem } from "@peal/ui/app";

const PROVIDER_LABELS = new Map<string, string>([
  ...Object.entries(socialPlatformMeta).map(([id, { label }]) => [id, label] as const),
  ["github", "GitHub"],
  ["google", "Google"],
  ["meta", "Meta Ads"],
]);

const labelOf = (provider: string | null): string =>
  PROVIDER_LABELS.get(provider ?? "") ?? "The account";

const NOTHING_CHANGED = "Access wasn't allowed, so nothing changed.";

/** Why a provider wasn't added to someone's sign-in methods, by the code it comes back with. */
const linkErrorCopy = (code: string): string => {
  if (code === "access_denied") {
    return NOTHING_CHANGED;
  }

  if (code.includes("email")) {
    return "It uses another email address than your Peal account.";
  }

  return code === "account_ownership_conflict"
    ? "Another Peal account already signs in with it."
    : "Try again in a minute.";
};

const CONNECT_ERRORS = new Map<string, string>([
  ["access_denied", NOTHING_CHANGED],
  ["connect_link_exhausted", "This link has been used as often as it can be. Ask for a new one."],
  ["connect_link_invalid", "This link expired or was turned off. Ask for a new one."],
  [
    "invalid_scope_error",
    "The network refused a permission Peal asks for. Check the app's approved permissions.",
  ],
  [
    "missing_required_scope",
    "A permission Peal needs was left out. Connect again and allow all of them.",
  ],
  ["not_authorized", "Only workspace owners can connect accounts."],
  [
    "plan_limit_reached",
    "Your plan has no room for another account. Change it in Settings > Billing.",
  ],
  [
    "temporarily_unavailable",
    "Peal couldn't check this right now. Nothing was connected. Try again in a minute.",
  ],
  ["user_cancelled_authorize", NOTHING_CHANGED],
  ["user_cancelled_login", NOTHING_CHANGED],
]);

const connectErrorCopy = (code: string): string =>
  CONNECT_ERRORS.get(code) ?? `Try again. If it keeps happening, send support this code: ${code}`;

/** What to say when someone comes back from a network, a sign-in provider, or checkout. */
export const readReturnNotice = (
  params: URLSearchParams,
  onSecurityPage: boolean,
): PealToastItem | null => {
  const provider = params.get("connected");
  const connectError = params.get("oauth_error") ?? "";
  const linkError = onSecurityPage ? (params.get("error") ?? "") : "";
  const checkout = params.get("checkout");

  if (linkError.length > 0) {
    return {
      description: linkErrorCopy(linkError),
      id: "toast_link_error",
      title: "Couldn't add this sign-in method",
      tone: "danger",
    };
  }

  if (connectError.length > 0) {
    return {
      description: connectErrorCopy(connectError),
      id: "toast_oauth_error",
      title: `${labelOf(provider)} didn't connect`,
      tone: "danger",
    };
  }

  if (provider !== null && provider.length > 0) {
    return {
      id: "toast_oauth_connected",
      title: `${labelOf(provider)} connected`,
      tone: "success",
    };
  }

  if (checkout === "success") {
    // Stripe's confirmation can still be on its way, so this can't say the plan has changed.
    return {
      description: "Your plan updates here in a moment.",
      id: "toast_checkout_ok",
      title: "Payment received",
      tone: "success",
    };
  }

  return checkout === "cancelled"
    ? { id: "toast_checkout_cancel", title: "Checkout cancelled", tone: "info" }
    : null;
};
