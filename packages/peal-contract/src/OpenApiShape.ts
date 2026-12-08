// The shape of the OpenAPI document's schemas, for the SDK generator. Effect
// writes a property's own annotations (`annotateKey({ description })`) as one
// more `allOf` member next to its type: `{ type: "string", allOf: [{
// description }] }`, or `{ allOf: [{ $ref }, { description }] }` for a named
// schema. The SDK generator types such a property `unknown`, so the document
// folds those members into the schema they annotate.

type JsonObject = Record<string, unknown>;

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The keywords that say something about a schema without constraining a value. */
const annotationKeywords = new Set([
  "title",
  "description",
  "default",
  "examples",
  "readOnly",
  "writeOnly",
  "deprecated",
]);

/** The keywords whose values are data, not schemas: never folded. */
const dataKeywords = new Set(["default", "examples", "example", "enum", "const"]);

const annotatesOnly = (member: unknown): member is JsonObject =>
  isRecord(member) &&
  Object.keys(member).length > 0 &&
  Object.keys(member).every((key) => annotationKeywords.has(key));

const isReferenceOnly = (member: unknown): member is { readonly $ref: string } =>
  isRecord(member) && typeof member["$ref"] === "string" && Object.keys(member).length === 1;

const fold = (node: unknown): unknown => {
  if (Array.isArray(node)) return node.map(fold);
  if (!isRecord(node)) return node;
  const folded: JsonObject = {};
  for (const [key, child] of Object.entries(node)) {
    folded[key] = dataKeywords.has(key) ? child : fold(child);
  }
  const members = folded["allOf"];
  if (!Array.isArray(members)) return folded;
  const annotations = members.filter(annotatesOnly);
  if (annotations.length === 0) return folded;
  const rest = members.filter((member) => !annotatesOnly(member));
  // The member's annotations win: they are the property's own, the more specific.
  const merged: JsonObject = {};
  for (const [key, child] of Object.entries(folded)) if (key !== "allOf") merged[key] = child;
  for (const annotation of annotations) Object.assign(merged, annotation);
  const [only] = rest;
  if (rest.length === 0) return merged;
  if (
    rest.length === 1 &&
    isReferenceOnly(only) &&
    Object.keys(merged).every((key) => annotationKeywords.has(key))
  ) {
    // OpenAPI 3.1 takes keywords beside a `$ref`.
    return { $ref: only.$ref, ...merged };
  }
  return { ...merged, allOf: rest };
};

/**
 * Folds every `allOf` member that only annotates into the schema it
 * annotates, at any depth of the document, so that the SDK types the
 * property as its schema says.
 */
export const foldAnnotationMembers = (spec: Record<string, unknown>): Record<string, unknown> => {
  const folded: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(spec)) folded[key] = fold(child);
  return folded;
};

const sameJson = (left: unknown, right: unknown): boolean => {
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((item, index) => sameJson(item, right[index]))
    );
  }
  if (!isRecord(left) || !isRecord(right)) return left === right;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => key in right && sameJson(left[key], right[key]))
  );
};

const plain = (node: unknown): unknown => {
  if (Array.isArray(node)) return node.map(plain);
  if (!isRecord(node)) return node;
  const rebuilt: JsonObject = {};
  for (const [key, child] of Object.entries(node)) {
    rebuilt[key] = dataKeywords.has(key) ? child : plain(child);
  }
  const prefix = rebuilt["prefixItems"];
  const repeatsItems =
    Array.isArray(prefix) &&
    "items" in rebuilt &&
    prefix.every((member) => sameJson(member, rebuilt["items"]));
  return repeatsItems
    ? Object.fromEntries(Object.entries(rebuilt).filter(([key]) => key !== "prefixItems"))
    : rebuilt;
};

/**
 * Effect writes a non-empty array (`Schema.NonEmptyArray`) as `prefixItems`
 * holding its item's schema once, then `items` and `minItems: 1`. The SDK
 * generator types that a fixed tuple, so the document drops `prefixItems`
 * wherever each member is `items` again: the array then says the same with
 * `items` and `minItems` alone.
 */
export const plainNonEmptyArrays = (spec: Record<string, unknown>): Record<string, unknown> => {
  const rebuilt: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(spec)) rebuilt[key] = plain(child);
  return rebuilt;
};
