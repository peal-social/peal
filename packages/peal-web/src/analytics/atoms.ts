/** The UTC days a summary covers. */
export interface DayRange {
  readonly from: string;
  readonly to: string;
}

/** How an export file is written: RFC 4180 CSV or newline-delimited JSON. */
export type ExportFormat = "csv" | "ndjson";

/**
 * The address of an export of the range, as CSV or NDJSON: posts, or each
 * account's days. It names no workspace: the request does, in its header.
 */
export const exportUrl = (
  kind: "posts" | "days",
  range: DayRange,
  format: ExportFormat = "csv",
): string =>
  `/api/v1/analytics/export?${new URLSearchParams({
    format,
    from: range.from,
    kind,
    to: range.to,
  }).toString()}`;
