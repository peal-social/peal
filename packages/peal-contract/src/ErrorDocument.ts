import * as Predicate from "effect/Predicate";
import { errorCodeOf, generalErrors } from "./ErrorCodes.ts";
import { isOpenApiNode, type OpenApiNode, type OpenApiValue } from "./OpenApiShape.ts";

// The errors of the OpenAPI document, as the server sends them. Effect names
// an error's encoded schema `<Tag>Encoded` and keeps the envelope optional,
// as the contract's classes do (`Errors.ts`), so that a handler builds an
// error with its own fields only. On the wire the server always fills
// `code`, `message` and `requestId` (`Answers.ts` in peal-server), so the
// document names each error after its tag, requires the three fields, and
// gives `code` as the literal the server sends.

const httpMethods = ["get", "put", "post", "patch", "delete"] as const;
const envelope = ["code", "message", "requestId"] as const;
const schemaRef = (name: string) => `#/components/schemas/${name}`;

/** The general errors any operation may answer, whatever it declares. */
const answeredEverywhere = generalErrors.filter(({ status }) => [400, 500, 503].includes(status));
/** The general errors an operation that takes a body may answer besides. */
const answeredWithBody = generalErrors.filter(({ status }) => status === 413);
type GeneralError = (typeof generalErrors)[number];

/**
 * A 503 can come from the edge or from a restart, before the server writes
 * anything: its body may be no JSON at all, so the document requires none of
 * its fields.
 */
const unenveloped = new Set<string>(["ServiceUnavailable"]);
const unenvelopedNote =
  " It may also come from the edge or from a restart with no JSON body, so none of these fields is certain.";

/** An error schema's tag: its `_tag`'s single value, when it carries the envelope. */
const errorTagOf = (schema: OpenApiValue): string | undefined => {
  if (!isOpenApiNode(schema) || !isOpenApiNode(schema["properties"])) return undefined;
  const properties = schema["properties"];
  const tag = properties["_tag"];
  const values = isOpenApiNode(tag) ? tag["enum"] : undefined;
  if (!Array.isArray(values) || values.length !== 1) {
    return undefined;
  }
  const [first] = values;
  if (!Predicate.isString(first)) {
    return undefined;
  }
  return envelope.every((field) => isOpenApiNode(properties[field])) ? first : undefined;
};

/** Requires the envelope and states `code` as the literal of `tag`. */
const requireEnvelope = (schema: OpenApiNode, tag: string): void => {
  const properties = schema["properties"];
  if (!isOpenApiNode(properties)) return;
  properties["code"] = { type: "string", enum: [errorCodeOf(tag)] };
  const required = Array.isArray(schema["required"]) ? schema["required"] : [];
  schema["required"] = [...new Set(["_tag", ...envelope, ...required])];
};

/** Replaces every `$ref` found in `renames`, at any depth. */
const renameReferences = (value: OpenApiValue, renames: ReadonlyMap<string, string>): void => {
  if (Array.isArray(value)) {
    for (const item of value) renameReferences(item, renames);
    return;
  }
  if (!isOpenApiNode(value)) return;
  for (const [key, child] of Object.entries(value)) {
    const renamed = key === "$ref" && Predicate.isString(child) ? renames.get(child) : undefined;
    if (renamed === undefined) renameReferences(child, renames);
    else value[key] = renamed;
  }
};

/** The schema of a general error: the envelope alone, under its tag. */
const generalErrorSchema = ({ message, tag }: GeneralError) => {
  const properties = {
    _tag: { type: "string", enum: [tag] },
    code: { type: "string", enum: [errorCodeOf(tag)] },
    message: { type: "string" },
    requestId: { type: "string" },
  };
  if (unenveloped.has(tag)) {
    return {
      type: "object",
      description: `${message}${unenvelopedNote}`,
      properties,
      additionalProperties: false,
    };
  }
  return {
    type: "object",
    description: message,
    properties,
    required: ["_tag", ...envelope],
    additionalProperties: false,
  };
};

/** Adds the general errors to an operation's answers, beside any of the same status. */
const answerGeneralErrors = (operation: OpenApiValue): void => {
  if (!isOpenApiNode(operation) || !isOpenApiNode(operation["responses"])) return;
  const responses = operation["responses"];
  const general =
    operation["requestBody"] === undefined
      ? answeredEverywhere
      : [...answeredEverywhere, ...answeredWithBody];
  for (const { message, status, tag } of general) {
    const ref = { $ref: schemaRef(tag) };
    const existing = responses[String(status)];
    const content = isOpenApiNode(existing) ? existing["content"] : undefined;
    const json = isOpenApiNode(content) ? content["application/json"] : undefined;
    if (!isOpenApiNode(existing) || !isOpenApiNode(json) || !isOpenApiNode(json["schema"])) {
      responses[String(status)] = {
        description: message,
        content: { "application/json": { schema: ref } },
      };
      continue;
    }
    const schema = json["schema"];
    const members = Array.isArray(schema["anyOf"]) ? schema["anyOf"] : [schema];
    json["schema"] = { anyOf: [...members, ref] };
    // Effect's own joiner for the descriptions of several errors of one status.
    const existingDescription = existing["description"];
    existing["description"] = Predicate.isString(existingDescription)
      ? `${existingDescription} | ${message}`
      : message;
  }
};

/**
 * States the error envelope as the server sends it, in the generated
 * OpenAPI document: every error schema is named after its tag, requires
 * `_tag`, `code`, `message` and `requestId`, and gives `code` as its
 * literal; every operation answers the general `BadRequest` (400),
 * `InternalError` (500) and `ServiceUnavailable` (503), and one that takes
 * a body `PayloadTooLarge` (413). A 503 requires no field, since it may come
 * without a body. A tag that would collide with another schema keeps its
 * name, and the contract's test fails.
 */
export const applyErrorEnvelope = <S extends OpenApiNode>(spec: S): S => {
  const components = spec["components"];
  const schemas = isOpenApiNode(components) ? components["schemas"] : undefined;
  if (!isOpenApiNode(components) || !isOpenApiNode(schemas)) return spec;

  const renames = new Map<string, string>();
  const rebuilt: OpenApiNode = {};
  for (const [name, schema] of Object.entries(schemas)) {
    const tag = errorTagOf(schema);
    if (tag === undefined || !isOpenApiNode(schema)) {
      rebuilt[name] = schema;
      continue;
    }
    requireEnvelope(schema, tag);
    const renamed = name !== tag && !(tag in schemas) && !(tag in rebuilt);
    if (renamed) renames.set(schemaRef(name), schemaRef(tag));
    rebuilt[renamed ? tag : name] = schema;
  }
  for (const general of [...answeredEverywhere, ...answeredWithBody]) {
    if (!(general.tag in rebuilt)) rebuilt[general.tag] = generalErrorSchema(general);
  }
  components["schemas"] = rebuilt;

  renameReferences(spec["paths"], renames);
  renameReferences(rebuilt, renames);

  const paths = spec["paths"];
  if (isOpenApiNode(paths)) {
    for (const pathItem of Object.values(paths)) {
      if (!isOpenApiNode(pathItem)) continue;
      for (const method of httpMethods) answerGeneralErrors(pathItem[method]);
    }
  }
  return spec;
};
