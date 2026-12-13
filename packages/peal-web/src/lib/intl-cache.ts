// Cached `Intl` formatter instances so high-density virtualized list scrolling
// never allocates per-row `Intl.*Format` objects.

const dateFormatCache = new Map<string, Intl.DateTimeFormat>();
const numberFormatCache = new Map<string, Intl.NumberFormat>();
const relativeFormatCache = new Map<string, Intl.RelativeTimeFormat>();

const stableKey = (locale: string, options?: Record<string, unknown>): string => {
  if (options === undefined) {
    return locale;
  }
  const entries = Object.entries(options)
    .filter(([, value]) => value !== undefined)
    .toSorted(([a], [b]) => a.localeCompare(b));
  return `${locale}|${entries.map(([k, v]) => `${k}=${String(v)}`).join("&")}`;
};

export const getDateTimeFormat = (
  locale: string,
  options?: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat => {
  const key = stableKey(locale, options as Record<string, unknown> | undefined);
  let fmt = dateFormatCache.get(key);
  if (fmt === undefined) {
    fmt = new Intl.DateTimeFormat(locale, options);
    dateFormatCache.set(key, fmt);
  }
  return fmt;
};

export const getNumberFormat = (
  locale: string,
  options?: Intl.NumberFormatOptions,
): Intl.NumberFormat => {
  const key = stableKey(locale, options as Record<string, unknown> | undefined);
  let fmt = numberFormatCache.get(key);
  if (fmt === undefined) {
    fmt = new Intl.NumberFormat(locale, options);
    numberFormatCache.set(key, fmt);
  }
  return fmt;
};

export const getRelativeTimeFormat = (
  locale: string,
  options?: Intl.RelativeTimeFormatOptions,
): Intl.RelativeTimeFormat => {
  const key = stableKey(locale, options as Record<string, unknown> | undefined);
  let fmt = relativeFormatCache.get(key);
  if (fmt === undefined) {
    fmt = new Intl.RelativeTimeFormat(locale, options);
    relativeFormatCache.set(key, fmt);
  }
  return fmt;
};

/** Short list date such as "Dec 10" without allocating per row. */
export const formatShortDate = (epochMs: number, locale = "en-US"): string =>
  getDateTimeFormat(locale, { month: "short", day: "numeric" }).format(epochMs);

/** Inspector date and time such as "Dec 10, 2:30 PM UTC" without allocating per render. */
export const formatDateTime = (epochMs: number, timeZone?: string, locale = "en-US"): string =>
  getDateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...(timeZone === undefined ? {} : { timeZone, timeZoneName: "short" }),
  }).format(epochMs);

/** Compact counter such as "1.2K" or "42". */
export const formatCompactNumber = (value: number, locale = "en-US"): string =>
  getNumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(value);
