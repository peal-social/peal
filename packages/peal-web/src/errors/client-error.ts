import { Schema } from "effect";

// What the web app reports of an error it ran into, as the server reads it
// at `POST /api/client-errors` (peal-server's `ClientErrors.ts`, which
// holds the same limits and schema).

/** The longest error report the server reads, in bytes. */
export const maxClientErrorBytes = 16 * 1024;

/**
 * The longest each field may be, in characters. Clients cut what is longer,
 * the stack from its end, so a report always fits in `maxClientErrorBytes`.
 */
export const clientErrorLimits = {
  digest: 64,
  message: 1000,
  path: 1000,
  release: 64,
  route: 200,
  stack: 8000,
  traceId: 32,
  userAgent: 400,
} as const;

/**
 * Where the error was caught:
 *
 * - `uncaught`: an error nothing caught in the browser;
 * - `unhandledRejection`: a promise rejected without a handler;
 * - `boundary`: a page's error boundary showed its error page;
 * - `server`: the web app's server failed to render a page.
 */
export const ClientErrorKindSchema = Schema.Literals([
  "uncaught",
  "unhandledRejection",
  "boundary",
  "server",
]).annotate({ identifier: "ClientErrorKind" });

export type ClientErrorKind = typeof ClientErrorKindSchema.Type;

const upTo = (length: number) => Schema.String.check(Schema.isMaxLength(length));

// A path without its query or fragment, which can carry tokens.
const PathSchema = upTo(clientErrorLimits.path).check(
  Schema.isPattern(/^\/[^?#]*$/u, {
    description: "a path without a query or a fragment",
    expected: "a path without a query or a fragment",
  }),
);

const TraceIdSchema = upTo(clientErrorLimits.traceId).check(
  Schema.isPattern(/^[0-9a-f]{32}$/u, {
    description: "a 32-character lowercase hexadecimal W3C trace id",
    expected: "a 32-character lowercase hexadecimal W3C trace id",
  }),
);

/**
 * An error the web app ran into, without anything that names who met it: no
 * user or workspace, no query, no cookie. The server reads nothing else.
 */
export const ClientErrorReportSchema = Schema.Struct({
  // Next's digest of an error it rendered on the server, to find its log.
  digest: Schema.NullOr(upTo(clientErrorLimits.digest)),
  kind: ClientErrorKindSchema,
  message: upTo(clientErrorLimits.message),
  // The page's path, ids replaced by `:id`.
  path: PathSchema,
  // The web app's release.
  release: upTo(clientErrorLimits.release),
  // The page's route, such as /[locale]/app/[workspaceId]/calendar.
  route: Schema.NullOr(upTo(clientErrorLimits.route)),
  stack: Schema.NullOr(upTo(clientErrorLimits.stack)),
  traceId: TraceIdSchema.pipe(Schema.NullOr, Schema.optional),
  userAgent: Schema.NullOr(upTo(clientErrorLimits.userAgent)),
}).annotate({ identifier: "ClientErrorReport" });

export type ClientErrorReport = typeof ClientErrorReportSchema.Type;
