import * as Array from "effect/Array";
/** Turns an API token such as `dailyBudget` or `demo_booked` into "Daily budget" or "Demo booked". */
export const formatAdToken = (token: string): string => {
  const words = token
    .replace(/Usd$/u, "")
    .replaceAll(/([a-z0-9])([A-Z])/gu, "$1 $2")
    .replaceAll(/[._-]+/gu, " ")
    .trim()
    .toLowerCase();

  return words.length === 0 ? token : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};

const KNOWN_ATTRIBUTION_WINDOWS = new Map<string, string>([
  ["1d_engaged_view_7d_click", "1-day engaged view, 7-day click"],
  ["custom", "Custom"],
  ["data_driven", "Data-driven"],
]);

/** Reads `1d_view_7d_click` as "1-day view, 7-day click". Unknown formats are left as they are. */
export const formatAttributionWindow = (window: string): string => {
  const known = KNOWN_ATTRIBUTION_WINDOWS.get(window);
  if (known !== undefined) {
    return known;
  }

  const parts = [...window.matchAll(/(\d+)d_([a-z]+)/gu)];
  const isFullyRead = parts.map(([match]) => match).join("_") === window;

  return Array.isReadonlyArrayNonEmpty(parts) && isFullyRead
    ? parts.map(([, days, action]) => `${days ?? ""}-day ${action ?? ""}`).join(", ")
    : window;
};
