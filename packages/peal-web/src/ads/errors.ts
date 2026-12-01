import { Cause, DateTime, Exit, Option, Schema } from "effect";
import { AccountStatus } from "peal-domain-ads/AdAccount/AccountStatus";
import { Violation } from "peal-domain-ads/Boost/Plan";
import { LimitReason } from "peal-domain-billing/Period/LimitReached.rejection";

// Why an ads action failed, as the Ads.errors catalogue explains it, from
// the ads model's refusals: every refusal it names has its own words.

/** A failure the catalogue explains without anything more. */
export const AdsErrorKeySchema = Schema.Literals([
  "accountNotFound",
  "adsUnavailable",
  "listingLimited",
  "boostNotFound",
  "boostsRunning",
  "callInFlight",
  "forbidden",
  "heldElsewhere",
  "keyReused",
  "lost",
  "spendingNotEnabled",
  "spendingUnavailable",
  "unknown",
]);

export type AdsErrorKey = typeof AdsErrorKeySchema.Type;

export type AdsError =
  | { readonly key: AdsErrorKey }
  | {
      readonly key: "accountUnusable";
      readonly reason: "other";
    }
  | {
      readonly key: "boostInvalid";
      readonly violations: readonly Violation[];
    }
  // Amounts are in the minor units of `currency`.
  | {
      readonly ceiling: number;
      readonly committed: number;
      readonly currency: string;
      readonly key: "ceilingExceeded";
      readonly requested: number;
    }
  | { readonly accountCurrency: string; readonly key: "currencyMismatch" }
  // The workspace's managed ads are paused this month, for billing's
  // reason (one the catalogue does not know reads as `other`), until then.
  | {
      readonly key: "limitReached";
      readonly reason: LimitReason | "other";
      readonly resetsAt: Date;
    }
  // A step of a sign-in at the ad network, by the catalogue's reasons.
  | {
      readonly key: "signInFailed";
      readonly reason: "denied" | "expired" | "other";
    }
  | { readonly key: "networkUnavailable" };

// The model's refusals that need nothing more to be explained, by tag.
const reasons = new Map<string, AdsErrorKey>([
  ["AdAccountNotFound", "accountNotFound"],
  ["BoostExists", "keyReused"],
  ["BoostNotFound", "boostNotFound"],
  ["BoostsRunning", "boostsRunning"],
  ["CallInFlight", "callInFlight"],
  ["HeldElsewhere", "heldElsewhere"],
  ["MissingPermission", "forbidden"],
  ["PersonRequired", "forbidden"],
  ["SpendingOff", "spendingNotEnabled"],
  ["SpendingUnavailable", "spendingUnavailable"],
  ["UnknownOutcome", "lost"],
]);

const decodeOverCeiling = Schema.decodeUnknownOption(
  Schema.Struct({
    _tag: Schema.Literal("CeilingExceeded"),
    ceiling: Schema.Struct({ amount: Schema.Number, currency: Schema.String }),
    committed: Schema.Number,
    requested: Schema.Number,
  })
);

const decodeMismatch = Schema.decodeUnknownOption(
  Schema.Struct({
    _tag: Schema.Literal("CurrencyMismatch"),
    expected: Schema.String,
  })
);

const decodeInvalid = Schema.decodeUnknownOption(
  Schema.Struct({
    _tag: Schema.Literal("InvalidBoost"),
    violations: Schema.Array(Violation),
  })
);

const decodeUnusable = Schema.decodeUnknownOption(
  Schema.Struct({
    _tag: Schema.Literal("AccountUnusable"),
    status: AccountStatus,
  })
);

const decodeLimit = Schema.decodeUnknownOption(
  Schema.Struct({
    _tag: Schema.Literal("LimitReached"),
    reason: Schema.String,
    resetsAt: Schema.DateTimeUtc,
  })
);

const isLimitReason = Schema.is(LimitReason);

const decodeTag = Schema.decodeUnknownOption(
  Schema.Struct({ _tag: Schema.String })
);

/** What the catalogue explains a refusal with. */
export const explainAdsError = (error: { readonly _tag: string }): AdsError =>
  decodeOverCeiling(error).pipe(
    Option.map(({ ceiling, committed, requested }): AdsError => ({
      ceiling: ceiling.amount,
      committed,
      currency: ceiling.currency,
      key: "ceilingExceeded",
      requested,
    })),
    Option.orElse(() =>
      decodeMismatch(error).pipe(
        Option.map(({ expected }): AdsError => ({
          accountCurrency: expected,
          key: "currencyMismatch",
        }))
      )
    ),
    Option.orElse(() =>
      decodeInvalid(error).pipe(
        Option.map(({ violations }): AdsError => ({
          key: "boostInvalid",
          violations,
        }))
      )
    ),
    Option.orElse(() =>
      decodeLimit(error).pipe(
        Option.map(({ reason, resetsAt }): AdsError => ({
          key: "limitReached",
          reason: isLimitReason(reason) ? reason : "other",
          resetsAt: DateTime.toDate(resetsAt),
        }))
      )
    ),
    Option.orElse(() =>
      decodeUnusable(error).pipe(
        Option.map((): AdsError => ({
          key: "accountUnusable",
          reason: "other",
        }))
      )
    ),
    Option.getOrElse((): AdsError => ({
      key: decodeTag(error).pipe(
        Option.flatMap(({ _tag }) => Option.fromUndefinedOr(reasons.get(_tag))),
        Option.getOrElse((): AdsErrorKey => "unknown")
      ),
    }))
  );

/**
 * How an ads call ended, for the catalogue to explain, or none if it
 * worked. Anything but the model's own refusals, such as the server being
 * down, is unknown.
 */
export const adsErrorOf = <A, E extends { readonly _tag: string }>(
  exit: Exit.Exit<A, E>
): Option.Option<AdsError> =>
  Exit.isSuccess(exit)
    ? Option.none()
    : Option.some(
        Cause.findErrorOption(exit.cause).pipe(
          Option.map(explainAdsError),
          Option.getOrElse((): AdsError => ({ key: "unknown" }))
        )
      );
