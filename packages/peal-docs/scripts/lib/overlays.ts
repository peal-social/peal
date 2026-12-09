// Generates the two OpenAPI 3.1 overlays Blume layers onto
// `peal-contract/out/openapi.json`:
// - `overlays/generated/webhooks.yaml`: one reference page per webhook event,
//   referencing the contract's own `<Type>WebhookEvent` component schemas.
// - `overlays/generated/sdk-samples.yaml`: a TypeScript `@peal-social/sdk`
//   sample (`peal.<group>.<endpoint>`) on every HTTP operation.
import { Predicate, Schema } from "effect";
import { webhookEventSchemaName } from "peal-contract/WebhookEvents";
import { webhookEventTypes } from "peal-contract/WebhooksGroup";

import { readPackageFile } from "./cli-utils.ts";
import type { GeneratedTextFile } from "./cli-utils.ts";
import { collectWebhookEvents } from "./references-webhooks.ts";

const JSON_MEDIA = "application/json";
const HTTP_METHODS = ["get", "post", "put", "patch", "delete"] as const;

interface JsonSchemaNode {
  readonly $ref?: string | undefined;
  readonly allOf?: readonly JsonSchemaNode[] | undefined;
  readonly anyOf?: readonly JsonSchemaNode[] | undefined;
  readonly const?: Schema.Json | undefined;
  readonly enum?: readonly Schema.Json[] | undefined;
  readonly exclusiveMinimum?: number | undefined;
  readonly format?: string | undefined;
  readonly items?: JsonSchemaNode | undefined;
  readonly maximum?: number | undefined;
  readonly minItems?: number | undefined;
  readonly minimum?: number | undefined;
  readonly oneOf?: readonly JsonSchemaNode[] | undefined;
  readonly properties?: Readonly<Record<string, JsonSchemaNode>> | undefined;
  readonly required?: readonly string[] | undefined;
  readonly type?: string | readonly string[] | undefined;
}

const JsonSchemaNodeSchema: Schema.Codec<JsonSchemaNode> = Schema.suspend(() =>
  Schema.Struct({
    $ref: Schema.optional(Schema.String),
    allOf: Schema.optional(Schema.Array(JsonSchemaNodeSchema)),
    anyOf: Schema.optional(Schema.Array(JsonSchemaNodeSchema)),
    const: Schema.optional(Schema.Json),
    enum: Schema.optional(Schema.Array(Schema.Json)),
    exclusiveMinimum: Schema.optional(Schema.Number),
    format: Schema.optional(Schema.String),
    items: Schema.optional(JsonSchemaNodeSchema),
    maximum: Schema.optional(Schema.Number),
    minItems: Schema.optional(Schema.Number),
    minimum: Schema.optional(Schema.Number),
    oneOf: Schema.optional(Schema.Array(JsonSchemaNodeSchema)),
    properties: Schema.optional(
      Schema.Record(Schema.String, JsonSchemaNodeSchema)
    ),
    required: Schema.optional(Schema.Array(Schema.String)),
    type: Schema.optional(
      Schema.Union([Schema.String, Schema.Array(Schema.String)])
    ),
  })
);

const ParameterSchema = Schema.Struct({
  in: Schema.String,
  name: Schema.String,
  required: Schema.optional(Schema.Boolean),
  schema: Schema.optional(JsonSchemaNodeSchema),
});

const MediaBodySchema = Schema.Struct({
  content: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Struct({ schema: Schema.optional(JsonSchemaNodeSchema) })
    )
  ),
  required: Schema.optional(Schema.Boolean),
});

const OperationSchema = Schema.Struct({
  operationId: Schema.optional(Schema.String),
  parameters: Schema.optional(Schema.Array(ParameterSchema)),
  requestBody: Schema.optional(MediaBodySchema),
  responses: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        content: Schema.optional(
          Schema.Record(Schema.String, Schema.Struct({}))
        ),
      })
    )
  ),
});

const PathItemSchema = Schema.Struct({
  delete: Schema.optional(OperationSchema),
  get: Schema.optional(OperationSchema),
  patch: Schema.optional(OperationSchema),
  post: Schema.optional(OperationSchema),
  put: Schema.optional(OperationSchema),
});

const OpenApiDocSchema = Schema.Struct({
  components: Schema.optional(
    Schema.Struct({
      schemas: Schema.optional(
        Schema.Record(Schema.String, JsonSchemaNodeSchema)
      ),
    })
  ),
  paths: Schema.Record(Schema.String, PathItemSchema),
});

type Operation = Schema.Schema.Type<typeof OperationSchema>;

type Schemas = Readonly<Record<string, JsonSchemaNode>>;

export interface GeneratedSdkSample {
  readonly method: (typeof HTTP_METHODS)[number];
  readonly operationId: string;
  readonly path: string;
  readonly source: string;
}

/** Route Blume generates for a webhook event page under `/reference`. */
export const webhookEventPath = (type: string): string =>
  `/reference/webhook-events/${type.replaceAll(/[._]/gu, "-")}`;

const webhookHeaders = [
  {
    description: "Unique delivery identifier (Standard Webhooks).",
    in: "header",
    name: "webhook-id",
    required: true,
    schema: { type: "string" },
  },
  {
    description: "Unix timestamp in seconds when Peal signed the delivery.",
    in: "header",
    name: "webhook-timestamp",
    required: true,
    schema: { type: "string" },
  },
  {
    description:
      "Space-separated `v1,<base64>` HMAC-SHA256 signatures over `<webhook-id>.<webhook-timestamp>.<rawBody>`.",
    in: "header",
    name: "webhook-signature",
    required: true,
    schema: { type: "string" },
  },
] as const;

const webhookResponses = {
  "200": {
    description:
      "Delivery acknowledged. Return any 2xx status within 10 seconds; non-2xx responses and timeouts are retried up to 8 times over ~24 hours.",
  },
} as const;

/** OpenAPI 3.1 overlay declaring one reference page per webhook event. */
export const webhookPagesOverlay = (): string => {
  const emittedTypes = new Set(
    collectWebhookEvents()
      .filter((event) => event.emitted)
      .map((event) => event.type)
  );

  const catalog: readonly {
    readonly type: (typeof webhookEventTypes)[number]["type"] | "webhook.test";
    readonly description: string;
  }[] = [
    ...webhookEventTypes,
    {
      description:
        "A test event sent when a member tests an endpoint without selecting a specific event type.",
      type: "webhook.test",
    },
  ];

  const webhooks = Object.fromEntries(
    catalog.map(({ description, type }) => {
      const statusNote =
        type === "webhook.test" || emittedTypes.has(type)
          ? ""
          : " Reserved in the catalog; not yet emitted by the server.";

      return [
        type,
        {
          post: {
            description: `${description}${statusNote} Verify the Standard Webhooks headers with \`verifyWebhook\` from \`@peal-social/sdk\` before parsing JSON.`,
            operationId: type,
            parameters: webhookHeaders,
            requestBody: {
              content: {
                [JSON_MEDIA]: {
                  schema: {
                    $ref: `#/components/schemas/${webhookEventSchemaName(type)}`,
                  },
                },
              },
              required: true,
            },
            responses: webhookResponses,
            summary: type,
            tags: ["webhookEvents"],
          },
        },
      ] as const;
    })
  );

  const overlay = {
    actions: [
      {
        target: "$.tags",
        update: [
          {
            description:
              "Events Peal sends to your HTTPS webhook endpoints, signed with Standard Webhooks HMAC-SHA256 headers.",
            externalDocs: {
              description: "Webhooks guide",
              url: "https://docs.peal.social/peal-api/webhooks",
            },
            name: "webhookEvents",
            "x-displayName": "Webhook events",
          },
        ],
      },
      {
        target: "$",
        update: { webhooks },
      },
    ],
    info: {
      title: "Peal webhook events",
      version: "1.0.0",
    },
    overlay: "1.1.0",
  };

  return `# Generated by scripts/generate-overlays.ts. Do not edit by hand.\n${Bun.YAML.stringify(overlay, null, 2)}`;
};

const refName = (ref: string): string | undefined =>
  ref.startsWith("#/components/schemas/")
    ? ref.slice("#/components/schemas/".length)
    : undefined;

const isJsonArray = Schema.is(Schema.Array(Schema.Json));
const isJsonRecord = Schema.is(Schema.Record(Schema.String, Schema.Json));

const primaryType = (type: JsonSchemaNode["type"]): string | undefined =>
  Predicate.isString(type) ? type : type?.find((item) => item !== "null");

const sampleString = (name: string, format: string | undefined): string => {
  if (format === "date-time") {
    return "2027-01-15T09:00:00Z";
  }

  if (format === "date") {
    return "2027-01-15";
  }

  if (
    format === "uri" ||
    format === "url" ||
    /(?:url|uri|link)$/iu.test(name)
  ) {
    return "https://example.com";
  }

  if (format === "email" || /email/iu.test(name)) {
    return "team@example.com";
  }

  if (/timezone/iu.test(name)) {
    return "UTC";
  }

  if (/^time$/iu.test(name)) {
    return "09:00";
  }

  if (/currency/iu.test(name)) {
    return "USD";
  }

  if (/country/iu.test(name)) {
    return "US";
  }

  if (/lang/iu.test(name)) {
    return "en";
  }

  if (/mime|contentType/iu.test(name)) {
    return "image/png";
  }

  if (/id$/iu.test(name)) {
    return "0190f3a0-0000-7000-8000-000000000001";
  }

  return "example";
};

const sampleNumber = (node: JsonSchemaNode): number => {
  const lower =
    node.exclusiveMinimum === undefined
      ? (node.minimum ?? 1)
      : node.exclusiveMinimum + 1;

  if (node.maximum !== undefined && lower > node.maximum) {
    return node.maximum;
  }

  return lower;
};

const isNullNode = (node: JsonSchemaNode): boolean =>
  node.type === "null" || node.const === null;

const sampleAllOf = (
  parts: readonly JsonSchemaNode[],
  schemas: Schemas,
  name: string,
  seen: ReadonlySet<string>
): Schema.Json => {
  const merged: Record<string, Schema.Json> = {};

  for (const part of parts) {
    const value = sampleFor(part, schemas, name, seen);

    if (isJsonRecord(value)) {
      Object.assign(merged, value);
    } else {
      return value;
    }
  }

  return merged;
};

const sampleObject = (
  node: JsonSchemaNode,
  schemas: Schemas,
  seen: ReadonlySet<string>
): Schema.Json => {
  const props = node.properties ?? {};
  const required = new Set(node.required);
  const entries: [string, Schema.Json][] = [];

  for (const [key, propSchema] of Object.entries(props)) {
    if (required.has(key)) {
      entries.push([key, sampleFor(propSchema, schemas, key, seen)]);
    }
  }

  return Object.fromEntries(entries);
};

const sampleTyped = (
  node: JsonSchemaNode,
  schemas: Schemas,
  name: string,
  seen: ReadonlySet<string>
): Schema.Json => {
  const kind = primaryType(node.type);

  if (kind === "string") {
    return sampleString(name, node.format);
  }

  if (kind === "integer" || kind === "number") {
    return sampleNumber(node);
  }

  if (kind === "boolean") {
    return true;
  }

  if (kind === "array") {
    const count = Math.max(node.minItems ?? 1, 1);

    return node.items === undefined
      ? []
      : Array.from({ length: count }, () =>
          sampleFor(node.items ?? {}, schemas, name, seen)
        );
  }

  return kind === "object" || node.properties !== undefined
    ? sampleObject(node, schemas, seen)
    : "example";
};

const sampleFor = (
  node: JsonSchemaNode,
  schemas: Schemas,
  name: string,
  seen: ReadonlySet<string>
): Schema.Json => {
  if (node.$ref !== undefined) {
    const targetName = refName(node.$ref);
    const resolved = targetName === undefined ? undefined : schemas[targetName];

    return targetName === undefined ||
      resolved === undefined ||
      seen.has(targetName)
      ? {}
      : sampleFor(resolved, schemas, name, new Set([...seen, targetName]));
  }

  if (node.const !== undefined) {
    return node.const;
  }

  if (node.enum !== undefined && node.enum.length > 0) {
    return node.enum[0] ?? null;
  }

  const variants = node.anyOf ?? node.oneOf;

  if (variants !== undefined && variants.length > 0) {
    const branch = variants.find((item) => !isNullNode(item)) ?? variants[0];

    return branch === undefined ? null : sampleFor(branch, schemas, name, seen);
  }

  if (node.allOf !== undefined && node.allOf.length > 0) {
    return sampleAllOf(node.allOf, schemas, name, seen);
  }

  return sampleTyped(node, schemas, name, seen);
};

const VALID_IDENTIFIER = /^[A-Za-z_$][\w$]*$/u;

const formatTsLiteral = (value: Schema.Json, indent = 0): string => {
  const pad = "  ".repeat(indent);
  const inner = "  ".repeat(indent + 1);

  if (isJsonArray(value)) {
    if (value.length === 0) {
      return "[]";
    }

    const items = value.map((item) => formatTsLiteral(item, indent + 1));
    const singleLine = `[${items.join(", ")}]`;

    if (!singleLine.includes("\n") && singleLine.length <= 60) {
      return singleLine;
    }

    return `[\n${items.map((item) => `${inner}${item},`).join("\n")}\n${pad}]`;
  }

  if (isJsonRecord(value)) {
    const entries = Object.entries(value);

    if (entries.length === 0) {
      return "{}";
    }

    const lines = entries.map(([key, item]) => {
      const formattedKey = VALID_IDENTIFIER.test(key)
        ? key
        : JSON.stringify(key);

      return `${inner}${formattedKey}: ${formatTsLiteral(item, indent + 1)},`;
    });

    return `{\n${lines.join("\n")}\n${pad}}`;
  }

  return JSON.stringify(value);
};

const formatSample = (
  operationId: string,
  operation: Operation,
  schemas: Schemas
): string => {
  const pathParams = (operation.parameters ?? []).filter(
    (param) => param.in === "path"
  );

  const requiredQuery = (operation.parameters ?? []).filter(
    (param) => param.in === "query" && param.required === true
  );

  const bodySchema = operation.requestBody?.content?.[JSON_MEDIA]?.schema;

  const args: Record<string, Schema.Json> = {};

  if (pathParams.length > 0) {
    args["path"] = Object.fromEntries(
      pathParams.map((param) => [
        param.name,
        sampleFor(
          param.schema ?? { type: "string" },
          schemas,
          param.name,
          new Set()
        ),
      ])
    );
  }

  if (requiredQuery.length > 0) {
    args["query"] = Object.fromEntries(
      requiredQuery.map((param) => [
        param.name,
        sampleFor(
          param.schema ?? { type: "string" },
          schemas,
          param.name,
          new Set()
        ),
      ])
    );
  }

  if (bodySchema !== undefined) {
    args["body"] = sampleFor(bodySchema, schemas, "body", new Set());
  }

  const hasArgs = Object.keys(args).length > 0;
  const callArgs = hasArgs ? formatTsLiteral(args) : "";

  const hasSuccessBody = Object.entries(operation.responses ?? {}).some(
    ([status, response]) =>
      status.startsWith("2") && response.content !== undefined
  );

  const lines = [
    'import { createPeal } from "@peal-social/sdk";',
    "",
    "const peal = createPeal();",
    "",
    hasSuccessBody
      ? `const { data, error } = await peal.${operationId}(${callArgs});`
      : `const { error } = await peal.${operationId}(${callArgs});`,
    "",
    "if (error !== undefined) {",
    "  throw error;",
    "}",
    ...(hasSuccessBody ? ["", "console.log(data);"] : []),
  ];

  return `${lines.join("\n")}\n`;
};

/** Every generated `@peal-social/sdk` sample for the public API. */
export const sdkSamples = (): readonly GeneratedSdkSample[] => {
  const doc = Schema.decodeUnknownSync(Schema.fromJsonString(OpenApiDocSchema))(
    readPackageFile("peal-contract/out/openapi.json")
  );

  const schemas = doc.components?.schemas ?? {};
  const samples: GeneratedSdkSample[] = [];

  for (const [routePath, pathItem] of Object.entries(doc.paths)) {
    for (const method of HTTP_METHODS) {
      const operation = pathItem[method];

      if (operation?.operationId === undefined) {
        continue;
      }

      samples.push({
        method,
        operationId: operation.operationId,
        path: routePath,
        source: formatSample(operation.operationId, operation, schemas),
      });
    }
  }

  return samples;
};

/** OpenAPI 3.1 overlay attaching a TypeScript SDK sample to every operation. */
export const sdkSamplesOverlay = (): string => {
  const actions = sdkSamples().map(({ method, path: routePath, source }) => ({
    target: `$.paths['${routePath}'].${method}`,
    update: {
      "x-codeSamples": [
        {
          label: "TypeScript SDK",
          lang: "typescript",
          source,
        },
      ],
    },
  }));

  const overlay = {
    actions,
    info: {
      title: "Peal TypeScript SDK samples",
      version: "1.0.0",
    },
    overlay: "1.1.0",
  };

  return `# Generated by scripts/generate-overlays.ts. Do not edit by hand.\n${Bun.YAML.stringify(overlay, null, 2)}`;
};

/** All generated OpenAPI overlays under `packages/peal-docs/overlays/generated/`. */
export const generatedOverlays = (): readonly GeneratedTextFile[] => [
  {
    content: webhookPagesOverlay(),
    relativePath: "webhooks.yaml",
  },
  {
    content: sdkSamplesOverlay(),
    relativePath: "sdk-samples.yaml",
  },
];
