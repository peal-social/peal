import * as Domain from "@alchemy.run/domain";
import { Currency } from "./Money.ts";

/**
 * An amount is not in the ad account's currency. Amounts of two currencies
 * are never converted: ask again in the account's.
 */
export class CurrencyMismatch extends Domain.Rejection(
  "CurrencyMismatch",
  { expected: Currency, given: Currency },
  {
    httpApiStatus: 422,
    description:
      "The amount is not in the ad account's currency, which is named. Amounts are never converted.",
  },
) {}
