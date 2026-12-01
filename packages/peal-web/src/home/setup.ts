import { withDisplayVat } from "peal-contract/billing-plans";
import { accountsMonthly, rateCard } from "peal-contract/rate-card";
import type {
  Login,
  SocialPlatform,
} from "peal-domain-social-accounts/Platform";

import type { Connectable } from "#channels/connect-api.ts";
import type { RunStep } from "#channels/connect-run.ts";
import { connectablesOf } from "#components/channels/connect-forms.tsx";

/** What a row of the setup card needs typed before its sign-in. */
export type SetupInput = "instance" | null;

/** One row of the setup card: a platform's sign-in, by one way in. */
export interface SetupOption {
  /** The row's own name, unique on the card. */
  readonly key: string;
  readonly platform: SocialPlatform;
  /** LinkedIn's profile or pages, Instagram's way in; none where a platform has one. */
  readonly login: Login | null;
  readonly input: SetupInput;
}

const isSocial = (platform: string): platform is SocialPlatform =>
  ![
    "wordpress",
    "wordpressCom",
    "devto",
    "hashnode",
    "discord",
    "telegram",
  ].includes(platform);

/**
 * The rows of the setup card: the platforms this server signs in to on
 * their own page, in the order New channel offers them, but those the
 * operator keeps off the card (`hidden`: a platform whose app the platform
 * has not reviewed yet, on whose sign-in page a member would stop).
 * LinkedIn has a row for its profile and one for pages where the server
 * connects both; Instagram signs in the server's first way in. Websites,
 * chats and a sign-in with a secret (Bluesky's app password), which take
 * what is typed on Peal's own page, are left to New channel.
 */
export const setupOptionsOf = (
  connectable: readonly Connectable[],
  hidden: readonly string[]
): readonly SetupOption[] =>
  connectablesOf(connectable).flatMap((platform): SetupOption[] => {
    const offered = connectable.find((each) => each.platform === platform);

    if (
      offered === undefined ||
      offered.signIn !== "page" ||
      !isSocial(platform) ||
      hidden.includes(platform)
    ) {
      return [];
    }

    const logins = offered.logins ?? [];
    const input: SetupInput = offered.server ? "instance" : null;

    if (platform === "linkedin" && logins.length > 1) {
      return logins.map((login) => ({
        input,
        key: `linkedin:${login}`,
        login,
        platform,
      }));
    }

    return [{ input, key: platform, login: logins[0] ?? null, platform }];
  });

/**
 * The run's steps for the rows ticked, in the card's order, with what each
 * row's field holds (trimmed).
 */
const stepOf = (
  { input, key, login, platform }: SetupOption,
  typed: Readonly<Record<string, string>>
): RunStep => {
  const value = (typed[key] ?? "").trim();
  const step: RunStep = login === null ? { platform } : { login, platform };

  return input === null || value === "" ? step : { ...step, instance: value };
};

export const stepsOf = (
  options: readonly SetupOption[],
  ticked: readonly string[],
  typed: Readonly<Record<string, string>>
): readonly RunStep[] =>
  options.flatMap((option) =>
    ticked.includes(option.key) ? [stepOf(option, typed)] : []
  );

/** Whether every ticked row holds what its sign-in needs: a server. */
export const isReady = (
  options: readonly SetupOption[],
  ticked: readonly string[],
  typed: Readonly<Record<string, string>>
): boolean =>
  ticked.length > 0 &&
  options
    .filter(({ key }) => ticked.includes(key))
    .every(
      ({ input, key }) =>
        input !== "instance" || (typed[key] ?? "").trim() !== ""
    );

/** A price in cents excluding VAT, with the VAT pages show beside (France's). */
export interface OfferPrice {
  readonly excluded: number;
  readonly included: number;
}

const priced = (cents: number): OfferPrice => ({
  excluded: cents,
  included: withDisplayVat(cents),
});

/**
 * What the card reads of the billing model, for a member with
 * billing:read: whether this server bills (`Metered`), the social accounts
 * a customer connects for nothing, and, of the customer that pays for the
 * workspace, its plan and the accounts its workspaces hold.
 */
export interface SetupBilling {
  readonly bills: boolean;
  /** `free`, `payAsYouGo` (a payment method given), or a legacy plan. */
  readonly plan: string;
  readonly free: number;
  /** The social accounts connected across the workspaces the customer pays for. */
  readonly held: number;
}

/**
 * What the rows ticked cost, said under the list: free while the billing
 * account stays within its free accounts, what they add a month with a
 * payment method, or that a payment method is needed past the free ones.
 * Nothing on a server that does not bill, nor on a legacy plan, priced by
 * tiers of accounts, which holds its own.
 */
export type SetupCost =
  | { readonly _tag: "free"; readonly free: number }
  | { readonly _tag: "adds"; readonly price: OfferPrice }
  | { readonly _tag: "needsPayment"; readonly free: number };

export const setupCostOf = (
  billing: SetupBilling,
  accounts: number
): SetupCost | null => {
  const legacy = billing.plan !== "free" && billing.plan !== "payAsYouGo";

  if (!billing.bills || legacy || accounts === 0) {
    return null;
  }

  const { free, held } = billing;

  if (billing.plan === "free") {
    return held + accounts <= free
      ? { _tag: "free", free }
      : { _tag: "needsPayment", free };
  }

  const cents =
    accountsMonthly(held + accounts, "usd", rateCard) -
    accountsMonthly(held, "usd", rateCard);

  return cents === 0
    ? { _tag: "free", free }
    : { _tag: "adds", price: priced(cents) };
};

/**
 * Whether X's row is closed: X connects only with a payment method, where
 * the server bills.
 */
export const xNeedsPayment = (billing: SetupBilling | null): boolean =>
  billing !== null && billing.bills && billing.plan === "free";
