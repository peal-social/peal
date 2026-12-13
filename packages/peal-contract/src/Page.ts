import * as HttpApi from "effect/http-api/HttpApi";
import type * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type * as SchemaAST from "effect/SchemaAST";
import { isOpenApiNode, type OpenApiNode, type OpenApiValue } from "./OpenApiShape.ts";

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
    Schema.FiniteFromString.pipe(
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
  minimum: Schema.optionalKey(Schema.Finite),
  maximum: Schema.optionalKey(Schema.Finite),
});
const decodeCheckAnnotation = Schema.decodeUnknownOption(CheckAnnotation);
const decodeBoundsPayload = Schema.decodeUnknownOption(BoundsPayload);

interface MutableLimitState {
  isInt: boolean;
  minimum: number | undefined;
  maximum: number | undefined;
  description: string | undefined;
}

const boundRepresentationIds = new Set([
  "effect/schema/isBetween",
  "effect/schema/isGreaterThanOrEqualTo",
  "effect/schema/isLessThanOrEqualTo",
]);

const checksOf = (
  ast: SchemaAST.AST,
): ReadonlyArray<{ readonly annotations?: Schema.Annotations.Filter | undefined }> =>
  "checks" in ast && Array.isArray(ast.checks) ? ast.checks : [];

const descriptionOf = (ast: SchemaAST.AST): string | undefined => {
  const description = ast.annotations?.["description"];
  return Predicate.isString(description) ? description : undefined;
};

const applyBounds = (state: MutableLimitState, bounds: typeof BoundsPayload.Type): void => {
  if (bounds.minimum !== undefined) state.minimum = bounds.minimum;
  if (bounds.maximum !== undefined) state.maximum = bounds.maximum;
};

const applyCheckAnnotation = (
  state: MutableLimitState,
  annotations: Schema.Annotations.Filter | undefined,
): void => {
  const parsed = decodeCheckAnnotation(annotations);
  if (parsed._tag === "None") return;
  if (parsed.value.description !== undefined) state.description = parsed.value.description;
  const repr = parsed.value.representation;
  if (repr === undefined) return;
  if (repr.id === "effect/schema/isInt") {
    state.isInt = true;
  } else if (boundRepresentationIds.has(repr.id)) {
    const bounds = decodeBoundsPayload(repr.payload);
    if (bounds._tag === "Some") applyBounds(state, bounds.value);
  }
};

const toLimitBounds = (state: MutableLimitState): LimitBounds | undefined => {
  if (!state.isInt) return undefined;
  return {
    ...(state.minimum === undefined ? {} : { minimum: state.minimum }),
    ...(state.maximum === undefined ? {} : { maximum: state.maximum }),
    ...(state.description === undefined ? {} : { description: state.description }),
  };
};

const extractLimitBounds = (ast: SchemaAST.AST): LimitBounds | undefined => {
  const state: MutableLimitState = {
    isInt: false,
    minimum: undefined,
    maximum: undefined,
    description: descriptionOf(ast),
  };

  for (const check of checksOf(ast)) {
    applyCheckAnnotation(state, check.annotations);
  }

  return toLimitBounds(state);
};

const openApiPathOf = (path: string): string => path.replaceAll(/:([^/]+)/gu, "{$1}");

const httpMethods = ["get", "post", "put", "patch", "delete"] as const;

const recordEndpointLimitBounds = (
  boundsByOp: Map<string, LimitBounds>,
  method: string,
  path: string,
  query: { readonly ast: SchemaAST.AST } | undefined,
): void => {
  if (query === undefined || query.ast._tag !== "Objects") return;
  const limitProp = query.ast.propertySignatures.find((prop) => prop.name === "limit");
  if (limitProp === undefined) return;
  const bounds = extractLimitBounds(limitProp.type);
  if (bounds !== undefined) {
    boundsByOp.set(`${method.toLowerCase()} ${openApiPathOf(path)}`, bounds);
  }
};

const collectLimitBounds = <Id extends string, Groups extends HttpApiGroup.Constraint>(
  api: HttpApi.HttpApi<Id, Groups>,
): Map<string, LimitBounds> => {
  const boundsByOp = new Map<string, LimitBounds>();
  HttpApi.reflect(api, {
    onGroup: () => {},
    onEndpoint: ({ endpoint }) => {
      recordEndpointLimitBounds(boundsByOp, endpoint.method, endpoint.path, endpoint.query);
    },
  });
  return boundsByOp;
};

const limitSchemaOf = (bounds: LimitBounds): OpenApiNode => {
  const schema: OpenApiNode = { type: "integer" };
  if (bounds.minimum !== undefined) schema["minimum"] = bounds.minimum;
  if (bounds.maximum !== undefined) schema["maximum"] = bounds.maximum;
  if (bounds.description !== undefined) schema["description"] = bounds.description;
  return schema;
};

const rewriteLimitParameters = (operation: OpenApiValue, bounds: LimitBounds | undefined): void => {
  if (
    bounds === undefined ||
    !isOpenApiNode(operation) ||
    !Array.isArray(operation["parameters"])
  ) {
    return;
  }
  for (const parameter of operation["parameters"]) {
    if (!isOpenApiNode(parameter) || parameter["in"] !== "query" || parameter["name"] !== "limit") {
      continue;
    }
    parameter["schema"] = limitSchemaOf(bounds);
  }
};

const rewritePathItemLimits = (
  path: string,
  pathItem: OpenApiValue,
  boundsByOp: ReadonlyMap<string, LimitBounds>,
): void => {
  if (!isOpenApiNode(pathItem)) return;
  for (const method of httpMethods) {
    rewriteLimitParameters(pathItem[method], boundsByOp.get(`${method} ${path}`));
  }
};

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
  S extends OpenApiNode,
>(
  api: HttpApi.HttpApi<Id, Groups>,
  spec: S,
): S => {
  const paths = spec["paths"];
  if (!isOpenApiNode(paths)) return spec;

  const boundsByOp = collectLimitBounds(api);
  for (const [path, pathItem] of Object.entries(paths)) {
    rewritePathItemLimits(path, pathItem, boundsByOp);
  }

  return spec;
};
