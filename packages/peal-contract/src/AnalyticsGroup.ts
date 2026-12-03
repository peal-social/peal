import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { docsLink } from "./docs-link.ts";
import { InvalidDateRange, workspaceErrors, workspaceHeaders } from "./Errors.ts";

// What the API promises. The contract depends on no model, so this repeats
// the analytics model's own limit (`Range.ts`), and peal-server's
// test/Contract.test.ts fails when the two part.
/** The most days one export covers. */
export const maxExportRangeDays = 366;

/** An export as CSV (RFC 4180), its first line the columns. */
export const AnalyticsCsvSchema = Schema.String.pipe(
  HttpApiSchema.asText({ contentType: "text/csv" }),
).annotate({
  identifier: "AnalyticsCsv",
  description: "One line a post or a social account's day, after a line of the columns.",
});

/** An export as one JSON object a line, keyed by the columns. */
export const AnalyticsNdjsonSchema = Schema.String.pipe(
  HttpApiSchema.asText({ contentType: "application/x-ndjson" }),
).annotate({
  identifier: "AnalyticsNdjson",
  description: "One JSON object a line, a post or a social account's day, keyed by the columns.",
});

export class AnalyticsGroup extends HttpApiGroup.make("analytics")
  .add(
    HttpApiEndpoint.get("export", "/export", {
      headers: workspaceHeaders,
      query: {
        kind: Schema.Literals(["posts", "days"]).annotate({
          description:
            "`posts`: each post published over the range, with its counts. `days`: each social account's days.",
        }),
        format: Schema.Literals(["csv", "ndjson"]).annotate({
          description: "`csv`, or `ndjson`: one JSON object a line.",
        }),
        from: CalendarDay,
        to: CalendarDay,
      },
      success: [AnalyticsCsvSchema, AnalyticsNdjsonSchema],
      error: [...workspaceErrors, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Export the analytics",
        description: `Answers the workspace's analytics from \`from\` to \`to\` (UTC days, both included, at most ${maxExportRangeDays}) as a file to save: CSV, or one JSON object a line. A cell a spreadsheet would read as a formula is written as text. Needs analytics:read.`,
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({ externalDocs: docsLink("/guides/engage/analytics#api", "Analytics") }),
  )
  .prefix("/api/v1/analytics") {}
