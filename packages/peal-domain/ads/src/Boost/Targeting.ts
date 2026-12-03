import * as Schema from "effect/Schema";

/** An ISO 3166-1 alpha-2 country code, in capitals. */
export const CountryCode = Schema.String.check(Schema.isPattern(/^[A-Z]{2}$/u));

/** The most countries one boost targets. */
export const maxCountries = 25;

/**
 * The youngest and oldest ages a boost names. Meta takes 13 to 65, 65 being
 * "65 and over"; Peal starts at 18, as targeting minors has rules of its own.
 */
export const minAge = 18;
export const maxAge = 65;

const Age = Schema.Int.check(Schema.isBetween({ minimum: minAge, maximum: maxAge }));

/**
 * Who a boost is shown to: people in some countries, between two ages.
 * Nothing finer (interests, behaviours, saved audiences), which carry rules
 * this slice does not handle. "Targeting": 3 of the 3 APIs compared that
 * boost posts, and Meta's own word.
 */
export const Targeting = Schema.Struct({
  countries: Schema.Array(CountryCode).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(maxCountries),
  ),
  ageMin: Age,
  ageMax: Age,
});
export type Targeting = typeof Targeting.Type;

/**
 * The member states of the European Union, where the Digital Services Act
 * has an ad name who benefits from it and who pays for it. Kept wider rather
 * than narrower: outermost regions with a code of their own are listed too.
 */
export const euCountries: ReadonlyArray<string> = [
  "AT",
  "BE",
  "BG",
  "HR",
  "CY",
  "CZ",
  "DK",
  "EE",
  "FI",
  "FR",
  "DE",
  "GR",
  "HU",
  "IE",
  "IT",
  "LV",
  "LT",
  "LU",
  "MT",
  "NL",
  "PL",
  "PT",
  "RO",
  "SK",
  "SI",
  "ES",
  "SE",
  "GF",
  "GP",
  "MQ",
  "YT",
  "RE",
  "MF",
  "AX",
];

/** Whether the targeting reaches people in the European Union. */
export const reachesEu = (targeting: Targeting): boolean =>
  targeting.countries.some((country) => euCountries.includes(country));

/**
 * What the advertiser declares the ad is about. Each category the law treats
 * apart restricts targeting and may need an authorisation: Peal boosts
 * `none` only, and refuses the others rather than run them wrong.
 */
export const SpecialAdCategory = Schema.Literals([
  "none",
  "housing",
  "employment",
  "financialProductsServices",
  "issuesElectionsPolitics",
]);
export type SpecialAdCategory = typeof SpecialAdCategory.Type;
