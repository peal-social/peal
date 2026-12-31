import { ApiBadRequestError, PealSchemaErrorMiddleware } from "@peal/domain";
import type { ApiFieldIssue } from "@peal/shared/Errors";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as ErrorReporter from "effect/ErrorReporter";
import type { HttpApiSchemaError } from "effect/http-api/HttpApiError";
import * as HttpApiMiddleware from "effect/http-api/HttpApiMiddleware";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import type * as SchemaAST from "effect/SchemaAST";
import * as SchemaIssue from "effect/SchemaIssue";

const MAX_FIELD_ISSUES = 25;
const MAX_ACCEPTED_LITERALS = 32;
const MAX_AST_DEPTH = 6;

type AcceptedLiteral = string | number | boolean;
type IssueLocation = ApiFieldIssue["location"];

const formatStandardIssue = SchemaIssue.makeFormatterStandardSchemaV1();

const isAcceptedLiteral = (value: unknown): value is AcceptedLiteral =>
  Predicate.isString(value) ||
  (Predicate.isNumber(value) && Number.isFinite(value)) ||
  Predicate.isBoolean(value);

/**
 * Extracts finite literal or enum values from an Effect 4 `SchemaAST` node so API callers receive
 * actionable `accepted[]` hints on invalid enum/literal fields.
 */
const collectAcceptedLiterals = (
  ast: SchemaAST.AST,
  values: AcceptedLiteral[],
  seen: Set<AcceptedLiteral>,
  depth: number,
): boolean => {
  if (depth > MAX_AST_DEPTH) {
    return false;
  }

  return Match.value(ast).pipe(
    Match.tag("Literal", (literalNode) => {
      if (!isAcceptedLiteral(literalNode.literal)) {
        return false;
      }
      if (!seen.has(literalNode.literal)) {
        seen.add(literalNode.literal);
        values.push(literalNode.literal);
      }

      return values.length <= MAX_ACCEPTED_LITERALS;
    }),
    Match.tag("Enum", (enumNode) => {
      for (const [, enumValue] of enumNode.enums) {
        if (!isAcceptedLiteral(enumValue)) {
          return false;
        }
        if (!seen.has(enumValue)) {
          seen.add(enumValue);
          values.push(enumValue);
        }
        if (values.length > MAX_ACCEPTED_LITERALS) {
          return false;
        }
      }

      return Array.isReadonlyArrayNonEmpty(values);
    }),
    Match.tag("Null", "Undefined", () => true),
    Match.tag("Suspend", (suspendNode) =>
      collectAcceptedLiterals(suspendNode.thunk(), values, seen, depth + 1),
    ),
    Match.tag("Union", (unionNode) => {
      for (const member of unionNode.types) {
        if (!collectAcceptedLiterals(member, values, seen, depth + 1)) {
          return false;
        }
      }

      return Array.isReadonlyArrayNonEmpty(values) && values.length <= MAX_ACCEPTED_LITERALS;
    }),
    Match.orElse(() => false),
  );
};

const extractAcceptedLiterals = (
  ast: SchemaAST.AST | undefined,
): readonly AcceptedLiteral[] | undefined => {
  if (ast === undefined) {
    return undefined;
  }

  const values: AcceptedLiteral[] = [];
  const seen = new Set<AcceptedLiteral>();
  const finite = collectAcceptedLiterals(ast, values, seen, 0);

  return finite && Array.isReadonlyArrayNonEmpty(values) ? values : undefined;
};

const formatFieldPath = (location: IssueLocation, segments: readonly PropertyKey[]): string => {
  let pathText: string = location;

  for (const segment of segments) {
    if (Predicate.isNumber(segment)) {
      pathText += `[${String(segment)}]`;
    } else {
      const label = String(segment);
      pathText += /^[A-Za-z_$][\w$]*$/u.test(label) ? `.${label}` : `[${JSON.stringify(label)}]`;
    }
  }

  return pathText;
};

const formatLeafMessage = (issue: SchemaIssue.Issue): string => {
  const formatted = formatStandardIssue(issue).issues[0]?.message;

  return formatted !== undefined && formatted.length > 0 ? formatted : "Invalid value.";
};

const formatAcceptedList = (accepted: readonly AcceptedLiteral[]): string =>
  accepted.map((item) => JSON.stringify(item)).join(", ");

const collectFieldIssues = (input: {
  readonly issue: SchemaIssue.Issue;
  readonly location: IssueLocation;
  readonly path: readonly PropertyKey[];
  readonly results: ApiFieldIssue[];
}): void => {
  if (input.results.length >= MAX_FIELD_ISSUES) {
    return;
  }

  const { issue, location, path, results } = input;

  Match.value(issue).pipe(
    Match.tag("Pointer", (pointerIssue) => {
      collectFieldIssues({
        issue: pointerIssue.issue,
        location,
        path: [...path, ...pointerIssue.path],
        results,
      });
    }),
    Match.tag("Composite", (compositeIssue) => {
      for (const child of compositeIssue.issues) {
        collectFieldIssues({ issue: child, location, path, results });
        if (results.length >= MAX_FIELD_ISSUES) {
          return;
        }
      }
    }),
    Match.tag("Encoding", (encodingIssue) => {
      collectFieldIssues({ issue: encodingIssue.issue, location, path, results });
    }),
    Match.tag("Filter", (filterIssue) => {
      results.push({
        code: filterIssue._tag,
        field: formatFieldPath(location, path),
        location,
        message: formatLeafMessage(filterIssue),
      });
    }),
    Match.tag("AnyOf", (anyOfIssue) => {
      const accepted = extractAcceptedLiterals(anyOfIssue.ast);
      if (accepted !== undefined) {
        results.push({
          accepted,
          code: anyOfIssue._tag,
          field: formatFieldPath(location, path),
          location,
          message: `Expected one of ${formatAcceptedList(accepted)}.`,
        });
        return;
      }

      if (Array.isReadonlyArrayNonEmpty(anyOfIssue.issues)) {
        for (const child of anyOfIssue.issues) {
          collectFieldIssues({ issue: child, location, path, results });
          if (results.length >= MAX_FIELD_ISSUES) {
            return;
          }
        }
        return;
      }

      results.push({
        code: anyOfIssue._tag,
        field: formatFieldPath(location, path),
        location,
        message: formatLeafMessage(anyOfIssue),
      });
    }),
    Match.tag("InvalidType", (invalidTypeIssue) => {
      const accepted = extractAcceptedLiterals(invalidTypeIssue.ast);
      results.push({
        ...(accepted !== undefined ? { accepted } : {}),
        code: invalidTypeIssue._tag,
        field: formatFieldPath(location, path),
        location,
        message:
          accepted !== undefined
            ? `Expected one of ${formatAcceptedList(accepted)}.`
            : formatLeafMessage(invalidTypeIssue),
      });
    }),
    Match.tag("MissingKey", "UnexpectedKey", "InvalidValue", "Forbidden", "OneOf", (leafIssue) => {
      results.push({
        code: leafIssue._tag,
        field: formatFieldPath(location, path),
        location,
        message: formatLeafMessage(leafIssue),
      });
    }),
    Match.exhaustive,
  );
};

const ISSUE_LOCATION_BY_KIND: Readonly<Record<HttpApiSchemaError["kind"], IssueLocation>> = {
  Body: "body",
  Headers: "headers",
  Params: "params",
  Payload: "payload",
  Query: "query",
  ResponseHeaders: "body",
};

const isMalformedJsonIssue = (location: IssueLocation, issues: readonly ApiFieldIssue[]): boolean =>
  location === "payload" &&
  issues.some((entry) => entry.message.includes("Expected a valid JSON body"));

const buildBadRequestError = (error: HttpApiSchemaError): ApiBadRequestError => {
  const location = ISSUE_LOCATION_BY_KIND[error.kind];
  const fieldIssues: ApiFieldIssue[] = [];
  collectFieldIssues({
    issue: error.cause.issue,
    location,
    path: [],
    results: fieldIssues,
  });

  if (isMalformedJsonIssue(location, fieldIssues)) {
    return new ApiBadRequestError({
      error: {
        code: "INVALID_REQUEST",
        fieldIssues: [
          {
            code: "InvalidJson",
            field: "payload",
            location: "payload",
            message: "Expected a valid JSON body.",
          },
        ],
        hint: "Send a valid JSON object with Content-Type: application/json.",
        message: "Request body is not valid JSON.",
        retryable: false,
        transient: false,
      },
    });
  }

  const first = fieldIssues[0];
  let topMessage = "Request validation failed.";
  if (first !== undefined) {
    topMessage =
      first.accepted !== undefined && Array.isReadonlyArrayNonEmpty(first.accepted)
        ? `Invalid ${first.field}: expected one of ${formatAcceptedList(first.accepted)}.`
        : `Invalid ${first.field}: ${first.message}`;
  }

  return new ApiBadRequestError({
    error: {
      code: "INVALID_REQUEST",
      ...(Array.isReadonlyArrayNonEmpty(fieldIssues) ? { fieldIssues } : {}),
      message: topMessage,
      retryable: false,
      transient: false,
    },
  });
};

/**
 * Live `PealSchemaErrorMiddleware` mounted on `PealPublicHttpApi`:
 * - Request decode errors (`Params`/`Headers`/`Query`/`Payload`) -> structured JSON `400 ApiBadRequestError`
 * - Response encode errors (`Body`/`ResponseHeaders`) -> reported to `ErrorReporter` + JSON `500 INTERNAL_ERROR`
 */
export const PealSchemaErrorMiddlewareLive = HttpApiMiddleware.layerSchemaErrorTransform(
  PealSchemaErrorMiddleware,
  (error) => {
    if (error.kind === "Body" || error.kind === "ResponseHeaders") {
      return Effect.andThen(
        ErrorReporter.report(Cause.fail(error)),
        Effect.succeed(
          HttpServerResponse.jsonUnsafe(
            {
              error: {
                code: "INTERNAL_ERROR",
                message: "Peal encountered an internal serialization error.",
                retryable: false,
                transient: false,
              },
            },
            { status: 500 },
          ),
        ),
      );
    }

    return Effect.fail(buildBadRequestError(error));
  },
);

/**
 * Normalizes framework and request-limiter HTTP `413` / `415` responses on `/v1/*` into the
 * canonical JSON `ApiErrorEnvelope` so SDKs and API callers always receive `{ error: { ... } }`.
 */
export const wrapRestNonJsonStatusResponse = (
  response: HttpServerResponse.HttpServerResponse,
): HttpServerResponse.HttpServerResponse => {
  if (response.status !== 413 && response.status !== 415) {
    return response;
  }

  if (response.status === 413) {
    return HttpServerResponse.jsonUnsafe(
      {
        error: {
          code: "INVALID_REQUEST",
          hint: "Reduce the JSON request body size or upload binary files via /v1/media/uploads.",
          message: "Request payload exceeds the maximum allowed size.",
          retryable: false,
          transient: false,
        },
      },
      { status: 413 },
    );
  }

  return HttpServerResponse.jsonUnsafe(
    {
      error: {
        code: "INVALID_REQUEST",
        hint: "Send a JSON request body with Content-Type: application/json.",
        message: "Unsupported Content-Type header. Expected application/json.",
        retryable: false,
        transient: false,
      },
    },
    { status: 415 },
  );
};
