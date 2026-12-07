import * as HttpApi from "effect/http-api/HttpApi";
import type * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Schema from "effect/Schema";
import type * as SchemaAST from "effect/SchemaAST";

/**
 * The query of a list read a page at a time: `cursor` is the `nextCursor`
 * of the page before, as given, and `limit` how many items a page holds,
 * between 1 and `maximum`.
 */
export const pageQuery = (maximum: number) => ({
  cursor: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(1024)).annotate({
      description:
        "The `nextCursor` of the page before, as given. Leave it out for the first page.",
    }),
  ),
  limit: Schema.optionalKey(
    Schema.NumberFromString.pipe(
      Schema.decodeTo(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum }))),
    ).annotate({ description: `How many items a page holds, 1 to ${maximum}.` }),
  ),
});

/** The opaque cursor of the next page; null on the last one. */
export const nextCursor = Schema.NullOr(
  Schema.String.annotate({
    description: "Pass it as `cursor` for the next page; null on the last one.",
  }),
);

/** A page of a list: its items, and the cursor of the next one. */
export const pageOf = <S extends Schema.Top>(item: S, identifier: string) =>
  Schema.Struct({ items: Schema.Array(item), nextCursor }).annotate({ identifier });

interface LimitBounds {
  readonly minimum?: number;
  readonly maximum?: number;
  readonly description?: string;
}

const CheckAnnotation = Schema.Struct({
  description: Schema.optionalKey(Schema.String),
  representation: Schema.optionalKey(
    Schema.Struct({
      id: Schema.String,
      payload: Schema.optionalKey(Schema.Unknown),
    }),
  ),
});
const BoundsPayload = Schema.Struct({
  minimum: Schema.optionalKey(Schema.Number),
  maximum: Schema.optionalKey(Schema.Number),
});
const decodeCheckAnnotation = Schema.decodeUnknownOption(CheckAnnotation);
const decodeBoundsPayload = Schema.decodeUnknownOption(BoundsPayload);

const extractLimitBounds = (ast: SchemaAST.AST): LimitBounds | undefined => {
  const checks = "checks" in ast && Array.isArray(ast.checks) ? ast.checks : [];
  let isInt = false;
  let minimum: number | undefined;
  let maximum: number | undefined;
  let description: string | undefined =
    typeof ast.annotations?.["description"] === "string"
      ? ast.annotations["description"]
      : undefined;

  for (const check of checks) {
    const parsed = decodeCheckAnnotation(check.annotations);
    if (parsed._tag === "None") continue;
    if (parsed.value.description !== undefined) description = parsed.value.description;
    const repr = parsed.value.representation;
    if (repr === undefined) continue;
    if (repr.id === "effect/schema/isInt") {
      isInt = true;
    } else if (
      repr.id === "effect/schema/isBetween" ||
      repr.id === "effect/schema/isGreaterThanOrEqualTo" ||
      repr.id === "effect/schema/isLessThanOrEqualTo"
    ) {
      const bounds = decodeBoundsPayload(repr.payload);
      if (bounds._tag === "Some") {
        if (bounds.value.minimum !== undefined) minimum = bounds.value.minimum;
        if (bounds.value.maximum !== undefined) maximum = bounds.value.maximum;
      }
    }
  }

  if (!isInt) return undefined;
  return {
    ...(minimum === undefined ? {} : { minimum }),
    ...(maximum === undefined ? {} : { maximum }),
    ...(description === undefined ? {} : { description }),
  };
};

const openApiPathOf = (path: string): string => path.replaceAll(/:([^/]+)/gu, "{$1}");

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Rewrites integer `limit` query parameters in the generated OpenAPI 3.1
 * document from `{ type: "string" }` (the wire form of `NumberFromString` /
 * `FiniteFromString`) to `{ type: "integer", minimum, maximum, description }`
 * so OpenAPI docs and generated SDKs accept numeric `limit` values while the
 * server continues decoding URL query strings.
 */
export const applyNumericLimitSchemas = <
  Id extends string,
  Groups extends HttpApiGroup.Constraint,
  S extends Record<string, unknown>,
>(
  api: HttpApi.HttpApi<Id, Groups>,
  spec: S,
): S => {
  const boundsByOp = new Map<string, LimitBounds>();
  HttpApi.reflect(api, {
    onGroup: () => {},
    onEndpoint: ({ endpoint }) => {
      const query = endpoint.query;
      if (query === undefined || query.ast._tag !== "Objects") return;
      for (const prop of query.ast.propertySignatures) {
        if (prop.name !== "limit") continue;
        const bounds = extractLimitBounds(prop.type);
        if (bounds !== undefined) {
          boundsByOp.set(
            `${endpoint.method.toLowerCase()} ${openApiPathOf(endpoint.path)}`,
            bounds,
          );
        }
      }
    },
  });

  const paths = spec["paths"];
  if (!isRecord(paths)) return spec;

  const methods = ["get", "post", "put", "patch", "delete"] as const;
  for (const [path, pathItem] of Object.entries(paths)) {
    if (!isRecord(pathItem)) continue;
    for (const method of methods) {
      const operation = pathItem[method];
      if (!isRecord(operation) || !Array.isArray(operation["parameters"])) continue;
      const bounds = boundsByOp.get(`${method} ${path}`);
      if (bounds === undefined) continue;
      for (const parameter of operation["parameters"]) {
        if (!isRecord(parameter)) continue;
        if (parameter["in"] !== "query" || parameter["name"] !== "limit") continue;
        parameter["schema"] = {
          type: "integer",
          ...(bounds.minimum === undefined ? {} : { minimum: bounds.minimum }),
          ...(bounds.maximum === undefined ? {} : { maximum: bounds.maximum }),
          ...(bounds.description === undefined ? {} : { description: bounds.description }),
        };
      }
    }
  }

  return spec;
};
