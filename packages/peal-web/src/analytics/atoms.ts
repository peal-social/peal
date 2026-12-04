/** The UTC days a summary covers. */
export interface DayRange {
  readonly from: string;
  readonly to: string;
}

/**
 * The address of an export of the range, as CSV: posts, or each account's
 * days. It names no workspace: the request does, in its header.
 */
export const exportUrl = (kind: "posts" | "days", range: DayRange): string =>
  `/api/v1/analytics/export?${new URLSearchParams({
    format: "csv",
    from: range.from,
    kind,
    to: range.to,
  }).toString()}`;
