import { exceedsDailyCap } from "@peal/domain";
import type { MetaBoostSpec } from "@peal/shared/Ads";
import {
  currencyOffset,
  EU_EEA_COUNTRIES,
  MetaBoostSpecJson,
  metaBoostTargetRef,
} from "@peal/shared/Ads";
import { formatMinorCurrency } from "@peal/ui/app";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { BoostableTarget } from "../../state/BoostTargets.ts";
import { boostableTargetsOf } from "../../state/BoostTargets.ts";
import type { SampleAdAccount, SamplePost } from "../../state/WorkspaceData.ts";
import { parseAdAmount } from "./AdAmount.ts";

/** What someone typed in the boost form, as typed. */
export const BoostDraft = Schema.Struct({
  ageMax: Schema.String,
  ageMin: Schema.String,
  countries: Schema.String,
  /** Empty until someone changes it, because the starting amount depends on the currency. */
  dailyBudget: Schema.NullOr(Schema.String),
  dsaBeneficiary: Schema.String,
  dsaPayor: Schema.String,
  durationDays: Schema.String,
  /** The account whose copy of the post to boost. Empty takes the first. */
  socialAccountId: Schema.String,
});
export type BoostDraft = typeof BoostDraft.Type;

export const BoostDraftField = Schema.Literals([
  "ageMax",
  "ageMin",
  "countries",
  "dailyBudget",
  "dsaBeneficiary",
  "dsaPayor",
  "durationDays",
  "socialAccountId",
]);
export type BoostDraftField = typeof BoostDraftField.Type;

export const emptyBoostDraft: BoostDraft = {
  ageMax: "65",
  ageMin: "18",
  countries: "US",
  dailyBudget: null,
  dsaBeneficiary: "",
  dsaPayor: "",
  durationDays: "7",
  socialAccountId: "",
};

/** The ad account a boost runs in, since the form has no choice of one. */
export const boostAccountOf = ({
  adAccounts,
}: {
  readonly adAccounts: readonly SampleAdAccount[];
}): SampleAdAccount | undefined =>
  adAccounts.find(({ network, status }) => network === "meta" && status !== "disconnected");

export const minBoostAge = 18;
export const maxBoostAge = 65;
export const maxBoostDays = 90;
const maxDsaNameLength = 200;
const maxCampaignNameLength = 200;
const DAY_MS = 86_400_000;

/** 50 of a currency with cents, 5000 of one without. */
export const defaultBoostBudget = (currency: string): string =>
  currencyOffset(currency) === 1 ? "5000" : "50";

/** Reads "us, FR" as US and FR. The United Kingdom is GB in the standard, though most write UK. */
export const parseCountries = (raw: string): readonly string[] =>
  Array.dedupe(
    raw
      .split(/[\s,;]+/u)
      .map((code) => code.trim().toUpperCase())
      .filter((code) => code.length > 0)
      .map((code) => (code === "UK" ? "GB" : code)),
  );

export const needsDsaNames = (countries: readonly string[]): boolean =>
  countries.some((country) => EU_EEA_COUNTRIES.has(country));

/** What is wrong with each field, or `null`. */
type BoostErrors = Readonly<Record<BoostDraftField, string | null>>;

interface BoostPlan {
  readonly dailyBudgetCents: number;
  readonly spec: MetaBoostSpec;
  readonly specJson: string;
  readonly targetRef: string;
}

interface BoostEvaluation {
  readonly errors: BoostErrors;
  /** Set once everything in the form is right. */
  readonly maybePlan: Option.Option<BoostPlan>;
}

const wholeNumberIn = (
  raw: string,
  { max, min }: { readonly max: number; readonly min: number },
): number | null => {
  const value = Number(raw.trim());

  return /^\d+$/u.test(raw.trim()) && value >= min && value <= max ? value : null;
};

const AGE_ERROR = `Use a whole number from ${String(minBoostAge)} to ${String(maxBoostAge)}.`;

const ageMinErrorOf = (ageMin: number | null, ageMax: number | null): string | null => {
  if (ageMin === null) {
    return AGE_ERROR;
  }

  return ageMax !== null && ageMin > ageMax ? "Can't be above the oldest age." : null;
};

const budgetErrorOf = (
  budget: ReturnType<typeof parseAdAmount>,
  account: SampleAdAccount & { readonly currency: string },
): string | null => {
  if (!budget.ok) {
    return budget.error;
  }

  if (budget.minorUnits === 0) {
    return "Enter an amount above 0.";
  }

  if (!exceedsDailyCap(budget.minorUnits, account)) {
    return null;
  }

  return account.dailyBudgetCapCents === 0
    ? "Set this ad account's max daily budget under Accounts first."
    : `Above this ad account's max of ${formatMinorCurrency(account.dailyBudgetCapCents, account.currency)}/day per target.`;
};

const countriesErrorOf = (countries: readonly string[]): string | null => {
  if (Array.isReadonlyArrayEmpty(countries)) {
    return "Enter at least one country.";
  }

  const unreadable = countries.filter((code) => !/^[A-Z]{2}$/u.test(code));

  return Array.isReadonlyArrayEmpty(unreadable)
    ? null
    : `Use two-letter country codes, such as US or FR. Check ${unreadable.join(", ")}.`;
};

const dsaErrorOf = (name: string): string | null => {
  if (name.trim().length === 0) {
    return "Required for ads in the EU and EEA.";
  }

  return name.trim().length > maxDsaNameLength
    ? `Use ${String(maxDsaNameLength)} characters or fewer.`
    : null;
};

const chosenTargetOf = (
  draft: BoostDraft,
  targets: readonly BoostableTarget[],
): BoostableTarget | undefined =>
  targets.find(({ socialAccountId }) => socialAccountId === draft.socialAccountId) ?? targets[0];

const encodeSpec = Schema.encodeOption(MetaBoostSpecJson);

/**
 * Checks the form and builds what the proposal sends. The form asks it to show what is wrong, and
 * sending asks it again. The server checks the same rules once more.
 */
export const evaluateBoostDraft = (
  draft: BoostDraft,
  {
    account,
    nowMs,
    post,
  }: {
    readonly account: SampleAdAccount & { readonly currency: string };
    readonly nowMs: number;
    readonly post: Pick<SamplePost, "publishedMetaTargets" | "title">;
  },
): BoostEvaluation => {
  const target = chosenTargetOf(draft, boostableTargetsOf(post.publishedMetaTargets));
  const budget = parseAdAmount(
    draft.dailyBudget ?? defaultBoostBudget(account.currency),
    account.currency,
  );
  const durationDays = wholeNumberIn(draft.durationDays, { max: maxBoostDays, min: 1 });
  const ageMin = wholeNumberIn(draft.ageMin, { max: maxBoostAge, min: minBoostAge });
  const ageMax = wholeNumberIn(draft.ageMax, { max: maxBoostAge, min: minBoostAge });
  const [firstCountry, ...otherCountries] = parseCountries(draft.countries);
  const countries = firstCountry === undefined ? [] : [firstCountry, ...otherCountries];
  const asksDsaNames = needsDsaNames(countries);

  const errors: BoostErrors = {
    ageMax: ageMax === null ? AGE_ERROR : null,
    ageMin: ageMinErrorOf(ageMin, ageMax),
    countries: countriesErrorOf(countries),
    dailyBudget: budgetErrorOf(budget, account),
    dsaBeneficiary: asksDsaNames ? dsaErrorOf(draft.dsaBeneficiary) : null,
    dsaPayor: asksDsaNames ? dsaErrorOf(draft.dsaPayor) : null,
    durationDays:
      durationDays === null ? `Use a whole number from 1 to ${String(maxBoostDays)}.` : null,
    socialAccountId: null,
  };

  if (
    target === undefined ||
    !budget.ok ||
    durationDays === null ||
    ageMin === null ||
    ageMax === null ||
    firstCountry === undefined ||
    Object.values(errors).some((error) => error !== null)
  ) {
    return { errors, maybePlan: Option.none() };
  }

  const spec: MetaBoostSpec = {
    campaignName: `Boost: ${post.title}`.slice(0, maxCampaignNameLength),
    ...(asksDsaNames
      ? { dsaBeneficiary: draft.dsaBeneficiary.trim(), dsaPayor: draft.dsaPayor.trim() }
      : {}),
    durationDays,
    endTimeIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs + durationDays * DAY_MS)),
    platform: target.platform,
    platformAccountId: target.platformAccountId,
    platformPostId: target.platformPostId,
    startTimeIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
    targeting: { ageMax, ageMin, countries: [firstCountry, ...otherCountries] },
  };

  return {
    errors,
    maybePlan: Option.map(encodeSpec(spec), (specJson) => ({
      dailyBudgetCents: budget.minorUnits,
      spec,
      specJson,
      targetRef: metaBoostTargetRef(spec),
    })),
  };
};
