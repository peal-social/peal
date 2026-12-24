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

/** Reads `1d_view_7d_click` as "1-day view, 7-day click". Unknown formats are left as they are. */
export const formatAttributionWindow = (window: string): string => {
  const parts = [...window.matchAll(/(\d+)d_([a-z]+)/gu)];
  const isFullyRead = parts.map(([match]) => match).join("_") === window;

  return parts.length > 0 && isFullyRead
    ? parts.map(([, days, action]) => `${days ?? ""}-day ${action ?? ""}`).join(", ")
    : window;
};
