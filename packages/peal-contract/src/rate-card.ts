import { Schema } from "effect";
import { displayVatRate } from "./billing-plans.ts";
import { ByteCountSchema } from "./int64.ts";

export { withDisplayVat } from "./billing-plans.ts";

const describe = <S extends Schema.Top>(schema: S, description: string) =>
  schema.annotateKey({ description });

export const MeterSchema = Schema.Literals([
  "assistantRequests",
  "assistantImages",
  "outboundMessages",
  "managedAds",
  "automationRuns",
  "xApi",
]).annotate({
  description:
    "What a billing account pays for by use, each with a monthly allowance across every workspace it pays for. `assistantRequests`, `assistantImages`: writing assistant requests and images on the server's provider, never with a workspace's own; `outboundMessages`: inbox messages sent, comment replies included; `managedAds`: managed ads active in the month; `automationRuns`: automation, sequence, workflow, and ad-rule runs executed; `xApi`: calls to X's API, at X's rates.",
  identifier: "Meter",
});

export type Meter = typeof MeterSchema.Type;

/**
 * The currencies prices are listed in: US dollars only. Customers elsewhere
 * may pay in their own currency at checkout, converted by Stripe.
 */
export const PriceCurrencySchema = Schema.Literals(["usd"]).annotate({
  identifier: "PriceCurrency",
});

export type PriceCurrency = typeof PriceCurrencySchema.Type;

export const AccountBandSchema = Schema.Struct({
  monthly: describe(
    Schema.Int,
    "What each account of the band costs a month, in cents excluding tax.",
  ),
  upTo: describe(
    Schema.NullOr(Schema.Int),
    "The last account the band holds, counted from a billing account's first. Null for no end.",
  ),
}).annotate({
  description: "A band of the account ladder: the accounts up to `upTo`, each at `monthly`.",
  identifier: "AccountBand",
});

export type AccountBand = typeof AccountBandSchema.Type;

export const UnitPriceSchema = Schema.Struct({
  cents: describe(Schema.Int, "The price, in cents excluding tax."),
  per: describe(Schema.Int, "How many units the price is for."),
}).annotate({
  description: "A unit price: `cents` for every `per` units.",
  identifier: "UnitPrice",
});

export type UnitPrice = typeof UnitPriceSchema.Type;

const unitPrice = (meter: string) =>
  describe(UnitPriceSchema, `The price of ${meter} past the allowance.`);

export const PricesSchema = Schema.Struct({
  accounts: describe(
    Schema.Struct({
      bands: describe(
        Schema.Array(AccountBandSchema),
        "The ladder's bands, from the first account.",
      ),
    }),
    "The graduated ladder of connected accounts, from a billing account's first.",
  ),
  meters: describe(
    Schema.Struct({
      assistantImages: unitPrice("the writing assistant's images"),
      assistantRequests: unitPrice("the writing assistant's requests"),
      automationRuns: unitPrice("automation runs"),
      managedAds: unitPrice("managed ads"),
      outboundMessages: unitPrice("inbox messages sent"),
      xApi: unitPrice("X's API calls"),
    }),
    "The price of each unit past a meter's allowance.",
  ),
}).annotate({
  description: "What is priced in one currency: the account ladder and each meter.",
  identifier: "Prices",
});

export type Prices = typeof PricesSchema.Type;

export const MeterTermsSchema = Schema.Struct({
  allowance: describe(
    Schema.Int,
    "The units included with a payment method (per connected account when `perAccountCap` is set, with a 1-account minimum).",
  ),
  allowanceWithout: describe(
    Schema.Int,
    "The units included without a payment method: past them, the meter pauses.",
  ),
  ceiling: describe(
    Schema.NullOr(Schema.Int),
    "What may be spent past the allowance unless the account changes it, in cents. Null where there is no ceiling.",
  ),
  perAccountCap: describe(
    Schema.optionalKey(Schema.Int),
    "When set, `allowance` scales per connected account (using the month's peak, at least 1) up to this many accounts.",
  ),
}).annotate({
  description: "A meter's terms, per billing account and calendar month (UTC).",
  identifier: "MeterTerms",
});

export type MeterTerms = typeof MeterTermsSchema.Type;

const meterTerms = (meter: string) => describe(MeterTermsSchema, `The terms of ${meter}.`);

const xRate = (call: string) =>
  describe(Schema.Int, `X's rate for ${call}, in thousandths of a dollar.`);

// The server's billing context holds it (src/billing/domain/rate-card.ts,
// the source; a test keeps them equal).
export const RateCardSchema = Schema.Struct({
  apiRequestsPerMinute: describe(
    Schema.Struct({
      onRequest: describe(Schema.Int, "The rate limit staff may set for a workspace on request."),
      withoutPaymentMethod: describe(
        Schema.Int,
        "The rate limit of a billing account without a payment method.",
      ),
    }),
    "API requests a minute, per key and per application. With a payment method, the server's setting decides.",
  ),
  assistant: describe(
    Schema.Struct({
      margin: describe(Schema.Int, "The margin added to the assistant's cost, in percent."),
    }),
    "How the writing assistant's prices are made: its cost, plus a margin.",
  ),
  daysPerMonth: describe(
    Schema.Int,
    "An account-day costs this fraction of an account's monthly rate.",
  ),
  displayVatRate: describe(
    Schema.Int,
    "The VAT rate, in percent, of the amount pages show beside the price: France's.",
  ),
  meters: describe(
    Schema.Struct({
      assistantImages: meterTerms("the writing assistant's images"),
      assistantRequests: meterTerms("the writing assistant's requests"),
      automationRuns: meterTerms("automation runs"),
      managedAds: meterTerms("managed ads"),
      outboundMessages: meterTerms("inbox messages sent"),
      xApi: meterTerms("X's API calls"),
    }),
    "Each meter's allowances and ceiling.",
  ),
  prices: describe(
    Schema.Struct({
      usd: describe(PricesSchema, "The prices in US dollars."),
    }),
    "The prices, by currency: US dollars only.",
  ),
  storage: describe(
    Schema.Struct({
      minimum: describe(
        ByteCountSchema,
        "The least a billing account with a payment method may store.",
      ),
      perAccount: describe(
        ByteCountSchema,
        "What each connected account adds, with a payment method.",
      ),
      withoutPaymentMethod: describe(
        ByteCountSchema,
        "What a billing account without a payment method may store.",
      ),
    }),
    "Media stored across the billing account, in decimal bytes (fair use).",
  ),
  unverifiedCeiling: describe(
    Schema.Int,
    "The most accounts a billing account connects until it paid an invoice.",
  ),
  x: describe(
    Schema.Struct({
      defaultCeiling: describe(
        Schema.Int,
        "What a billing account spends on X a month unless it changes it, in cents.",
      ),
      rates: describe(
        Schema.Struct({
          dmCreate: xRate("sending a direct message"),
          dmEventRead: xRate("reading a direct message event"),
          ownedRead: xRate("reading the account's own data"),
          postCreate: xRate("creating a post"),
          postCreateWithUrl: xRate("creating a post with a link"),
          postRead: xRate("reading a post"),
          userRead: xRate("reading a user"),
        }),
        "X's published pay-per-use rates, in thousandths of a dollar.",
      ),
      ratesReadOn: describe(
        Schema.String.annotate({ format: "date" }),
        "The UTC day the rates were read on X's developer pricing page, which carries no date of its own, as `2026-11-20`.",
      ),
    }),
    "X's API, which X bills per call and Peal passes through at X's rates.",
  ),
}).annotate({
  description:
    "Every price, band, allowance and default of per-account pricing. Prices are cents excluding tax, billed monthly for the month past; every allowance is per billing account, across the workspaces it pays for.",
  identifier: "RateCard",
});

export type RateCard = typeof RateCardSchema.Type;

const gigabytes = (count: number): number => count * 1_000_000_000;

/**
 * The API's requests a minute, per key and per application, with a payment
 * method on Peal Cloud: the server's `PEAL_API_REQUESTS_PER_MINUTE` unless
 * set otherwise (the server's `defaultRequestsPerMinute`, kept equal by a
 * test). The rate card holds the two others: without a payment method,
 * and on request.
 */
export const defaultApiRequestsPerMinute = 600;

/**
 * Recommended defaults awaiting confirmation: the X ceiling, the
 * account ceiling before a first paid invoice and the API's rate limits.
 */
const awaitingDecision = {
  apiRequestsPerMinute: { onRequest: 1200, withoutPaymentMethod: 60 },
  assistantMargin: 30,
  unverifiedCeiling: 100,
  xCeiling: 2500,
} as const;

/**
 * The meters whose allowance and price are placeholders until the owner
 * confirms them: none remain unconfirmed.
 */
export const unconfirmedMeters: readonly Meter[] = [];

/** Peal Cloud's rate card. */
export const rateCard: RateCard = {
  apiRequestsPerMinute: awaitingDecision.apiRequestsPerMinute,
  assistant: { margin: awaitingDecision.assistantMargin },
  daysPerMonth: 30,
  displayVatRate,
  meters: {
    // Peal's own provider needs a payment method, scales per connected account
    // (capped at 100 accounts), and stops at the allowance unless the account sets a ceiling.
    assistantImages: {
      allowance: 6,
      allowanceWithout: 0,
      ceiling: 0,
      perAccountCap: 100,
    },
    assistantRequests: {
      allowance: 100,
      allowanceWithout: 0,
      ceiling: 0,
      perAccountCap: 100,
    },
    automationRuns: {
      allowance: 2_000,
      allowanceWithout: 2_000,
      ceiling: null,
    },
    managedAds: { allowance: 500, allowanceWithout: 500, ceiling: null },
    outboundMessages: {
      allowance: 10_000,
      allowanceWithout: 10_000,
      ceiling: null,
    },
    // X needs a payment method: nothing is included.
    xApi: {
      allowance: 0,
      allowanceWithout: 0,
      ceiling: awaitingDecision.xCeiling,
    },
  },
  prices: {
    usd: {
      accounts: {
        bands: [
          { monthly: 0, upTo: 2 },
          { monthly: 400, upTo: 10 },
          { monthly: 200, upTo: 100 },
          { monthly: 100, upTo: null },
        ],
      },
      meters: {
        assistantImages: {
          cents: 8,
          per: 1,
        },
        assistantRequests: {
          cents: 1,
          per: 1,
        },
        automationRuns: {
          cents: 200,
          per: 1_000,
        },
        managedAds: { cents: 1, per: 1 },
        outboundMessages: { cents: 100, per: 10_000 },
        // A unit is a thousandth of a dollar of X's rates.
        xApi: { cents: 1, per: 10 },
      },
    },
  },
  // Fair use across the billing account, decided: 1 GB without a
  // payment method; with one, 5 GB per connected account, 5 GB at least.
  storage: {
    minimum: gigabytes(5),
    perAccount: gigabytes(5),
    withoutPaymentMethod: gigabytes(1),
  },
  unverifiedCeiling: awaitingDecision.unverifiedCeiling,
  x: {
    defaultCeiling: awaitingDecision.xCeiling,
    rates: {
      dmCreate: 15,
      dmEventRead: 10,
      ownedRead: 1,
      postCreate: 15,
      postCreateWithUrl: 200,
      postRead: 5,
      userRead: 10,
    },
    ratesReadOn: "2026-11-14",
  },
};

/**
 * `count` when it is a whole number, zero or more. Anything else is a bug
 * in the caller, never a price: it is refused, the same way everywhere.
 */
const counted = (count: number): number => {
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new RangeError(`Expected a count, got ${count}`);
  }

  return count;
};

/** `numerator / denominator`, rounded half up, for whole numbers. */
const roundedHalfUp = (numerator: number, denominator: number): number =>
  Math.floor((2 * numerator + denominator) / (2 * denominator));

/** How many of `quantity` fall in each band, its bounds times `scale`. */
const unitsByBand = (
  bands: readonly AccountBand[],
  quantity: number,
  scale: number,
): readonly { readonly band: AccountBand; readonly units: number }[] =>
  bands.map((band, index) => {
    const from = (bands[index - 1]?.upTo ?? 0) * scale;
    const to = band.upTo === null ? quantity : band.upTo * scale;

    return { band, units: Math.max(0, Math.min(quantity, to) - from) };
  });

/**
 * The accounts a billing account connects for nothing, without a payment
 * method: the ladder's first bands that cost nothing (2).
 */
export const freeAccountsOf = (
  card: RateCard = rateCard,
  currency: PriceCurrency = "usd",
): number => {
  let free = 0;

  for (const { monthly, upTo } of card.prices[currency].accounts.bands) {
    if (monthly !== 0 || upTo === null) {
      break;
    }

    free = upTo;
  }

  return free;
};

/**
 * The examples the pricing pages work out, the same on every page: a
 * month with each of `fullMonths` accounts connected all month, and a part
 * month with `partMonth.allMonth` accounts connected all month and one
 * more for each of `partMonth.forDays` days.
 */
export const pricingExamples = {
  fullMonths: [2, 5, 10, 20, 50, 100, 1000],
  partMonth: { allMonth: 10, forDays: [7, 7] },
} as const satisfies {
  readonly fullMonths: readonly number[];
  readonly partMonth: {
    readonly allMonth: number;
    readonly forDays: readonly number[];
  };
};

/** The account-days of `pricingExamples.partMonth` under `card`. */
export const partMonthAccountDays = (card: RateCard = rateCard): number =>
  pricingExamples.partMonth.allMonth * card.daysPerMonth +
  pricingExamples.partMonth.forDays.reduce((sum, days) => sum + days, 0);

/** What `accounts` connected all month cost, in cents: 10 cost 3,200. */
export const accountsMonthly = (
  accounts: number,
  currency: PriceCurrency = "usd",
  card: RateCard = rateCard,
): number =>
  unitsByBand(card.prices[currency].accounts.bands, counted(accounts), 1).reduce(
    (sum, { band, units }) => sum + units * band.monthly,
    0,
  );

/**
 * What `accountDays` cost, in cents: each band's rate divided by
 * `daysPerMonth` per account-day, the band's bounds multiplied by it, and
 * each band's amount rounded to the cent, as Stripe's sandbox invoices
 * bill a graduated price (61, 62, 63, 301, 3,001, 3,002, 3,005 and 3,200
 * account-days, to the cent). A band's fractions are thirds, so half up,
 * half even and rounding the total give the same amounts for this ladder:
 * those invoices do not tell them apart.
 */
export const accountsCharge = (
  accountDays: number,
  currency: PriceCurrency = "usd",
  card: RateCard = rateCard,
): number =>
  unitsByBand(card.prices[currency].accounts.bands, counted(accountDays), card.daysPerMonth).reduce(
    (sum, { band, units }) => sum + roundedHalfUp(units * band.monthly, card.daysPerMonth),
    0,
  );

/**
 * The monthly allowance of `meter` for a billing account with `peakAccounts`
 * peak connected accounts in the current UTC month. Without a payment method,
 * returns `allowanceWithout`; with one, scales by `clamp(peakAccounts, 1, perAccountCap)`
 * when `perAccountCap` is set, else returns the flat `allowance`.
 */
export const meterAllowanceOf = (
  meter: Meter,
  peakAccounts: number,
  withPaymentMethod: boolean,
  card: RateCard = rateCard,
): number => {
  const terms = card.meters[meter];

  if (!withPaymentMethod) {
    return terms.allowanceWithout;
  }

  if (terms.perAccountCap === undefined) {
    return terms.allowance;
  }

  const accounts = Math.min(terms.perAccountCap, Math.max(1, counted(peakAccounts)));

  return terms.allowance * accounts;
};

/**
 * The maximum monthly allowance of `meter` with a payment method:
 * `allowance * perAccountCap` for per-account meters, or `allowance` for flat meters.
 */
export const maxMeterAllowanceOf = (meter: Meter, card: RateCard = rateCard): number => {
  const terms = card.meters[meter];

  return terms.perAccountCap === undefined
    ? terms.allowance
    : terms.allowance * terms.perAccountCap;
};

/**
 * What `billable` units of `meter` cost, in cents, rounded half up, as
 * Stripe rounds a half cent: its sandbox invoices bill 50 messages and 5 X
 * units 1 cent each, 150 messages 2 and 12,345 X units 1,235.
 */
export const meterCharge = (
  meter: Meter,
  billable: number,
  currency: PriceCurrency = "usd",
  card: RateCard = rateCard,
): number => {
  const { cents, per } = card.prices[currency].meters[meter];

  return roundedHalfUp(counted(billable) * cents, per);
};

/** A graduated tier of Stripe's account-day price. */
export const StripeTierSchema = Schema.Struct({
  unitAmountDecimal: Schema.String.annotate({
    description: "Cents per account-day, at most 12 decimals, as Stripe takes them.",
  }),
  upTo: Schema.NullOr(Schema.Int).annotate({
    description: "Account-days up to which the tier applies; none for the last.",
  }),
});

export type StripeTier = typeof StripeTierSchema.Type;

const stripeDecimals = 12n;

/** `cents / days`, half up to 12 decimals, without trailing zeros. */
const decimalOf = (cents: number, days: number): string => {
  const scale = 10n ** stripeDecimals;
  const divisor = BigInt(days);
  const scaled = (BigInt(cents) * scale * 2n + divisor) / (divisor * 2n);
  const whole = scaled / scale;

  const fraction = (scaled % scale)
    .toString()
    .padStart(Number(stripeDecimals), "0")
    .replace(/0+$/u, "");

  return fraction === "" ? whole.toString() : `${whole}.${fraction}`;
};

/**
 * The account ladder as Stripe's graduated tiers on account-days, derived,
 * never typed: each band's bound times `daysPerMonth`, its rate divided by
 * it.
 */
export const stripeTiersOf = (
  card: RateCard,
  currency: PriceCurrency = "usd",
): readonly StripeTier[] =>
  card.prices[currency].accounts.bands.map(({ monthly, upTo }) => ({
    unitAmountDecimal: decimalOf(monthly, card.daysPerMonth),
    upTo: upTo === null ? null : upTo * card.daysPerMonth,
  }));

/**
 * The price at Stripe of one unit of `meter` past its allowance, in cents,
 * as a decimal of at most 12 places: $1 per 10,000 messages is `0.01`.
 */
export const stripeUnitAmountOf = (
  meter: Meter,
  card: RateCard,
  currency: PriceCurrency = "usd",
): string => {
  const { cents, per } = card.prices[currency].meters[meter];

  return decimalOf(cents, per);
};

/**
 * The lookup keys of per-account pricing's prices at Stripe under
 * `prefix`, one per line of the invoice, each also its meter's event name,
 * as a server that bills reads them (`STRIPE_LOOKUP_KEY_PREFIX`).
 */
export const catalogueLookupKeysOf = (
  prefix: string,
): { readonly accounts: string } & { readonly [M in Meter]: string } => ({
  accounts: `${prefix}_accounts`,
  assistantImages: `${prefix}_assistant_images`,
  assistantRequests: `${prefix}_assistant_requests`,
  automationRuns: `${prefix}_automation_runs`,
  managedAds: `${prefix}_managed_ads`,
  outboundMessages: `${prefix}_outbound_messages`,
  xApi: `${prefix}_x_api`,
});
