import { readFileSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import * as OpenApi from "effect/http-api/OpenApi";
import type * as JsonSchema from "effect/JsonSchema";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { SubscribableType } from "peal-domain-shared/WebhookEvents";
import { errorCatalogue, generalErrorOf } from "../src/ErrorCatalogue.ts";
import { errorCodeOf, generalErrors } from "../src/ErrorCodes.ts";
import {
  foldAnnotationMembers,
  type OpenApiNode,
  type OpenApiValue,
  plainNonEmptyArrays,
} from "../src/OpenApiShape.ts";
import { isRefusedPath } from "../src/PathSpelling.ts";
import { PublicApi } from "../src/PublicApi.ts";
import { replayExtension, resendExtension } from "../src/Replay.ts";
import { webhookEventSchemaName } from "../src/WebhookEvents.ts";
import { type WebhookEventNameSchema, webhookEventTypes } from "../src/WebhooksGroup.ts";

// The document the SDK is generated from and the docs render, and the rules
// it is held to: a lint of the document as the contract writes it.

const document = OpenApi.fromApi(PublicApi);
const methods = ["get", "put", "post", "patch", "delete"] as const;
type Operation = NonNullable<(typeof document.paths)[string]["get"]> & {
  readonly [replayExtension]?: string;
  readonly [resendExtension]?: string;
};
const operations: ReadonlyArray<{
  readonly path: string;
  readonly method: string;
  readonly operation: Operation;
}> = Object.entries(document.paths).flatMap(([path, item]) =>
  methods.flatMap((method) => {
    const operation = item[method];
    return operation === undefined ? [] : [{ path, method, operation }];
  }),
);

describe("the OpenAPI document", () => {
  it("is what out/openapi.json holds (bun nx run peal-contract:generate)", () => {
    const committed: unknown = JSON.parse(
      readFileSync(new URL("../out/openapi.json", import.meta.url), "utf8"),
    );
    expect(document).toStrictEqual(committed);
  });

  it("serves every operation under /api/v1, each with its own id, a summary, a description and the bearer scheme", () => {
    expect(operations.length).toBeGreaterThan(50);
    const ids = operations.map(({ operation }) => operation.operationId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const { path, method, operation } of operations) {
      const where = `${method.toUpperCase()} ${path}`;
      expect(path.startsWith("/api/v1/"), where).toBe(true);
      expect(operation.summary, where).toBeTruthy();
      expect(operation.description, where).toBeTruthy();
      expect(operation.security, where).toStrictEqual([{ bearer: [] }]);
      expect(isRefusedPath(path), where).toBe(false);
    }
  });

  it("names every operation <group>.<endpoint>, under its group's tag", () => {
    for (const { path, method, operation } of operations) {
      const where = `${method.toUpperCase()} ${path}`;
      expect(operation.operationId, where).toMatch(/^[a-z][A-Za-z0-9]*\.[a-z][A-Za-z0-9]*$/u);
      expect(operation.tags, where).toStrictEqual([operation.operationId.split(".")[0]]);
    }
  });

  it("labels every tag, and declares every tag an operation uses", () => {
    const tags = Schema.decodeUnknownSync(
      Schema.Array(Schema.Struct({ name: Schema.String, "x-displayName": Schema.NonEmptyString })),
    )(document.tags);
    const declared = new Set(tags.map((tag) => tag.name));
    expect(declared.size).toBe(tags.length);
    for (const { path, method, operation } of operations) {
      for (const tag of operation.tags ?? []) {
        expect(declared.has(tag), `${method.toUpperCase()} ${path}: ${tag}`).toBe(true);
      }
    }
  });

  it("resolves every reference to a schema it holds", () => {
    const text = JSON.stringify(document);
    const references = [...text.matchAll(/"\$ref":"#\/components\/schemas\/([^"]+)"/gu)].map(
      (match) => match[1] ?? "",
    );
    const missing = [...new Set(references)].filter(
      (name) => !(decodeURIComponent(name) in document.components.schemas),
    );
    expect(references.length).toBeGreaterThan(0);
    expect(missing).toStrictEqual([]);
  });

  it("declares each changing operation's Idempotency-Key, and the workspace header everywhere", () => {
    for (const { path, method, operation } of operations) {
      const headers = (operation.parameters ?? []).flatMap((parameter) =>
        "in" in parameter && parameter.in === "header" ? [parameter.name] : [],
      );
      expect(headers, `${method} ${path}`).toContain("peal-workspace");
      if (method !== "get") expect(headers, `${method} ${path}`).toContain("idempotency-key");
    }
  });
  it("declares every query limit parameter as a bounded integer", () => {
    const limits = operations.flatMap(({ path, method, operation }) =>
      (operation.parameters ?? []).flatMap((parameter) =>
        "in" in parameter && parameter.in === "query" && parameter.name === "limit"
          ? [{ where: `${method.toUpperCase()} ${path}`, schema: parameter.schema }]
          : [],
      ),
    );
    expect(limits.length).toBeGreaterThan(20);
    for (const { where, schema } of limits) {
      expect(schema, where).toMatchObject({ type: "integer" });
      const bounded = schema as { readonly minimum?: unknown; readonly maximum?: unknown };
      expect(Predicate.isNumber(bounded.minimum) && bounded.minimum >= 1, where).toBe(true);
      expect(
        Predicate.isNumber(bounded.minimum) &&
          Predicate.isNumber(bounded.maximum) &&
          bounded.maximum >= bounded.minimum,
        where,
      ).toBe(true);
    }
  });
});

/** A schema of the document, read as plain JSON. */
type Json = Readonly<OpenApiNode>;
const isJson = (value: OpenApiValue | JsonSchema.JsonSchema | OpenApi.OpenAPISpec): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const schemas: Readonly<Record<string, Json>> = Object.fromEntries(
  Object.entries(document.components.schemas).flatMap(([name, schema]) =>
    isJson(schema) ? [[name, schema]] : [],
  ),
);
const propertyOf = (schema: Json | undefined, name: string): Json | undefined => {
  const properties = schema?.["properties"];
  const property = isJson(properties) ? properties[name] : undefined;
  return isJson(property) ? property : undefined;
};
/** The tag of an error schema: its `_tag`'s single value. */
const tagOf = (schema: Json): string | undefined => {
  const values = propertyOf(schema, "_tag")?.["enum"];
  if (!Array.isArray(values) || values.length !== 1) return undefined;
  const [first] = values;
  return Predicate.isString(first) ? first : undefined;
};
/** The schemas an answer of a status may carry, by name. */
const answeredWith = (operation: Operation, status: string): ReadonlyArray<string> => {
  const response = operation.responses?.[Number(status)];
  const schema = response?.content?.["application/json"]?.schema;
  const members: ReadonlyArray<OpenApiValue | JsonSchema.JsonSchema> =
    isJson(schema) && Array.isArray(schema["anyOf"]) ? schema["anyOf"] : [schema];
  return members.flatMap((member) => {
    const ref = isJson(member) ? member["$ref"] : undefined;
    return Predicate.isString(ref) ? [ref.replace("#/components/schemas/", "")] : [];
  });
};
/** The general errors the document states every operation may answer. */
const answeredEverywhere = generalErrors.filter(({ status }) => [400, 500, 503].includes(status));
/** Those it states only where a body is taken. */
const answeredWithBody = generalErrors.filter(({ status }) => status === 413);
/** Those it states with no envelope required: they may come from the edge, without a body. */
const unenveloped = new Set(["ServiceUnavailable"]);

/** Every property name a schema holds, through references, unions and arrays. */
const propertyNames = (
  schema: JsonSchema.JsonSchema | OpenApiValue,
  seen = new Set<JsonSchema.JsonSchema | OpenApiValue>(),
  found = new Set<string>(),
): Set<string> => {
  if (!isJson(schema) || seen.has(schema)) return found;
  seen.add(schema);
  const ref = schema["$ref"];
  if (Predicate.isString(ref)) {
    const name = ref.split("/").at(-1) ?? "";
    return propertyNames(document.components.schemas[name], seen, found);
  }
  const properties = schema["properties"];
  if (isJson(properties)) {
    for (const [name, property] of Object.entries(properties)) {
      found.add(name);
      propertyNames(property, seen, found);
    }
  }
  for (const key of ["items", "additionalProperties"]) propertyNames(schema[key], seen, found);
  for (const key of ["anyOf", "oneOf", "allOf", "prefixItems"]) {
    const members = schema[key];
    if (Array.isArray(members)) {
      for (const member of members) {
        propertyNames(member, seen, found);
      }
    }
  }
  return found;
};

describe("the document's idempotent replays", () => {
  const changing = operations.filter(({ method }) => method !== "get");

  it("marks every changing operation whose answer holds a secret or a token as one that gives no answer back", () => {
    const secretLike = (name: string) =>
      /secret/iu.test(name) || /token$/iu.test(name) || name === "selection";
    for (const { path, method, operation } of changing) {
      const held = Object.entries(operation.responses ?? {})
        .filter(([status]) => status.startsWith("2"))
        .flatMap(([, response]) =>
          Object.values(response.content ?? {}).flatMap((content) => [
            ...propertyNames(content.schema),
          ]),
        )
        .filter(secretLike);
      if (held.length === 0) continue;
      expect(
        operation[replayExtension],
        `${method.toUpperCase()} ${path} answers ${held.join(", ")}`,
      ).toBeDefined();
    }
  });

  it("names each operation that gives no answer back, and says why in its description", () => {
    const marked = changing.flatMap(({ path, method, operation }) => {
      const rule = operation[replayExtension];
      if (rule === undefined) return [];
      expect(operation.description, `${method} ${path}`).toContain("Idempotency-Key");
      return [`${method.toUpperCase()} ${path} ${rule}`];
    });
    expect(marked.toSorted()).toStrictEqual(
      [
        // Answers that hold a secret, a one-time value or an address that expires.
        "POST /api/v1/webhooks runsAgain",
        "POST /api/v1/connect-links runsAgain",
        "POST /api/v1/media runsAgain",
        "POST /api/v1/connect/{platform} runsAgain",
        "POST /api/v1/connect/{platform}/callback runsAgain",
        "POST /api/v1/connect/{platform}/accounts runsAgain",
        "POST /api/v1/connect/{platform}/secret runsAgain",
        "POST /api/v1/ads/preview runsAgain",
        // A key of their own, or a new value each call.
        "POST /api/v1/posts/bulk-import unguarded",
        "POST /api/v1/webhooks/{webhookId}/rotate-secret unguarded",
      ].toSorted(),
    );
  });
});

describe("the document's writes a client does not send again", () => {
  const writes = operations.filter(
    ({ method }) => method === "post" || method === "put" || method === "patch",
  );
  const where = (method: string, path: string) => `${method.toUpperCase()} ${path}`;
  const adsGroups = new Set(["ads", "adsCreatives", "adsLeads", "adsTargeting"]);

  it("marks every write that may answer AdNetworkUnavailable", () => {
    for (const { path, method, operation } of writes) {
      if (!JSON.stringify(operation.responses).includes("/AdNetworkUnavailable")) continue;
      expect(operation[resendExtension], where(method, path)).toBe("never");
    }
  });

  it("marks every POST, PUT and PATCH of the ads groups", () => {
    for (const { path, method, operation } of writes) {
      if (!(operation.tags ?? []).some((tag) => adsGroups.has(tag))) continue;
      expect(operation[resendExtension], where(method, path)).toBe("never");
    }
  });

  it("marks, or lists as safe to send again, every write that may answer a platform's or an ad network's failure", () => {
    // A write that declares one of these errors calls a platform or an ad
    // network inside the request (the inbox's refusals answer
    // MessagesUnavailable or LabelUnavailable). It is sent once
    // (x-peal-resend, or x-peal-replay, which the SDK sends once too), unless
    // sending it again does no harm: its effect goes through a command id from
    // the Idempotency-Key, or its platform call sets the same state again.
    // Those go below, each with the reason, checked in its handler.
    const platformFailures = [
      "/PlatformUnreachable",
      "/PlatformRateLimited",
      "/AdNetworkUnavailable",
      "/MessagesUnavailable",
      "/LabelUnavailable",
    ];
    const safeToSendAgain = {
      "PUT /api/v1/social-accounts/{socialAccountId}/messages":
        "a command id from the key, and it sets the same on or off state again",
      "POST /api/v1/inbox/conversations":
        "the platform opens the same conversation again, and the message goes through a command id from the key",
      "POST /api/v1/inbox/conversations/{conversationId}/typing":
        "it sets the same typing indicator again",
      "POST /api/v1/inbox/conversations/{conversationId}/messages":
        "the message goes through a command id from the key",
      "POST /api/v1/inbox/conversations/{conversationId}/labels":
        "it assigns the same label to the conversation again",
    } as const satisfies Readonly<Record<string, string>>;
    const seen = new Set<string>();
    for (const { path, method, operation } of writes) {
      const responses = JSON.stringify(operation.responses);
      if (!platformFailures.some((failure) => responses.includes(failure))) continue;
      const marked =
        operation[resendExtension] === "never" || operation[replayExtension] !== undefined;
      expect(marked !== where(method, path) in safeToSendAgain, where(method, path)).toBe(true);
      seen.add(where(method, path));
    }
    for (const listed of Object.keys(safeToSendAgain)) expect([...seen], listed).toContain(listed);
  });

  it("marks, beside those and the ads groups, the writes that publish or start something outside Peal, and nothing else", () => {
    // The ads groups are marked whole, so a write of theirs that answers no
    // AdNetworkUnavailable (a boost, a staged change) is marked too.
    const others = writes.flatMap(({ path, method, operation }) =>
      operation[resendExtension] === "never" &&
      !JSON.stringify(operation.responses).includes("/AdNetworkUnavailable") &&
      !(operation.tags ?? []).some((tag) => adsGroups.has(tag))
        ? [where(method, path)]
        : [],
    );
    expect(others.toSorted()).toStrictEqual(
      [
        "POST /api/v1/inbox/mentions/reply",
        "POST /api/v1/inbox/labels",
        "POST /api/v1/inbox/conversations/{conversationId}/accept",
        "POST /api/v1/inbox/conversations/{conversationId}/thread-control",
        "POST /api/v1/inbox/conversations/{conversationId}/messages/{messageId}/reactions",
        "PATCH /api/v1/inbox/conversations/{conversationId}/messages/{messageId}",
        "POST /api/v1/social-accounts/{socialAccountId}/youtube-playlists",
        "POST /api/v1/social-accounts/{socialAccountId}/pinterest-boards",
        "POST /api/v1/workflows/{workflowId}/trigger",
      ].toSorted(),
    );
  });

  it("says in each marked description that the SDK does not send it again by itself", () => {
    for (const { path, method, operation } of operations) {
      const mark = operation[resendExtension];
      expect(mark === undefined || mark === "never", where(method, path)).toBe(true);
      if (mark === undefined) continue;
      expect(operation.description, where(method, path)).toContain(
        "The SDK does not send this request again by itself",
      );
      // One that runs again has given its own reason, such as a preview's,
      // which changes nothing: the group's would contradict it.
      if (operation[replayExtension] !== undefined) {
        expect(operation.description, where(method, path)).not.toContain("act twice");
      }
    }
  });
});

describe("the document's 409 for a key in use", () => {
  const inUse = (operation: Operation) =>
    answeredWith(operation, "409").includes("IdempotencyKeyInUse");

  it("is declared on each write that holds the key, and on no read or write that keeps nothing for it", () => {
    for (const { path, method, operation } of operations) {
      const holdsKey = method !== "get" && operation[replayExtension] !== "unguarded";
      expect(inUse(operation), `${method.toUpperCase()} ${path}`).toBe(holdsKey);
    }
  });
});

describe("the document's errors", () => {
  it("names every error after its tag and requires the envelope the server fills", () => {
    const errors = Object.entries(schemas).flatMap(([name, schema]) => {
      const tag = tagOf(schema);
      return tag === undefined ? [] : [{ name, schema, tag }];
    });
    expect(errors.length).toBeGreaterThan(100);
    for (const { name, schema, tag } of errors) {
      expect(name).toBe(tag);
      if (unenveloped.has(tag)) {
        expect(schema["required"], tag).toBeUndefined();
        continue;
      }
      expect(schema["required"], tag).toEqual(
        expect.arrayContaining(["_tag", "code", "message", "requestId"]),
      );
      expect(propertyOf(schema, "code"), tag).toStrictEqual({
        type: "string",
        enum: [errorCodeOf(tag)],
      });
    }
    const stated = new Set<string>(
      [...answeredEverywhere, ...answeredWithBody].map(({ tag }) => tag),
    );
    const unstated = new Set<string>(
      generalErrors.filter(({ tag }) => !stated.has(tag)).map(({ tag }) => tag),
    );
    for (const entry of errorCatalogue()) {
      if (unstated.has(entry.tag)) continue;
      expect(propertyOf(schemas[entry.tag], "code")?.["enum"], entry.tag).toStrictEqual([
        entry.code,
      ]);
    }
  });

  it("documents the general errors on every operation, and 413 on every one that takes a body", () => {
    for (const { path, method, operation } of operations) {
      for (const { status, tag } of answeredEverywhere) {
        expect(answeredWith(operation, String(status)), `${method} ${path}`).toContain(tag);
      }
      if (operation.requestBody === undefined) continue;
      for (const { status, tag } of answeredWithBody) {
        expect(answeredWith(operation, String(status)), `${method} ${path}`).toContain(tag);
      }
    }
    for (const { status, tag } of [...answeredEverywhere, ...answeredWithBody]) {
      expect(propertyOf(schemas[tag], "code")?.["enum"]).toStrictEqual([
        generalErrorOf(status).code,
      ]);
    }
  });
});

/** Every object of the document, at any depth, with where it is. */
const objectsOf = (
  value: OpenApiValue | OpenApi.OpenAPISpec,
  at: string,
): ReadonlyArray<{ at: string; node: Json }> =>
  Array.isArray(value)
    ? value.flatMap((item, index) => objectsOf(item, `${at}/${String(index)}`))
    : isJson(value)
      ? [
          { at, node: value },
          ...Object.entries(value).flatMap(([key, child]) => objectsOf(child, `${at}/${key}`)),
        ]
      : [];
const annotationKeywords = new Set([
  "title",
  "description",
  "default",
  "examples",
  "readOnly",
  "writeOnly",
  "deprecated",
]);

describe("the document's schemas", () => {
  it("keeps no allOf member that only annotates, which the SDK would type unknown", () => {
    const annotating = objectsOf(document, "#").flatMap(({ at, node }) => {
      const members = node["allOf"];
      return Array.isArray(members) &&
        members.some(
          (member) =>
            isJson(member) &&
            Object.keys(member).length > 0 &&
            Object.keys(member).every((key) => annotationKeywords.has(key)),
        )
        ? [at]
        : [];
    });
    expect(annotating).toStrictEqual([]);
  });

  it("writes a non-empty array as an array with minItems, which the SDK types as an array, not a tuple", () => {
    const prefixed = objectsOf(document, "#").flatMap(({ at, node }) =>
      "prefixItems" in node ? [at] : [],
    );
    expect(prefixed).toStrictEqual([]);
    expect(propertyOf(schemas["NewWebhook"], "eventTypes")).toMatchObject({
      type: "array",
      minItems: 1,
      items: { $ref: "#/components/schemas/WebhookEventName" },
    });
  });

  it("names its platform in every target option", () => {
    const members = schemas["TargetOptions"]?.["anyOf"];
    expect(Array.isArray(members)).toBe(true);
    const platforms = (Array.isArray(members) ? members : []).map((member) => {
      const reference = isJson(member) ? member["$ref"] : undefined;
      const name = Predicate.isString(reference) ? reference.split("/").at(-1) : undefined;
      const option = name === undefined ? undefined : schemas[name];
      expect(option?.["required"], name).toContain("platform");
      const values = propertyOf(option, "platform")?.["enum"];
      expect(Array.isArray(values) && values.length === 1, name).toBe(true);
      return Array.isArray(values) ? values[0] : undefined;
    });
    expect(platforms.length).toBeGreaterThan(10);
    expect(new Set(platforms).size).toBe(platforms.length);
  });

  it("names every webhook event type in WebhookEventName, which types the catalogue's entries", () => {
    expect(schemas["WebhookEventName"]?.["enum"]).toStrictEqual(
      webhookEventTypes.map(({ type }) => type),
    );
    expect(propertyOf(schemas["WebhookEventType"], "type")?.["$ref"]).toBe(
      "#/components/schemas/WebhookEventName",
    );
  });
});

describe("the document's webhook events", () => {
  const types = [...webhookEventTypes.map(({ type }) => type), "webhook.test" as const];

  it("documents every event a webhook can send, and their union", () => {
    for (const type of types) {
      const event = schemas[webhookEventSchemaName(type)];
      expect(event, type).toBeDefined();
      expect(propertyOf(event, "type")?.["enum"], type).toStrictEqual([type]);
      expect(propertyOf(event, "data")?.["required"], type).toContain("workspaceId");
      expect(event?.["required"], type).toEqual(
        expect.arrayContaining(["type", "data", "id", "timestamp", "version"]),
      );
    }
    const members = schemas["WebhookEvent"]?.["anyOf"];
    expect(Array.isArray(members) ? members : []).toStrictEqual(
      types.map((type) => ({ $ref: `#/components/schemas/${webhookEventSchemaName(type)}` })),
    );
  });

  it("lists the same event types as the catalogue", () => {
    // A type missing from either list does not compile.
    type WebhookEventName = typeof WebhookEventNameSchema.Type;
    const sameTypes: [WebhookEventName] extends [SubscribableType]
      ? [SubscribableType] extends [WebhookEventName]
        ? true
        : false
      : false = true;
    expect(sameTypes).toBe(true);
  });

  it("names each event schema after its type", () => {
    expect(webhookEventSchemaName("post.unpublish_failed")).toBe("PostUnpublishFailedWebhookEvent");
    expect(webhookEventSchemaName("workflow.run.started")).toBe("WorkflowRunStartedWebhookEvent");
    expect(new Set(types.map(webhookEventSchemaName)).size).toBe(types.length);
  });
});

describe("folding annotation members", () => {
  const fold = (schema: Json) => foldAnnotationMembers({ schema })["schema"];

  it("folds a property's own description into its type", () => {
    expect(fold({ type: "string", allOf: [{ description: "d" }] })).toStrictEqual({
      type: "string",
      description: "d",
    });
  });

  it("writes a described reference as the reference with its description", () => {
    expect(
      fold({ allOf: [{ $ref: "#/components/schemas/A" }, { description: "d" }] }),
    ).toStrictEqual({ $ref: "#/components/schemas/A", description: "d" });
  });

  it("keeps a member that constrains the value", () => {
    const constrained = { type: "string", allOf: [{ pattern: "^a" }] };
    expect(fold(constrained)).toStrictEqual(constrained);
    expect(fold({ type: "string", allOf: [{ pattern: "^a" }, { title: "t" }] })).toStrictEqual({
      type: "string",
      title: "t",
      allOf: [{ pattern: "^a" }],
    });
  });

  it("prefers the member's description, the property's own", () => {
    expect(
      fold({ type: "string", description: "schema", allOf: [{ description: "property" }] }),
    ).toStrictEqual({ type: "string", description: "property" });
  });

  it("folds inside arrays and nested properties", () => {
    expect(
      fold({
        type: "object",
        properties: {
          tags: { type: "array", items: { type: "string", allOf: [{ description: "tag" }] } },
          options: { anyOf: [{ type: "string", allOf: [{ description: "o" }] }] },
        },
      }),
    ).toStrictEqual({
      type: "object",
      properties: {
        tags: { type: "array", items: { type: "string", description: "tag" } },
        options: { anyOf: [{ type: "string", description: "o" }] },
      },
    });
  });
});

describe("plain non-empty arrays", () => {
  const plain = (schema: Json) => plainNonEmptyArrays({ schema })["schema"];

  it("drops prefixItems that repeat items, keeping minItems", () => {
    expect(
      plain({
        type: "array",
        prefixItems: [{ type: "string", description: "d" }],
        minItems: 1,
        items: { description: "d", type: "string" },
      }),
    ).toStrictEqual({ type: "array", minItems: 1, items: { description: "d", type: "string" } });
  });

  it("keeps a tuple whose members differ from items", () => {
    const tuple = {
      type: "array",
      prefixItems: [{ type: "string" }, { type: "number" }],
      items: { type: "string" },
    };
    expect(plain(tuple)).toStrictEqual(tuple);
  });
});

describe("the error catalogue", () => {
  it("gives every error one code, its tag in snake case, and a message", () => {
    const catalogue = errorCatalogue();
    expect(new Set(catalogue.map(({ code }) => code)).size).toBe(catalogue.length);
    for (const entry of catalogue) {
      expect(entry.code).toBe(errorCodeOf(entry.tag));
      expect(entry.message.length, entry.tag).toBeGreaterThan(10);
    }
    expect(catalogue.map(({ code }) => code)).toEqual(
      expect.arrayContaining([
        "invalid_request",
        "unauthenticated",
        "forbidden",
        "workspace_header_required",
        "workspace_not_found",
        "post_not_found",
        "not_found",
      ]),
    );
  });
});

describe("refused path spellings", () => {
  it("refuses encoded slashes, backslashes, semicolons and dot segments, in the path only", () => {
    for (const path of [
      "/api/v1/posts/a%2Fb",
      "/api/v1/posts/a%5cb",
      "/api/v1/posts/a\\b",
      "/api/v1/posts;x",
      "/api/v1/../x",
      "/api/v1/%2e%2e/x",
      "/api/v1/./x",
    ]) {
      expect(isRefusedPath(path), path).toBe(true);
    }
    for (const path of ["/api/v1/posts", "/api/v1/posts/abc?cursor=a%2Fb", "/api/v1/posts/a.b"]) {
      expect(isRefusedPath(path), path).toBe(false);
    }
  });
});
