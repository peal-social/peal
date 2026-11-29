import { Predicate, Schema, SchemaAST } from "effect";
import type { JsonSchema } from "effect";
import { HttpApi } from "effect/http-api";
import type { HttpApiGroup, OpenApi } from "effect/http-api";

import type { ComponentExample } from "./component-example.ts";

// What `OpenApi.fromApi` leaves out or writes in a shape the reference and
// the linter read less well, put right on the generated document. Each
// step writes only what the contract already says: a description its
// schemas hold, a header the server sends, an example its schemas encode.

type Json = Schema.Json;

type JsonObject = Schema.JsonObject;

const isJsonObject = (value: Json | undefined): value is JsonObject =>
  Predicate.isObject(value);

const isJsonArray = (value: Json | undefined): value is readonly Json[] =>
  Array.isArray(value);

const isString = (value: Json | undefined): value is string =>
  Predicate.isString(value);

const decodeJsonObject = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.JsonObject)
);

/**
 * A part of the generated document as JSON: Effect's schemas leave
 * `undefined` values, which JSON drops.
 */
const toJsonObject = (
  part: JsonSchema.JsonSchema | OpenApi.OpenAPISpecParameter
): JsonObject => decodeJsonObject(JSON.stringify(part));

const annotationKeys = new Set([
  "default",
  "deprecated",
  "description",
  "examples",
  "readOnly",
  "title",
  "writeOnly",
]);

const isAnnotationOnly = (node: JsonObject): boolean =>
  Object.keys(node).every((key) => annotationKeys.has(key));

const isBareReference = (node: JsonObject): boolean =>
  Object.keys(node).length === 1 && isString(node["$ref"]);

/**
 * A field's description (`annotateKey`) as Effect writes it, an `allOf`
 * beside the field's schema, written on the schema itself: a reference
 * keeps its `$ref` with the description beside it, as OpenAPI 3.1 allows.
 * An `allOf` that holds anything else (a second pattern) stays.
 */
const folded = (node: JsonObject): JsonObject => {
  const members = node["allOf"];

  const objects = isJsonArray(members) ? members.filter(isJsonObject) : [];

  if (!isJsonArray(members) || objects.length !== members.length) {
    return node;
  }

  const notes = objects.filter(isAnnotationOnly);
  const others = objects.filter((member) => !isAnnotationOnly(member));

  const rest = Object.fromEntries(
    Object.entries(node).filter(([key]) => key !== "allOf")
  );

  const said = Object.fromEntries(notes.flatMap(Object.entries));
  const [only] = others;

  if (only === undefined) {
    return { ...rest, ...said };
  }

  if (others.length === 1 && isBareReference(only) && isAnnotationOnly(rest)) {
    return Object.fromEntries([
      ...Object.entries(only),
      ...Object.entries(rest),
      ...Object.entries(said),
    ]);
  }

  // A check's `allOf` (a second pattern) stays, and the field's words
  // beside it come out of it.
  return Object.fromEntries([
    ...Object.entries(rest),
    ...Object.entries(said),
    ["allOf", others],
  ]);
};

/**
 * A tagged object's `_tag`, which Effect writes as an enum of one value,
 * described as what it is: the kind of object, which never changes.
 */
const withTagDescribed = (node: JsonObject): JsonObject => {
  const { properties } = node;
  const tag = isJsonObject(properties) ? properties["_tag"] : undefined;
  const values = isJsonObject(tag) ? tag["enum"] : undefined;
  const [kind] = isJsonArray(values) ? values : [];

  if (
    !isJsonObject(properties) ||
    !isJsonObject(tag) ||
    tag["description"] !== undefined ||
    !isJsonArray(values) ||
    values.length !== 1 ||
    !isString(kind)
  ) {
    return node;
  }

  const described = Object.fromEntries([
    ...Object.entries(tag),
    ["description", `The kind of object, always \`${kind}\`.`],
  ]);

  return Object.fromEntries([
    ...Object.entries(node),
    [
      "properties",
      Object.fromEntries([...Object.entries(properties), ["_tag", described]]),
    ],
  ]);
};

const deepFolded = (value: Json): Json => {
  if (isJsonArray(value)) {
    return value.map(deepFolded);
  }

  return isJsonObject(value)
    ? withTagDescribed(
        folded(
          Object.fromEntries(
            Object.entries(value).map(([key, item]) => [key, deepFolded(item)])
          )
        )
      )
    : value;
};

/** A schema of the generated document, read as JSON, folded. */
const foldedSchema = (schema: JsonObject): JsonObject => {
  const result = deepFolded(schema);

  return isJsonObject(result) ? result : {};
};

/**
 * A parameter's description, which Effect writes on its schema, on the
 * parameter, where the reference and the SDKs read it.
 */
const lifted = (
  parameter: OpenApi.OpenAPISpecParameter,
  declared: ReadonlyMap<string, string> | undefined
): OpenApi.OpenAPISpecParameter => {
  const written = toJsonObject(parameter)["schema"];
  const schema = foldedSchema(isJsonObject(written) ? written : {});
  const { description, ...rest } = schema;

  const said =
    parameter.description ??
    declared?.get(parameter.name.toLowerCase()) ??
    (isString(description) ? description : undefined);

  return said === undefined
    ? { ...parameter, schema }
    : { ...parameter, description: said, schema: rest };
};

const componentName = (schema: JsonObject): string | undefined => {
  const reference = schema["$ref"];
  const prefix = "#/components/schemas/";

  return isString(reference) && reference.startsWith(prefix)
    ? reference.slice(prefix.length)
    : undefined;
};

type Components = ReadonlyMap<string, JsonObject>;

const descriptionOf = (
  schema: JsonObject,
  components: Components
): string | undefined => {
  const name = componentName(schema);
  const target = name === undefined ? schema : components.get(name);
  const description = target?.["description"];

  return isString(description) ? description : undefined;
};

/** The first of a schema's own examples. */
const ownExample = (schema: JsonObject | undefined): Json | undefined => {
  const examples = schema?.["examples"];

  return isJsonArray(examples) ? examples[0] : undefined;
};

/**
 * An example of a schema, from what its parts already hold: a component's
 * example, a schema's own, a constant, an enum's first value, an array of
 * its items' example, an object of its fields' (each required one needed),
 * the first member of a union that has one, `null` for a schema that is
 * null. Nothing is made up: a string with no example has none.
 */
const exampleOf = (
  schema: JsonObject,
  components: Components
): Json | undefined => {
  const name = componentName(schema);

  if (name !== undefined) {
    return ownExample(components.get(name));
  }

  const own = ownExample(schema) ?? schema["const"];
  const { anyOf, enum: values, items, oneOf, properties, type } = schema;
  const members = anyOf ?? oneOf;

  if (own !== undefined) {
    return own;
  }

  if (isJsonArray(values)) {
    return values[0];
  }

  if (isJsonArray(members)) {
    const found = members.flatMap((member) =>
      isJsonObject(member) ? [exampleOf(member, components)] : []
    );

    return (
      found.find((value) => value !== undefined && value !== null) ??
      found.find((value) => value !== undefined)
    );
  }

  if (type === "null") {
    return null;
  }

  if (type === "array") {
    return arrayExample(schema, items, components);
  }

  return isJsonObject(properties)
    ? objectExample(schema, properties, components)
    : undefined;
};

/**
 * An array's example: its item's example, as many times as it needs
 * (`minItems`), or none where that would repeat an item it holds once
 * (`uniqueItems`); an empty array where it may be empty and its item has
 * no example.
 */
const arrayExample = (
  schema: JsonObject,
  items: Json | undefined,
  components: Components
): Json | undefined => {
  const { minItems, uniqueItems } = schema;
  const least = Predicate.isNumber(minItems) ? minItems : 0;
  const item = isJsonObject(items) ? exampleOf(items, components) : undefined;

  if (item === undefined) {
    return least === 0 ? [] : undefined;
  }

  return least > 1 && uniqueItems === true
    ? undefined
    : Array.from({ length: Math.max(1, least) }, () => item);
};

/**
 * An object's example, of its required fields' examples, when each one
 * has one.
 */
const objectExample = (
  schema: JsonObject,
  properties: JsonObject,
  components: Components
): Json | undefined => {
  const { required } = schema;
  const needed = isJsonArray(required) ? required.filter(isString) : [];

  // Required fields alone: optional ones may exclude each other by a check
  // the schema holds and JSON Schema cannot say (`platform` or
  // `platforms`).
  const fields = Object.entries(properties).flatMap(([key, property]) => {
    const value =
      isJsonObject(property) && needed.includes(key)
        ? exampleOf(property, components)
        : undefined;

    return value === undefined ? [] : [{ key, value }];
  });

  const given = new Set(fields.map(({ key }) => key));

  return needed.every((key) => given.has(key))
    ? Object.fromEntries(fields.map(({ key, value }) => [key, value]))
    : undefined;
};

/**
 * A body's schemas, folded. A body whose schema is a union shows the
 * example of its first member that has one, as the reference and the
 * linter read a union's own example only.
 */
const shownContent = (
  content: OpenApi.OpenApiSpecContent,
  components: Components
): OpenApi.OpenApiSpecContent =>
  Object.fromEntries(
    Object.entries(content).map(([type, media]) => {
      const schema = foldedSchema(toJsonObject(media.schema));

      const shown =
        componentName(schema) === undefined
          ? exampleOf(schema, components)
          : undefined;

      const finishedMedia = { ...media, schema };

      // `example` is OpenAPI's, which Effect's type leaves out.
      return [
        type,
        shown === undefined
          ? finishedMedia
          : Object.assign(finishedMedia, { example: shown }),
      ];
    })
  );

/** A request body's description: its payload schema's. */
const describedBody = (
  body: OpenApi.OpenAPISpecRequestBody,
  components: Components
): OpenApi.OpenAPISpecRequestBody => {
  const content = shownContent(body.content, components);

  const description = Object.values(content)
    .map((media) => descriptionOf(toJsonObject(media.schema), components))
    .find(isString);

  const finishedBody = { ...body, content };

  // `description` is OpenAPI's, which Effect's type leaves out.
  return description === undefined
    ? finishedBody
    : Object.assign(finishedBody, { description });
};

/**
 * The headers every answer to a bearer credential carries once it was
 * counted (the server's `RequestLimits`), as the IETF draft "RateLimit
 * header fields for HTTP" writes them. A session is not counted, and a
 * request refused before it is (401, 413) gets neither.
 */
const rateLimitHeaders = {
  RateLimit: {
    description:
      "What is left of the credential's limit, as `\"<policy>\";r=<requests>;t=<seconds>`: how many requests it may still send, and how many seconds until the window starts again. Sent on every answer to an API key or an application's token.",
    required: false,
    schema: { type: "string" },
  },
  "RateLimit-Policy": {
    description:
      "The credential's limit, as `\"<policy>\";q=<requests>;w=<seconds>`: how many requests it may send in each window of that many seconds. Sent on every answer to an API key or an application's token.",
    required: false,
    schema: { type: "string" },
  },
} satisfies Record<string, OpenApi.OpenAPISpecHeader>;

/** What a 429 adds, the limiter's and a platform's alike. */
const retryAfterHeader = {
  "Retry-After": {
    description: "How many seconds to wait before sending the request again.",
    required: false,
    schema: { type: "string" },
  },
} satisfies Record<string, OpenApi.OpenAPISpecHeader>;

const uncounted = new Set(["401", "413"]);

const isCounted = (operation: OpenApi.OpenAPISpecOperation): boolean =>
  operation.security.some((requirement) => Object.keys(requirement).length > 0);

const finishedResponse = (
  status: string,
  response: OpenApi.OpenApiSpecResponse,
  counted: boolean,
  components: Components
): OpenApi.OpenApiSpecResponse => {
  const finishedAnswer = { ...response };

  if (response.content !== undefined) {
    finishedAnswer.content = shownContent(response.content, components);
  }

  if (counted && !uncounted.has(status)) {
    finishedAnswer.headers = {
      ...response.headers,
      ...rateLimitHeaders,
      ...(status === "429" ? retryAfterHeader : undefined),
    };
  }

  return finishedAnswer;
};

/**
 * Each operation's parameters' descriptions, by operation id and
 * lower-cased name, read from the contract's own schemas: Effect loses
 * the one on a query number (written as its string) and the one given to
 * a named schema at its key.
 */
export type ParameterDescriptions = ReadonlyMap<
  string,
  ReadonlyMap<string, string>
>;

const fieldsOf = (
  schema: Schema.Top | undefined
): readonly SchemaAST.PropertySignature[] => {
  const ast = schema?.ast;

  return ast !== undefined && SchemaAST.isObjects(ast)
    ? ast.propertySignatures
    : [];
};

/** What a field says it is: its key's description, else its schema's. */
const fieldDescription = (
  property: SchemaAST.PropertySignature
): string | undefined =>
  property.type.context?.annotations?.description ??
  SchemaAST.resolveDescription(property.type);

export const parameterDescriptions = <
  Id extends string,
  Groups extends HttpApiGroup.Constraint,
>(
  api: HttpApi.HttpApi<Id, Groups>
): ParameterDescriptions => {
  const found = new Map<string, ReadonlyMap<string, string>>();

  HttpApi.reflect(api, {
    onEndpoint: ({ endpoint, group }) => {
      const id = group.topLevel
        ? endpoint.identifier
        : `${group.identifier}.${endpoint.identifier}`;

      const said = [endpoint.params, endpoint.query, endpoint.headers]
        .flatMap(fieldsOf)
        .flatMap((property) => {
          const description = fieldDescription(property);

          return description === undefined
            ? []
            : [[String(property.name).toLowerCase(), description] as const];
        });

      found.set(id, new Map(said));
    },
    onGroup: () => {
      // Endpoints carry what this reads.
    },
  });

  return found;
};

const finishedOperation = (
  operation: OpenApi.OpenAPISpecOperation,
  components: Components,
  declared: ParameterDescriptions
): OpenApi.OpenAPISpecOperation => {
  const counted = isCounted(operation);
  const own = declared.get(operation.operationId);

  const finishedCall = {
    ...operation,
    parameters: operation.parameters.map((parameter) => lifted(parameter, own)),
    responses: Object.fromEntries(
      Object.entries(operation.responses).map(([status, response]) => [
        status,
        finishedResponse(status, response, counted, components),
      ])
    ),
  };

  if (operation.requestBody !== undefined) {
    finishedCall.requestBody = describedBody(operation.requestBody, components);
  }

  return finishedCall;
};

const methodNames: readonly OpenApi.OpenAPISpecMethodName[] = [
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
];

const finishedPaths = (
  paths: OpenApi.OpenAPISpecPaths,
  components: Components,
  declared: ParameterDescriptions
): OpenApi.OpenAPISpecPaths =>
  Object.fromEntries(
    Object.entries(paths).map(([path, item]) => [
      path,
      {
        ...item,
        ...Object.fromEntries(
          methodNames.flatMap((method) => {
            const operation = item[method];

            return operation === undefined
              ? []
              : [[method, finishedOperation(operation, components, declared)]];
          })
        ),
      },
    ])
  );

const isGeneric = (description: string): boolean =>
  description === "Success" || description === "Error";

/**
 * Each component an answer's body names, with its description. Effect
 * joins the descriptions of the schemas one status answers with " | ",
 * in the order of the body's `anyOf`: each part is its member's, when
 * they are as many.
 */
const describedMembers = (
  schema: JsonObject,
  description: string
): readonly (readonly [string, string])[] => {
  const name = componentName(schema);

  if (name !== undefined) {
    return description.includes(" | ") ? [] : [[name, description]];
  }

  const { anyOf } = schema;
  const members = isJsonArray(anyOf) ? anyOf.filter(isJsonObject) : [];

  const names = members.flatMap((member) => {
    const memberName = componentName(member);

    return memberName === undefined ? [] : [memberName];
  });

  const parts = description.split(" | ");

  return names.length === members.length && names.length === parts.length
    ? names.flatMap((memberName, index) => {
        const part = parts[index];

        return part === undefined ? [] : [[memberName, part] as const];
      })
    : [];
};

/**
 * What each component is described as. A `Schema.Class` (an entity, an
 * error) keeps its description on the class, where Effect writes it as the
 * description of the answers it is the body of, never on its component:
 * that description is the component's too.
 */
const classDescriptions = (
  paths: OpenApi.OpenAPISpecPaths
): ReadonlyMap<string, string> => {
  const found = new Map<string, string>();

  for (const item of Object.values(paths)) {
    for (const method of methodNames) {
      for (const response of Object.values(item[method]?.responses ?? {})) {
        const schemas = Object.values(response.content ?? {}).map((media) =>
          toJsonObject(media.schema)
        );

        const [schema] = schemas;

        const pairs =
          schemas.length === 1 &&
          schema !== undefined &&
          !isGeneric(response.description)
            ? describedMembers(schema, response.description)
            : [];

        for (const [name, description] of pairs) {
          if (!found.has(name)) {
            found.set(name, description);
          }
        }
      }
    }
  }

  return found;
};

/**
 * Each component, folded, with the description its class holds and the
 * examples `componentExamples` gives it.
 */
const finishedComponent = (
  name: string,
  schema: JsonSchema.JsonSchema,
  described: ReadonlyMap<string, string>,
  examples: readonly ComponentExample[]
): JsonObject => {
  const component = new Map<string, Json>(
    Object.entries(foldedSchema(toJsonObject(schema)))
  );

  const description = described.get(name);

  if (!component.has("description") && description !== undefined) {
    component.set("description", description);
  }

  const given = examples.flatMap((entry) =>
    entry.component === name ? [entry.json] : []
  );

  if (!component.has("examples") && given.length > 0) {
    component.set("examples", given);
  }

  return Object.fromEntries(component);
};

/**
 * Every component without an example given one of its parts' (an enum's
 * first value, a page of its items' example), round after round until no
 * more can be: a component's example may need another's.
 */
const composedExamples = (components: Components): Components => {
  const result = new Map(components);
  let added = true;

  while (added) {
    added = false;

    for (const [name, component] of result) {
      const composed =
        component["examples"] === undefined
          ? exampleOf(component, result)
          : undefined;

      if (composed !== undefined) {
        result.set(
          name,
          Object.fromEntries([
            ...Object.entries(component),
            ["examples", [composed]],
          ])
        );
        added = true;
      }
    }
  }

  return result;
};

/** The generated document, finished. */
export const finished = (
  document: OpenApi.OpenAPISpec,
  examples: readonly ComponentExample[],
  declared: ParameterDescriptions
): OpenApi.OpenAPISpec => {
  const { schemas } = document.components;
  const unknown = examples.filter(({ component }) => !(component in schemas));

  if (unknown.length > 0) {
    throw new Error(
      `Examples name components the document does not have: ${unknown.map(({ component }) => component).join(", ")}.`
    );
  }

  const described = classDescriptions(document.paths);

  const components = composedExamples(
    new Map(
      Object.entries(schemas).map(([name, schema]) => [
        name,
        finishedComponent(name, schema, described, examples),
      ])
    )
  );

  return {
    ...document,
    components: {
      ...document.components,
      schemas: Object.fromEntries(components),
    },
    paths: finishedPaths(document.paths, components, declared),
  };
};
