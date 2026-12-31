import { readFileSync } from "node:fs";

import { Schema } from "effect";

import { fieldDescriptions } from "./api-fields.ts";
import { resolveRepoFile } from "./repo-file.ts";
import type {
  ApiEndpointMethod,
  ApiEndpointRequestTab,
  ParamRow,
} from "./site-content.ts";

type Json = Schema.Json;

type JsonObject = Readonly<Record<string, Json>>;

/** Who may call an endpoint, mirrored from the server's authorization checks. */
type ApiAccess =
  | { readonly kind: "public" }
  | { readonly kind: "scope"; readonly scope: string }
  | { readonly kind: "session"; readonly who: string };

const owner: ApiAccess = { kind: "session", who: "a workspace owner" };
const read: ApiAccess = { kind: "scope", scope: "workspace:read" };
const write: ApiAccess = { kind: "scope", scope: "workspace:write" };
const publish: ApiAccess = { kind: "scope", scope: "workspace:publish" };
const adsRead: ApiAccess = { kind: "scope", scope: "ads:read" };
const adsPropose: ApiAccess = { kind: "scope", scope: "ads:propose" };

/**
 * Keyed by OpenAPI `operationId`. Sources: `requireWorkspaceAccess` and `requireHuman*` in
 * `packages/domain`, and `requireWorkspace` in `PublicRestHandlers.ts`.
 */
const accessByOperation = new Map<string, ApiAccess>([
  ["Peal.AcceptInvitation", { kind: "session", who: "the invited person" }],
  ["Peal.ApproveAdChange", owner],
  ["Peal.CancelPost", write],
  ["Peal.CancelSubscription", owner],
  ["Peal.ChangeMemberRole", owner],
  ["Peal.ConfigureAdAccountWrites", owner],
  ["Peal.ConfigureQueueSlots", write],
  ["Peal.ConfigureXGuardrail", owner],
  ["Peal.ConnectAdAccount", owner],
  ["Peal.ConnectSocialAccount", owner],
  ["Peal.CreateConnectLink", owner],
  ["Peal.CreatePost", write],
  ["Peal.CreateReviewBatch", write],
  ["Peal.CreateWorkspace", { kind: "session", who: "any signed-in person" }],
  ["Peal.DeleteMediaAsset", write],
  ["Peal.DisconnectAdAccount", owner],
  ["Peal.DisconnectSocialAccount", owner],
  ["Peal.EraseWorkspace", owner],
  ["Peal.InviteMember", owner],
  ["Peal.IssueApiKey", owner],
  ["Peal.MarkMediaReady", write],
  ["Peal.ProposeAdChange", adsPropose],
  [
    "Peal.RecordReviewDecision",
    { kind: "session", who: "an owner, an approver, or a review-link visitor" },
  ],
  ["Peal.RegisterWebhookEndpoint", owner],
  ["Peal.RejectAdChange", owner],
  ["Peal.RemoveMember", owner],
  ["Peal.RemovePaymentMethod", owner],
  ["Peal.RenameWorkspace", owner],
  ["Peal.ReserveMediaUpload", write],
  ["Peal.ResumeSocialAccount", owner],
  ["Peal.ReviewPost", { kind: "session", who: "an owner or an approver" }],
  ["Peal.RevokeApiKey", owner],
  ["Peal.RevokeConnectLink", owner],
  ["Peal.RevokeInvitation", owner],
  ["Peal.RevokeReviewBatch", write],
  ["Peal.RevokeWebhookEndpoint", owner],
  ["Peal.RollbackAdChange", owner],
  ["Peal.SchedulePost", publish],
  ["Peal.SetXAnalyticsOptIn", owner],
  ["Peal.SubmitPostForReview", write],
  ["Peal.UpdatePost", write],
  ["Peal.WorkspaceAds.get", adsRead],
  ["Peal.WorkspaceAds.watch", adsRead],
  ["Peal.WorkspaceAnalytics.get", adsRead],
  ["Peal.WorkspaceConnections.get", read],
  ["Peal.WorkspaceConnections.watch", read],
  ["Peal.WorkspaceEntitlements.get", read],
  ["Peal.WorkspaceKeys.get", read],
  ["Peal.WorkspaceMembers.get", read],
  ["Peal.WorkspacePosts.get", read],
  ["Peal.WorkspacePosts.watch", read],
  ["Peal.WorkspaceOrganicAnalytics.get", read],
  ["Peal.WorkspaceQueueSlots.get", read],
  ["Peal.WorkspaceReviews.get", read],
  ["Peal.WorkspaceWebhooks.get", write],
  ["rest.abortMediaUpload", write],
  ["rest.approveAdChangeSheet", owner],
  ["rest.approvePost", { kind: "session", who: "an owner or an approver" }],
  ["rest.completeMediaUpload", write],
  ["rest.connectBlueskyAppPassword", write],
  ["rest.createAdConnectSession", owner],
  ["rest.createConnectSession", write],
  ["rest.createProfile", write],
  ["rest.disconnectAdConnection", owner],
  ["rest.finalizeConnectSession", write],
  ["rest.getAdChangeSheet", adsRead],
  ["rest.getAnalyticsDelta", read],
  ["rest.getCapabilities", { kind: "public" }],
  ["rest.getConnectSession", read],
  ["rest.getOrganicAccountAnalytics", read],
  ["rest.getOrganicPostAnalytics", read],
  ["rest.getPaidAdAnalytics", adsRead],
  ["rest.getProfile", read],
  ["rest.getUsage", read],
  ["rest.ingestMediaFromUrl", write],
  ["rest.initiateMediaUpload", write],
  ["rest.listProfiles", read],
  ["rest.proposeAdChangeSheet", adsPropose],
  ["rest.rejectAdChangeSheet", owner],
  ["rest.replayWebhookDelivery", write],
  ["rest.resignMediaUploadParts", write],
  ["rest.retryPostTarget", publish],
  ["rest.rollbackAdChangeSheet", owner],
  ["rest.sendTestWebhook", write],
  ["rest.updateAdAccountSafety", owner],
  ["rest.upsertProfileByExternalId", write],
  ["rest.validatePost", read],
]);

const groupInfo: ReadonlyMap<
  string,
  { readonly label: string; readonly summary: string }
> = new Map([
  [
    "posts",
    {
      label: "Posts",
      summary: "Create, validate, schedule, review, cancel, and retry posts.",
    },
  ],
  [
    "media",
    { label: "Media", summary: "Upload images, videos, and PDFs for posts." },
  ],
  [
    "queues",
    {
      label: "Queue",
      summary: "Set the weekly slots your queue publishes in.",
    },
  ],
  [
    "reviews",
    {
      label: "Reviews",
      summary:
        "Share posts with a client for approval and read their decisions.",
    },
  ],
  [
    "connections",
    {
      label: "Connections",
      summary:
        "Read connected social accounts and manage client connect links.",
    },
  ],
  [
    "profiles",
    {
      label: "Profiles",
      summary: "Group accounts by customer, keyed by your own ID.",
    },
  ],
  [
    "connectSessions",
    {
      label: "Connect sessions",
      summary: "Let your own users connect their accounts from your product.",
    },
  ],
  [
    "analytics",
    {
      label: "Analytics",
      summary: "Read organic and paid metrics, or sync only what changed.",
    },
  ],
  [
    "ads",
    {
      label: "Ads",
      summary: "Read ad accounts, propose changes, and see their status.",
    },
  ],
  [
    "webhooks",
    {
      label: "Webhooks",
      summary: "Register endpoints, send tests, and replay failed deliveries.",
    },
  ],
  [
    "workspaces",
    {
      label: "Workspaces",
      summary: "Manage workspaces, members, invitations, and API keys.",
    },
  ],
  [
    "billing",
    {
      label: "Billing and usage",
      summary: "Read plan limits and usage, and manage the subscription.",
    },
  ],
  [
    "capabilities",
    {
      label: "Capabilities",
      summary: "Check which platforms this Peal server has switched on.",
    },
  ],
]);

const groupOrder: readonly string[] = [...groupInfo.keys()];

interface ApiErrorRow {
  readonly names: readonly string[];
  readonly status: number;
}

export interface ApiReferenceEndpoint {
  readonly access: ApiAccess;
  readonly bodyParams: readonly ParamRow[];
  readonly description: string;
  readonly errors: readonly ApiErrorRow[];
  readonly group: string;
  readonly groupLabel: string;
  readonly groupSlug: string;
  readonly href: string;
  /** Whether the TypeScript and Python SDKs have a method for it. */
  readonly inSdk: boolean;
  readonly method: ApiEndpointMethod;
  readonly path: string;
  readonly pathParams: readonly ParamRow[];
  readonly queryParams: readonly ParamRow[];
  readonly requestTabs: readonly ApiEndpointRequestTab[];
  readonly responseExample: string;
  readonly responseLang: "json" | "text";
  readonly sdkMethod: string;
  readonly slug: string;
  readonly summary: string;
}

export interface ApiReferenceGroup {
  readonly endpoints: readonly ApiReferenceEndpoint[];
  readonly label: string;
  readonly slug: string;
  readonly summary: string;
}

const JsonObjectSchema = Schema.Record(Schema.String, Schema.Json);

const isObject: (value: Json | undefined) => value is JsonObject =
  Schema.is(JsonObjectSchema);

const isList: (value: Json | undefined) => value is readonly Json[] = Schema.is(
  Schema.Array(Schema.Json)
);

const isText = Schema.is(Schema.String);
const isBoolean = Schema.is(Schema.Boolean);
const isNumber = Schema.is(Schema.Finite);

const overlay = (base: JsonObject, own: JsonObject): JsonObject =>
  Object.fromEntries([...Object.entries(base), ...Object.entries(own)]);

const objectAt = (source: JsonObject, key: string): JsonObject => {
  const value = source[key];

  return isObject(value) ? value : {};
};

const listAt = (source: JsonObject, key: string): readonly Json[] => {
  const value = source[key];

  return isList(value) ? value : [];
};

const textAt = (source: JsonObject, key: string): string | undefined => {
  const value = source[key];

  return isText(value) ? value : undefined;
};

const kebab = (value: string): string =>
  value.replaceAll(/(?<upper>[A-Z])/gu, "-$<upper>").toLowerCase();

const snake = (value: string): string => kebab(value).replaceAll("-", "_");

interface SchemaTools {
  readonly exampleOf: (
    schema: JsonObject,
    name: string,
    depth?: number
  ) => Json;
  readonly flatten: (
    schema: JsonObject,
    prefix?: string,
    depth?: number
  ) => readonly ParamRow[];
}

/** Realistic values by field name, so examples read like a real workspace. */
const sampleValues = new Map<string, Json>([
  ["adAccountId", "ad_meta_northstar"],
  ["apiKeyId", "key_ci"],
  ["appPassword", "abcd-efgh-ijkl-mnop"],
  ["byteSize", 2_480_000],
  ["comment", "Looks great, ship it."],
  ["connectLinkId", "cl_acme"],
  ["connectionId", "conn_li_northstar"],
  ["contentType", "image/jpeg"],
  ["createdAt", "2026-12-18T09:30:00.000Z"],
  ["currency", "USD"],
  ["currentDailyBudgetMinorUnits", 10_000],
  ["currentValue", "$100/day"],
  ["cursor", "eyJpZCI6InByb2ZfOGYyYSJ9"],
  ["dailyBudgetCapCents", 20_000],
  ["dailyBudgetCapMinorUnits", 20_000],
  ["dayOfWeek", 2],
  ["deliveryId", "whd_8f2a"],
  ["displayName", "Northstar Coffee"],
  ["email", "sam@example.com"],
  ["endpointId", "whe_prod"],
  ["etag", "9b2cf535f27731c974343645a3985328"],
  ["expiresAt", "2026-12-25T09:30:00.000Z"],
  ["externalAccountId", "urn:li:organization:1234567"],
  ["externalId", "customer_42"],
  ["field", "dailyBudget"],
  ["fileName", "launch.jpg"],
  ["handle", "northstar.example.com"],
  ["identifier", "northstar.bsky.social"],
  ["hour", 9],
  ["idempotencyKey", "launch_2026_12_18"],
  ["invitationId", "inv_sam"],
  ["invitedAt", "2026-12-14T09:30:00.000Z"],
  ["key", "ws_northstar"],
  ["kind", "updateBudget"],
  ["label", "Production"],
  ["maxUses", 5],
  ["mediaId", "med_launch"],
  ["mimeType", "image/jpeg"],
  ["minute", 30],
  ["monthlySpendCeilingCents", 400_000],
  ["monthlySpendCeilingMinorUnits", 400_000],
  ["name", "Northstar Coffee"],
  ["nextCursor", null],
  ["ownerId", "usr_maya"],
  ["partNumber", 1],
  ["platform", "linkedin"],
  ["postId", "post_launch"],
  ["profileId", "prof_8f2a"],
  ["proposalId", "prop_meta_01"],
  ["proposedDailyBudgetCents", 12_000],
  ["proposedDailyBudgetMinorUnits", 12_000],
  ["proposedValue", "$120/day"],
  ["rationale", "Return on ad spend stayed above 3.6x for seven days."],
  ["reason", "Hold until the new creative is ready."],
  ["redirectUrl", "https://app.example.com/settings/social"],
  ["reviewBatchId", "rvb_week_51"],
  ["reviewerName", "Dana"],
  ["scheduledAt", "2026-12-18T15:00:00.000Z"],
  ["serviceUrl", "https://bsky.social"],
  [
    "sha256",
    "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae",
  ],
  ["slug", "northstar"],
  ["socialAccountId", "conn_li_northstar"],
  ["sourceUrl", "https://cdn.example.com/launch.jpg"],
  ["storageKey", "workspaces/ws_northstar/media/med_launch/launch.jpg"],
  ["targetId", "tgt_linkedin"],
  ["targetRef", "adset_retargeting"],
  ["text", "Our winter blend is back."],
  ["time", "09:30"],
  ["timeZone", "Europe/Paris"],
  ["title", "Week 51"],
  ["tokenExpiresAt", "2027-02-16T09:30:00.000Z"],
  ["updatedAt", "2026-12-18T09:30:00.000Z"],
  ["url", "https://example.com/webhooks/peal"],
  ["userId", "usr_sam"],
  ["vaultRef", "vault_ref"],
  ["workspaceId", "ws_northstar"],
]);

/** Keys for records such as `connections`, which map an ID to its details. */
const sampleRecordKeys: ReadonlyMap<string, string> = new Map([
  ["accounts", "ad_meta_northstar"],
  ["altTextByMediaId", "med_launch"],
  ["batches", "rvb_week_51"],
  ["campaigns", "cmp_retargeting"],
  ["connectLinks", "cl_acme"],
  ["connections", "conn_li_northstar"],
  ["invitations", "inv_sam"],
  ["keys", "key_ci"],
  ["members", "usr_maya"],
  ["posts", "post_launch"],
  ["proposals", "prop_meta_01"],
]);

const enumExample = (
  schema: JsonObject,
  sample: Json | undefined
): Json | undefined => {
  const values = listAt(schema, "enum");

  return sample !== undefined && values.includes(sample) ? sample : values[0];
};

const scalarExample = (schema: JsonObject): Json => {
  const { minimum, type } = schema;

  if (type === "boolean") {
    return true;
  }

  if (type === "integer" || type === "number") {
    return isNumber(minimum) && minimum > 0 ? minimum : 0;
  }

  return type === "null" ? null : "string";
};

const makeSchemaTools = (components: JsonObject): SchemaTools => {
  const resolve = (schema: JsonObject): JsonObject => {
    const ref = textAt(schema, "$ref");

    if (ref !== undefined) {
      const target = objectAt(components, ref.split("/").at(-1) ?? "");
      const { $ref: _ref, ...own } = schema;

      return overlay(resolve(target), own);
    }

    const branches = [...listAt(schema, "anyOf"), ...listAt(schema, "oneOf")]
      .filter(isObject)
      .filter((branch) => branch["type"] !== "null");

    const [only] = branches;

    if (branches.length === 1 && only !== undefined) {
      const { anyOf: _anyOf, oneOf: _oneOf, ...own } = schema;

      return overlay(resolve(only), own);
    }

    return schema;
  };

  const variantsOf = (schema: JsonObject): readonly JsonObject[] =>
    [...listAt(schema, "anyOf"), ...listAt(schema, "oneOf")]
      .filter(isObject)
      .filter((branch) => branch["type"] !== "null");

  const typeLabel = (schema: JsonObject): string => {
    const resolved = resolve(schema);
    const values = listAt(resolved, "enum");

    if (values.length > 0) {
      return values.map((value) => JSON.stringify(value)).join(" | ");
    }

    if (resolved["type"] === "array") {
      const label = typeLabel(objectAt(resolved, "items"));

      return label.includes(" | ") ? `(${label})[]` : `${label}[]`;
    }

    return textAt(resolved, "type") ?? "object";
  };

  const isNullable = (schema: JsonObject): boolean =>
    [...listAt(schema, "anyOf"), ...listAt(schema, "oneOf")].some(
      (branch) => isObject(branch) && branch["type"] === "null"
    );

  const describe = (raw: JsonObject, name: string): string => {
    // A field's own description wins, since the same name can mean something else
    // elsewhere. A shared type's description is the last resort.
    const text = [
      textAt(raw, "description"),
      fieldDescriptions.get(name),
      textAt(resolve(raw), "description"),
    ].find(
      (candidate) =>
        candidate !== undefined && !candidate.startsWith("Opaque identifier")
    );

    return isNullable(raw)
      ? `${text ?? ""} Can be \`null\`.`.trim()
      : (text ?? "");
  };

  const flatten: SchemaTools["flatten"] = (schema, prefix = "", depth = 0) => {
    const resolved = resolve(schema);
    const required = new Set(listAt(resolved, "required"));
    const rows: ParamRow[] = [];

    for (const [name, raw] of Object.entries(
      objectAt(resolved, "properties")
    )) {
      if (!isObject(raw)) {
        continue;
      }

      const path = `${prefix}${name}`;
      const target = resolve(raw);

      rows.push({
        description: describe(raw, name),
        name: path,
        required: required.has(name),
        type: typeLabel(raw),
      });

      // `options` differs per platform; the platform pages document each variant.
      if (depth >= 3 || variantsOf(target).length > 1) {
        continue;
      }

      if (target["type"] === "array") {
        const items = resolve(objectAt(target, "items"));

        if (Object.keys(objectAt(items, "properties")).length > 0) {
          rows.push(...flatten(items, `${path}[].`, depth + 1));
        }
      } else if (Object.keys(objectAt(target, "properties")).length > 0) {
        rows.push(...flatten(target, `${path}.`, depth + 1));
      }
    }

    return rows;
  };

  const exampleObject = (
    schema: JsonObject,
    name: string,
    depth: number
  ): Json => {
    const properties = Object.entries(objectAt(schema, "properties"));
    const { additionalProperties } = schema;

    if (properties.length === 0) {
      const key = sampleRecordKeys.get(name) ?? name;

      return isObject(additionalProperties) && depth < 5
        ? { [key]: exampleOf(additionalProperties, name, depth + 1) }
        : {};
    }

    const required = new Set(listAt(schema, "required"));

    return Object.fromEntries(
      properties.flatMap(([key, value]) =>
        isObject(value) && required.has(key)
          ? [[key, exampleOf(value, key, depth + 1)]]
          : []
      )
    );
  };

  const exampleOf: SchemaTools["exampleOf"] = (schema, name, depth = 0) => {
    const sample = sampleValues.get(name);
    const resolved = resolve(schema);
    const allowed = enumExample(resolved, sample);

    if (allowed !== undefined) {
      return allowed;
    }

    const { type } = resolved;

    if (sample !== undefined && type !== "object" && type !== "array") {
      return sample;
    }

    const [variant] = variantsOf(resolved);

    if (variant !== undefined) {
      return exampleOf(variant, name, depth);
    }

    if (type === "array") {
      return depth > 5
        ? []
        : [exampleOf(objectAt(resolved, "items"), name, depth + 1)];
    }

    if (type === "object") {
      return exampleObject(resolved, name, depth);
    }

    return scalarExample(resolved);
  };

  return { exampleOf, flatten };
};

const indentAfterFirst = (text: string, spaces: number): string =>
  text.replaceAll("\n", `\n${" ".repeat(spaces)}`);

const IDENTIFIER_RE = /^[A-Za-z_$][\w$]*$/u;

/** Wraps entries in braces, one per line. */
const formatObject = (
  value: JsonObject,
  indent: string,
  depth: number,
  formatEntry: (key: string, item: Json) => string
): string => {
  const lines = Object.entries(value).map(
    ([key, item]) => `${indent.repeat(depth + 1)}${formatEntry(key, item)},\n`
  );

  return lines.length === 0
    ? "{}"
    : `{\n${lines.join("")}${indent.repeat(depth)}}`;
};

const toTypeScript = (value: Json, depth = 0): string => {
  if (isList(value)) {
    return value.length === 0
      ? "[]"
      : `[${value.map((item) => toTypeScript(item, depth)).join(", ")}]`;
  }

  if (isObject(value)) {
    return formatObject(
      value,
      "  ",
      depth,
      (key, item) =>
        `${IDENTIFIER_RE.test(key) ? key : JSON.stringify(key)}: ${toTypeScript(item, depth + 1)}`
    );
  }

  return JSON.stringify(value);
};

const toPython = (value: Json, depth = 0): string => {
  if (value === null) {
    return "None";
  }

  if (isBoolean(value)) {
    return value ? "True" : "False";
  }

  if (isList(value)) {
    return value.length === 0
      ? "[]"
      : `[${value.map((item) => toPython(item, depth)).join(", ")}]`;
  }

  if (isObject(value)) {
    return formatObject(
      value,
      "    ",
      depth,
      (key, item) => `"${snake(key)}": ${toPython(item, depth + 1)}`
    );
  }

  return JSON.stringify(value);
};

interface RequestInput {
  readonly access: ApiAccess;
  readonly body: Json | undefined;
  readonly group: string;
  readonly httpMethod: string;
  readonly inSdk: boolean;
  readonly path: string;
  readonly pathNames: readonly string[];
  readonly sdkMethod: string;
  readonly streaming: boolean;
}

const samplePathValue = (name: string): string => {
  const sample = sampleValues.get(name);

  return isText(sample) ? sample : `${snake(name)}_123`;
};

const quotedPathValues = (input: RequestInput): readonly string[] =>
  input.pathNames.map((name) => JSON.stringify(samplePathValue(name)));

const typeScriptSample = (input: RequestInput): string => {
  const args = [
    ...quotedPathValues(input),
    ...(input.body === undefined ? [] : [toTypeScript(input.body)]),
  ].join(", ");

  const call = `peal.${input.group}.${input.sdkMethod}(${args})`;

  return input.streaming
    ? `for await (const event of await ${call}) {\n  console.log(event);\n}`
    : `const result = await ${call};`;
};

const pythonSample = (input: RequestInput): string => {
  const pathValues = quotedPathValues(input);
  const bodyEntries = isObject(input.body) ? Object.entries(input.body) : [];

  const lines = [
    ...pathValues.map((value) => `    ${value},`),
    ...bodyEntries.map(
      ([key, value]) => `    ${snake(key)}=${toPython(value, 1)},`
    ),
  ];

  const args =
    bodyEntries.length === 0
      ? pathValues.join(", ")
      : `\n${lines.join("\n")}\n`;

  const call = `client.${snake(input.group)}.${snake(input.sdkMethod)}(${args})`;

  return input.streaming
    ? `for event in ${call}:\n    print(event)`
    : `result = ${call}`;
};

const curlSample = (input: RequestInput): string => {
  let concretePath = input.path;

  for (const name of input.pathNames) {
    concretePath = concretePath.replace(`{${name}}`, samplePathValue(name));
  }

  return [
    `curl${input.streaming ? " -N" : ""}${input.httpMethod === "GET" ? "" : ` -X ${input.httpMethod}`} "https://api.peal.social${concretePath}"`,
    ...(input.access.kind === "public"
      ? []
      : ['  -H "Authorization: Bearer $PEAL_API_KEY"']),
    ...(input.body === undefined
      ? []
      : [
          '  -H "Content-Type: application/json"',
          `  -d '${indentAfterFirst(JSON.stringify(input.body, null, 2).replaceAll("'", String.raw`'\''`), 2)}'`,
        ]),
  ].join(" \\\n");
};

/** An API key can never call session endpoints, so a sample would only return a 403. */
const buildRequestTabs = (
  input: RequestInput
): readonly ApiEndpointRequestTab[] =>
  input.access.kind === "session"
    ? []
    : [
        ...(input.inSdk
          ? [
              {
                code: typeScriptSample(input),
                id: "ts",
                label: "TypeScript",
                lang: "ts",
              },
              {
                code: pythonSample(input),
                id: "py",
                label: "Python",
                lang: "python",
              },
            ]
          : []),
        { code: curlSample(input), id: "curl", label: "cURL", lang: "bash" },
      ];

const HTTP_METHODS: readonly (readonly [
  key: string,
  label: Exclude<ApiEndpointMethod, "SSE">,
])[] = [
  ["get", "GET"],
  ["post", "POST"],
  ["put", "PUT"],
  ["patch", "PATCH"],
  ["delete", "DELETE"],
];

const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const errorNamesOf = (
  status: number,
  response: JsonObject
): readonly string[] =>
  status >= 400
    ? (textAt(response, "description") ?? "")
        .split("|")
        .map((name) => name.trim())
        .filter((name) => name.length > 0)
    : [];

const paramRows = (
  operation: JsonObject,
  location: "path" | "query",
  tools: SchemaTools
): readonly ParamRow[] =>
  listAt(operation, "parameters")
    .filter(isObject)
    .filter((param) => param["in"] === location)
    .map((param) => {
      const name = textAt(param, "name") ?? "";

      const [row] = tools.flatten({
        properties: { [name]: objectAt(param, "schema") },
        type: "object",
      });

      return {
        description: textAt(param, "description") ?? row?.description ?? "",
        name,
        required: param["required"] === true,
        type: row?.type ?? "string",
      };
    });

const jsonContentOf = (container: JsonObject): JsonObject =>
  objectAt(objectAt(container, "content"), "application/json");

const errorsOf = (responses: JsonObject): ApiReferenceEndpoint["errors"] =>
  Object.entries(responses).flatMap(([code, response]) => {
    const status = Number(code);
    const names = isObject(response) ? errorNamesOf(status, response) : [];

    return names.length === 0 ? [] : [{ names, status }];
  });

const responseSample = (
  responses: JsonObject,
  streaming: boolean,
  tools: SchemaTools
): Pick<ApiReferenceEndpoint, "responseExample" | "responseLang"> => {
  if (streaming) {
    return {
      responseExample:
        'event: snapshot\ndata: {"state":{…},"cursor":1,"position":{"stream":"workspace:ws_northstar","seq":1}}',
      responseLang: "text",
    };
  }

  const json = jsonContentOf(objectAt(responses, "200"));

  return {
    responseExample: JSON.stringify(
      json["example"] ?? tools.exampleOf(objectAt(json, "schema"), "response"),
      null,
      2
    ),
    responseLang: "json",
  };
};

interface RequestBody {
  readonly body: Json | undefined;
  readonly bodyParams: readonly ParamRow[];
}

const requestBodyOf = (
  operation: JsonObject,
  tools: SchemaTools
): RequestBody => {
  const json = jsonContentOf(objectAt(operation, "requestBody"));

  if (Object.keys(json).length === 0) {
    return { body: undefined, bodyParams: [] };
  }

  const schema = objectAt(json, "schema");

  return {
    body: json["example"] ?? tools.exampleOf(schema, "body"),
    bodyParams: tools.flatten(schema),
  };
};

const requireListed = <Value>(
  entries: ReadonlyMap<string, Value>,
  key: string,
  listName: string
): Value => {
  const value = entries.get(key);

  if (value === undefined) {
    throw new Error(`Add ${key} to ${listName} in src/lib/api-reference.ts`);
  }

  return value;
};

const buildEndpoint = (
  path: string,
  httpMethod: Exclude<ApiEndpointMethod, "SSE">,
  operation: JsonObject,
  tools: SchemaTools
): ApiReferenceEndpoint => {
  const operationId = textAt(operation, "operationId") ?? "";

  const access = requireListed(
    accessByOperation,
    operationId,
    "accessByOperation"
  );

  const group = textAt(operation, "x-fern-sdk-group-name") ?? "";
  const info = requireListed(groupInfo, group, "groupInfo");
  const sdkMethod = textAt(operation, "x-fern-sdk-method-name") ?? operationId;
  const inSdk = operation["x-fern-ignore"] !== true;
  const streaming = operation["x-fern-streaming"] !== undefined;
  const responses = objectAt(operation, "responses");
  const pathParams = paramRows(operation, "path", tools);
  const { body, bodyParams } = requestBodyOf(operation, tools);
  const groupSlug = kebab(group);
  const slug = kebab(sdkMethod);

  return {
    access,
    bodyParams,
    description: textAt(operation, "description") ?? "",
    errors: errorsOf(responses),
    group,
    groupLabel: info.label,
    groupSlug,
    href: `/docs/api-reference/${groupSlug}/${slug}`,
    inSdk,
    method: streaming ? "SSE" : httpMethod,
    path,
    pathParams,
    queryParams: paramRows(operation, "query", tools),
    requestTabs: buildRequestTabs({
      access,
      body,
      group,
      httpMethod,
      inSdk,
      path,
      pathNames: pathParams.map((param) => param.name),
      sdkMethod,
      streaming,
    }),
    ...responseSample(responses, streaming, tools),
    sdkMethod,
    slug,
    summary: textAt(operation, "summary") ?? sdkMethod,
  };
};

/** Methods people reach for first, in the order they use them. Others keep the contract's order. */
const leadingMethods: readonly string[] = [
  "create",
  "initiateUpload",
  "completeUpload",
  "fromUrl",
  "upsertByExternalId",
  "createBatch",
  "validate",
  "schedule",
  "update",
  "list",
  "get",
  "watch",
  "retryTarget",
  "submitForReview",
  "cancel",
  "getDelta",
  "proposeChange",
  "proposeChangeSheet",
];

const readingRank = (endpoint: ApiReferenceEndpoint): number => {
  const index = leadingMethods.indexOf(endpoint.sdkMethod);
  const rank = index === -1 ? leadingMethods.length : index;

  // What an API key can't call goes last.
  return endpoint.access.kind === "session" ? rank + 100 : rank;
};

let cachedGroups: readonly ApiReferenceGroup[] | undefined;

/** Every public endpoint, grouped like the SDK, from the committed OpenAPI document. */
export const loadApiReference = (): readonly ApiReferenceGroup[] => {
  if (cachedGroups !== undefined) {
    return cachedGroups;
  }

  const document = decodeJson(
    readFileSync(
      resolveRepoFile("packages/sdk/fern/openapi/openapi.json"),
      "utf-8"
    )
  );

  const root = isObject(document) ? document : {};

  const tools = makeSchemaTools(
    objectAt(objectAt(root, "components"), "schemas")
  );

  const endpoints: ApiReferenceEndpoint[] = [];

  for (const [path, item] of Object.entries(objectAt(root, "paths"))) {
    for (const [key, method] of HTTP_METHODS) {
      const operation = isObject(item) ? item[key] : undefined;

      if (isObject(operation)) {
        endpoints.push(buildEndpoint(path, method, operation, tools));
      }
    }
  }

  cachedGroups = groupOrder.flatMap((group) => {
    const members = endpoints
      .filter((endpoint) => endpoint.group === group)
      .toSorted((left, right) => readingRank(left) - readingRank(right));

    const info = groupInfo.get(group);

    return info === undefined || members.length === 0
      ? []
      : [
          {
            endpoints: members,
            label: info.label,
            slug: kebab(group),
            summary: info.summary,
          },
        ];
  });

  return cachedGroups;
};

export const listApiEndpoints = (): readonly ApiReferenceEndpoint[] =>
  loadApiReference().flatMap((group) => group.endpoints);

const accessSentence = (access: ApiAccess): string => {
  if (access.kind === "public") {
    return "No authentication needed.";
  }

  return access.kind === "scope"
    ? `Requires an API key or OAuth token with the \`${access.scope}\` scope.`
    : `Only works in a signed-in browser session, by ${access.who}. API keys and agents can't call it.`;
};

const paramTable = (title: string, rows: readonly ParamRow[]): string =>
  rows.length === 0
    ? ""
    : [
        `## ${title}`,
        "",
        ...rows.map(
          (row) =>
            `- \`${row.name}\` (${row.type}${row.required === true ? ", required" : ""})${row.description.length > 0 ? `: ${row.description}` : ""}`
        ),
        "",
      ].join("\n");

/** The Markdown version of an endpoint page. */
export const renderEndpointMarkdown = (
  endpoint: ApiReferenceEndpoint
): string =>
  [
    `\`${endpoint.method === "SSE" ? "GET" : endpoint.method} https://api.peal.social${endpoint.path}\``,
    "",
    endpoint.description,
    "",
    accessSentence(endpoint.access),
    "",
    paramTable("Path parameters", endpoint.pathParams),
    paramTable("Query parameters", endpoint.queryParams),
    paramTable("Body", endpoint.bodyParams),
    ...(endpoint.requestTabs.length === 0 ? [] : ["## Request", ""]),
    ...endpoint.requestTabs.flatMap((tab) => [
      `\`\`\`${tab.lang}`,
      tab.code,
      "```",
      "",
    ]),
    "## Response",
    "",
    `\`\`\`${endpoint.responseLang}`,
    endpoint.responseExample,
    "```",
    "",
    ...(endpoint.errors.length === 0
      ? []
      : [
          "## Errors",
          "",
          ...endpoint.errors.map(
            (row) =>
              `- ${String(row.status)}: ${row.names.map((name) => `\`${name}\``).join(", ")}`
          ),
          "",
          "[What each error means](/docs/developers/errors)",
          "",
        ]),
  ]
    .join("\n")
    .replaceAll(/\n{3,}/gu, "\n\n");
