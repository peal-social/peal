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

/** Short wall-clock time such as "9:00 AM" without allocating per calendar pill. */
export const formatShortTime = (epochMs: number, timeZone?: string, locale = "en-US"): string =>
  getDateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    ...(timeZone === undefined ? {} : { timeZone }),
  }).format(epochMs);

/** Calendar heading such as "June 2026" in UTC for civil-date anchor formatting. */
export const formatMonthYear = (epochMs: number, locale = "en-US"): string =>
  getDateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(epochMs);

/** Short weekday label such as "Mon" in UTC for civil-date headers. */
export const formatWeekdayShort = (epochMs: number, locale = "en-US"): string =>
  getDateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(epochMs);

/** Accessible civil date label such as "Monday, June 15, 2026" in UTC. */
export const formatFullDate = (epochMs: number, locale = "en-US"): string =>
  getDateTimeFormat(locale, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(epochMs);

/** Short civil month+day such as "Jun 15" in UTC. */
export const formatCivilShortDate = (epochMs: number, locale = "en-US"): string =>
  getDateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(epochMs);
