import { currencyOffset, majorDecimalToMinorUnits } from "@peal/shared/Ads";

export type AdAmountParseResult =
  | { readonly ok: true; readonly minorUnits: number }
  | { readonly error: string; readonly ok: false };

const DECIMAL_AMOUNT_RE = /^(?:\d+(?:\.\d+)?|\.\d+)$/u;

/** Strictly parses an amount someone typed, such as "49.50", into the currency's smallest unit. */
export const parseAdAmount = (draft: string, currency: string): AdAmountParseResult => {
  const trimmed = draft.trim();
  if (trimmed.length === 0) {
    return { error: "Enter a number (0 or greater).", ok: false };
  }

  const parsed = Number(trimmed);
  if (parsed < 0 || trimmed.startsWith("-")) {
    return { error: "Must be 0 or greater.", ok: false };
  }

  if (!DECIMAL_AMOUNT_RE.test(trimmed) || !Number.isFinite(parsed)) {
    return { error: "Enter a valid number.", ok: false };
  }

  const minorUnits = majorDecimalToMinorUnits(parsed, currency);

  return Number.isSafeInteger(minorUnits)
    ? { minorUnits, ok: true }
    : { error: "Amount is too large.", ok: false };
};

/** The smallest step of an amount field in this currency. */
export const currencyInputStep = (currency: string): string => {
  const offset = currencyOffset(currency);
  if (offset === 1) {
    return "1";
  }

  return offset === 1000 ? "0.001" : "0.01";
};
