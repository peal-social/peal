import { describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

import { signStandardWebhook } from "@peal/server/adapters/Registry";
import { toWebhookDeliveryBody } from "@peal/server/workers/WebhookEmitter";
import {
  AdAccountId,
  AdChangeProposalId,
  MediaAssetId,
  PostId,
  PostTargetId,
  ProfileId,
  ReviewBatchId,
  SocialAccountId,
  WorkspaceId,
} from "@peal/shared/Ids";
import type { ToldWebhookEvent } from "@peal/shared/WebhookEvents";
import { WebhookDeliveryBody } from "@peal/shared/WebhookEvents";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  constructStandardWebhookEvent,
  PealWebhookVerificationError,
  verifyStandardWebhookSignature,
} from "../fern/custom/typescript/webhooks.ts";
import type { PealWebhookDataValue } from "../fern/custom/typescript/webhooks.ts";

const sdkDir = path.resolve(import.meta.dirname, "..");

const OpenApiParameterSchema = Schema.Struct({
  in: Schema.String,
  name: Schema.String,
});

const OpenApiOperationSchema = Schema.Struct({
  description: Schema.optional(Schema.String),
  operationId: Schema.optional(Schema.String),
  parameters: Schema.optional(Schema.Array(OpenApiParameterSchema)),
  security: Schema.optional(Schema.Json),
  summary: Schema.optional(Schema.String),
  "x-fern-ignore": Schema.optional(Schema.Boolean),
  "x-fern-sdk-group-name": Schema.optional(Schema.String),
  "x-fern-sdk-method-name": Schema.optional(Schema.String),
  "x-fern-streaming": Schema.optional(
    Schema.Struct({
      format: Schema.String,
    })
  ),
});

const OpenApiContractSchema = Schema.fromJsonString(
  Schema.Struct({
    components: Schema.Struct({
      schemas: Schema.Record(Schema.String, Schema.Json),
      securitySchemes: Schema.Record(Schema.String, Schema.Json),
    }),
    info: Schema.Struct({
      license: Schema.optional(
        Schema.Struct({
          identifier: Schema.optional(Schema.String),
          name: Schema.String,
          url: Schema.optional(Schema.String),
        })
      ),
      title: Schema.String,
      version: Schema.String,
    }),
    openapi: Schema.String,
    paths: Schema.Record(
      Schema.String,
      Schema.Struct({
        delete: Schema.optional(OpenApiOperationSchema),
        get: Schema.optional(OpenApiOperationSchema),
        patch: Schema.optional(OpenApiOperationSchema),
        post: Schema.optional(OpenApiOperationSchema),
        put: Schema.optional(OpenApiOperationSchema),
      })
    ),
    security: Schema.Array(Schema.Record(Schema.String, Schema.Json)),
    servers: Schema.Array(
      Schema.Struct({
        url: Schema.String,
        "x-fern-server-name": Schema.optional(Schema.String),
      })
    ),
  })
);

const SdkConfigEndpointRefSchema = Schema.Struct({
  method: Schema.Literals(["GET", "POST", "PUT", "PATCH", "DELETE"]),
  path: Schema.String,
  stream: Schema.optional(Schema.Boolean),
});

const SdkConfigSchema = Schema.Struct({
  api: Schema.Struct({
    auth: Schema.Struct({
      schemes: Schema.Array(
        Schema.Struct({
          environmentVariable: Schema.String,
          id: Schema.String,
          type: Schema.String,
        })
      ),
    }),
    baseUrl: Schema.String,
    defaultEnvironment: Schema.String,
  }),
  apiVersion: Schema.String,
  docs: Schema.Struct({
    readme: Schema.Struct({
      defaultEndpoint: SdkConfigEndpointRefSchema,
      features: Schema.Record(
        Schema.String,
        Schema.Array(SdkConfigEndpointRefSchema)
      ),
    }),
  }),
  schemaVersion: Schema.Literal("sdk-config/v1"),
  sdkName: Schema.String,
  sdkVersion: Schema.String,
  source: Schema.Struct({
    apiImportSettings: Schema.Struct({
      ignoreTags: Schema.optional(Schema.Boolean),
    }),
    specs: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        path: Schema.String,
        type: Schema.Literal("openapi"),
      })
    ),
  }),
  targets: Schema.Array(
    Schema.Struct({
      language: Schema.Literals(["typescript", "python"]),
      package: Schema.Struct({
        packageName: Schema.String,
      }),
    })
  ),
});

const collectAllSchemaRefs = (rawJson: string): readonly string[] => {
  const refs: string[] = [];

  for (const match of rawJson.matchAll(/"\$ref"\s*:\s*"(?<ref>[^"]+)"/gu)) {
    const ref = match.groups?.["ref"];

    if (ref !== undefined) {
      refs.push(ref);
    }
  }

  return refs;
};

const loadOpenApiDoc = () => {
  const raw = readFileSync(
    path.join(sdkDir, "fern/openapi/openapi.json"),
    "utf-8"
  );

  return { doc: Schema.decodeSync(OpenApiContractSchema)(raw), raw };
};

describe("Fern SDK & OpenAPI 3.1.0 contract quality", () => {
  it("validates OpenAPI 3.1.0 compliance, $ref integrity, and path parameters", () => {
    const { doc, raw } = loadOpenApiDoc();

    expect(raw).not.toContain('"Infinity"');
    expect(raw).not.toContain('"-Infinity"');
    expect(raw).not.toContain('"NaN"');

    // OpenAPI 3.1.0 §4.7.4: License Object `identifier` and `url` are mutually exclusive
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.info.license?.identifier).toBe("Apache-2.0");
    expect(doc.info.license?.url).toBeUndefined();

    const routePaths = Object.keys(doc.paths);

    expect(routePaths.length).toBeGreaterThanOrEqual(50);
    expect(routePaths.length).toBeLessThan(200);
    expect(doc.components.securitySchemes).toHaveProperty("bearerAuth");
    expect(doc.components.schemas).toHaveProperty("CommandReceipt");
    expect(doc.components.schemas).toHaveProperty("StreamCommit");
    expect(doc.components.schemas).toHaveProperty("ConsistencyMode");
    expect(doc.components.schemas).toHaveProperty("SocialPlatform");
    expect(doc.components.schemas).toHaveProperty("AdNetwork");
    expect(doc.components.schemas).toHaveProperty("CreatePostRequest");
    expect(doc.components.schemas).toHaveProperty("CreatePostInput");
    expect(doc.components.schemas).toHaveProperty("CreatePostResponse");
    expect(doc.servers.length).toBe(2);

    // Every $ref must resolve to an existing component schema
    const unresolvedRefs: string[] = [];

    for (const ref of collectAllSchemaRefs(raw)) {
      const schemaMatch = /^#\/components\/schemas\/(?<name>.+)$/u.exec(ref);
      const schemaName = schemaMatch?.groups?.["name"];

      if (schemaName === undefined || !(schemaName in doc.components.schemas)) {
        unresolvedRefs.push(ref);
      }
    }

    expect(unresolvedRefs).toStrictEqual([]);

    // Every security requirement must reference a declared securityScheme
    for (const req of doc.security) {
      for (const schemeId of Object.keys(req)) {
        expect(doc.components.securitySchemes).toHaveProperty(schemeId);
      }
    }

    let sseCount = 0;
    const methodKeys = ["get", "post", "put", "patch", "delete"] as const;

    for (const [routePath, pathItem] of Object.entries(doc.paths)) {
      let pathOpCount = 0;

      for (const methodKey of methodKeys) {
        const op = pathItem[methodKey];

        if (op === undefined) {
          continue;
        }

        pathOpCount += 1;
        const label = `${methodKey.toUpperCase()} ${routePath}`;

        expect(op["x-fern-sdk-group-name"], label).toBeTruthy();
        expect(op["x-fern-sdk-method-name"], label).toBeTruthy();
        expect(op.summary, label).toBeTruthy();
        expect(op.description, label).toBeTruthy();

        if (op["x-fern-ignore"] !== true) {
          expect(
            op.security,
            `Empty security override on ${label}`
          ).toBeUndefined();
        }

        // Every `{param}` in routePath must have a declared `in: "path"` parameter
        const declaredPathParams = new Set(
          (op.parameters ?? [])
            .filter((param) => param.in === "path")
            .map((param) => param.name)
        );

        for (const match of routePath.matchAll(/\{(?<param>[^}]+)\}/gu)) {
          const paramName = match.groups?.["param"] ?? "";

          expect(
            declaredPathParams.has(paramName),
            `Missing path parameter "${paramName}" on ${label}`
          ).toBe(true);
        }

        if (routePath.endsWith("/watch")) {
          expect(op["x-fern-streaming"], label).toEqual({ format: "sse" });
          sseCount += 1;
        }
      }

      expect(pathOpCount, `Missing operation on ${routePath}`).toBeGreaterThan(
        0
      );
    }

    expect(sseCount).toBe(3);
  });

  it("gives every generated SDK method a unique name within its resource", () => {
    const { doc } = loadOpenApiDoc();

    const sdkMethods = Object.values(doc.paths)
      .flatMap((item) => [
        item.get,
        item.post,
        item.put,
        item.patch,
        item.delete,
      ])
      .filter((op) => op !== undefined && op["x-fern-ignore"] !== true)
      .map(
        (op) =>
          `${op?.["x-fern-sdk-group-name"] ?? ""}.${op?.["x-fern-sdk-method-name"] ?? ""}`
      );

    const duplicates = sdkMethods.filter(
      (name, index) => sdkMethods.indexOf(name) !== index
    );

    expect(duplicates).toStrictEqual([]);
  });

  it("validates packages/sdk/fern/sdk-config.yml alignment against the exported OpenAPI 3.1.0 spec", () => {
    const { doc } = loadOpenApiDoc();

    const sdkConfigRaw = readFileSync(
      path.join(sdkDir, "fern/sdk-config.yml"),
      "utf-8"
    );

    const sdkConfig = Schema.decodeUnknownSync(SdkConfigSchema)(
      Bun.YAML.parse(sdkConfigRaw)
    );

    expect(sdkConfig.sdkName).toBe("Peal");
    expect(sdkConfig.sdkVersion).toMatch(
      /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u
    );
    expect(sdkConfig.api.auth.schemes[0]?.environmentVariable).toBe(
      "PEAL_API_KEY"
    );

    // Ignoring tags makes Fern put every endpoint on the root client, where the
    // `get`, `list` and `watch` methods collide and neither SDK compiles.
    expect(sdkConfig.source.apiImportSettings.ignoreTags ?? false).toBe(false);

    const productionServer = doc.servers.find(
      (server) =>
        server["x-fern-server-name"] === sdkConfig.api.defaultEnvironment
    );

    expect(productionServer?.url).toBe(sdkConfig.api.baseUrl);

    for (const spec of sdkConfig.source.specs) {
      const resolvedSpec = path.resolve(sdkDir, "fern", spec.path);

      expect(existsSync(resolvedSpec), spec.path).toBe(true);
    }

    const assertEndpointInSpec = (endpoint: {
      readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
      readonly path: string;
      readonly stream?: boolean | undefined;
    }) => {
      const pathItem = doc.paths[endpoint.path];

      expect(
        pathItem,
        `Missing path ${endpoint.path} in OpenAPI`
      ).toBeDefined();

      const methodMap = {
        DELETE: pathItem?.delete,
        GET: pathItem?.get,
        PATCH: pathItem?.patch,
        POST: pathItem?.post,
        PUT: pathItem?.put,
      } as const;

      const op = methodMap[endpoint.method];

      expect(
        op,
        `Missing ${endpoint.method} ${endpoint.path} in OpenAPI`
      ).toBeDefined();

      if (endpoint.stream === true) {
        expect(op?.["x-fern-streaming"]).toEqual({ format: "sse" });
      }
    };

    assertEndpointInSpec(sdkConfig.docs.readme.defaultEndpoint);

    for (const featureEndpoints of Object.values(
      sdkConfig.docs.readme.features
    )) {
      for (const endpoint of featureEndpoints) {
        assertEndpointInSpec(endpoint);
      }
    }

    const targetPackages = sdkConfig.targets.map((target) => ({
      language: target.language,
      packageName: target.package.packageName,
    }));

    expect(targetPackages).toEqual([
      { language: "typescript", packageName: "@peal-social/sdk" },
      { language: "python", packageName: "peal-social" },
    ]);
  });

  it("verifies @peal/server Standard Webhooks HMAC-SHA256 signatures and rejects malformed inputs in TypeScript and Python", async () => {
    const secret = `whsec_${btoa("peal_contract_test_secret")}`;
    const eventId = "evt_01JFKPEAL001";
    const timestampSeconds = 1_797_350_400;

    const rawBody = JSON.stringify({
      data: { postId: "post_q4_launch", workspaceId: "ws_northstar" },
      event_id: eventId,
      timestamp: timestampSeconds,
      type: "post.published",
    });

    const signature = await Effect.runPromise(
      signStandardWebhook({
        body: rawBody,
        eventId,
        secret,
        timestampSeconds,
      })
    );

    const headers = {
      "Webhook-Id": eventId,
      "Webhook-Signature": `v1,invalid_rotated_sig ${signature}`,
      "Webhook-Timestamp": String(timestampSeconds),
    };

    const verified = await constructStandardWebhookEvent(
      rawBody,
      headers,
      secret,
      { nowSeconds: timestampSeconds + 15 }
    );

    expect(verified.event_id).toBe(eventId);
    expect(verified.type).toBe("post.published");

    const tampered = await verifyStandardWebhookSignature(
      `${rawBody} `,
      headers,
      secret,
      { nowSeconds: timestampSeconds + 15 }
    );

    expect(tampered).toBe(false);

    const expectTsRejection = async (
      body: string,
      candidateHeaders: Readonly<Record<string, string>>,
      nowSeconds = timestampSeconds + 15,
      candidateSecret = secret,
      toleranceSeconds?: number
    ) => {
      let caught: Error | undefined;

      try {
        await constructStandardWebhookEvent(
          body,
          candidateHeaders,
          candidateSecret,
          toleranceSeconds === undefined
            ? { nowSeconds }
            : { nowSeconds, toleranceSeconds }
        );
      } catch (error) {
        if (error instanceof Error) {
          caught = error;
        }
      }

      expect(caught).toBeInstanceOf(PealWebhookVerificationError);
    };

    // Expired timestamp
    await expectTsRejection(rawBody, headers, timestampSeconds + 601);

    // Empty whsec_ secret & invalid toleranceSeconds (NaN / negative) must throw PealWebhookVerificationError
    await expectTsRejection(rawBody, headers, timestampSeconds + 15, "whsec_");
    await expectTsRejection(
      rawBody,
      headers,
      timestampSeconds + 15,
      "whsec_   "
    );
    await expectTsRejection(
      rawBody,
      headers,
      timestampSeconds + 601,
      secret,
      Number.NaN
    );
    await expectTsRejection(
      rawBody,
      headers,
      timestampSeconds + 15,
      secret,
      -1
    );

    // Leading/trailing whitespace around webhook-id matches across TS and Python
    const paddedHeaders = {
      "webhook-id": `  ${eventId}  `,
      "webhook-signature": signature,
      "webhook-timestamp": ` ${String(timestampSeconds)} `,
    };

    const verifiedPadded = await constructStandardWebhookEvent(
      rawBody,
      paddedHeaders,
      secret,
      { nowSeconds: timestampSeconds + 15 }
    );

    expect(verifiedPadded.event_id).toBe(eventId);

    // Empty / whitespace headers must be rejected
    await expectTsRejection(rawBody, {
      "webhook-id": "",
      "webhook-signature": signature,
      "webhook-timestamp": String(timestampSeconds),
    });
    await expectTsRejection(rawBody, {
      "webhook-id": eventId,
      "webhook-signature": "   ",
      "webhook-timestamp": String(timestampSeconds),
    });

    // Float or hex timestamps must be rejected
    await expectTsRejection(rawBody, {
      "webhook-id": eventId,
      "webhook-signature": signature,
      "webhook-timestamp": `${String(timestampSeconds)}.5`,
    });
    await expectTsRejection(rawBody, {
      "webhook-id": eventId,
      "webhook-signature": signature,
      "webhook-timestamp": "0x6b200000",
    });

    // Signed payload with array `data` or empty `event_id` must be rejected
    const arrayDataBody = JSON.stringify({
      data: ["not", "an", "object"],
      event_id: eventId,
      timestamp: timestampSeconds,
      type: "post.published",
    });

    const arrayDataSig = await Effect.runPromise(
      signStandardWebhook({
        body: arrayDataBody,
        eventId,
        secret,
        timestampSeconds,
      })
    );

    await expectTsRejection(arrayDataBody, {
      "webhook-id": eventId,
      "webhook-signature": arrayDataSig,
      "webhook-timestamp": String(timestampSeconds),
    });

    // Cross-verify Python webhook helper (happy path + edge rejections) against `@peal/server`
    const pythonDir = path.join(sdkDir, "fern/custom/python");

    const pythonStdout = execFileSync(
      "python3",
      [
        "-B",
        "-c",
        [
          "import json, sys",
          "sys.path.insert(0, sys.argv[1])",
          "from webhooks_custom import PealWebhookVerificationError, construct_standard_webhook_event, verify_standard_webhook_signature",
          "raw_body, event_id, ts, sig, secret, arr_body, arr_sig = sys.argv[2:9]",
          "headers = {'webhook-id': f'  {event_id}  ', 'webhook-timestamp': f' {ts} ', 'webhook-signature': f'v1,old {sig}'}",
          "evt = construct_standard_webhook_event(raw_body, headers, secret, now_seconds=int(ts) + 15)",
          "bad = verify_standard_webhook_signature(raw_body + ' ', headers, secret, now_seconds=int(ts) + 15)",
          "rejections = []",
          "for label, b, h, sec, tol in [",
          "  ('empty_id', raw_body, {'webhook-id': '  ', 'webhook-timestamp': ts, 'webhook-signature': sig}, secret, 300),",
          "  ('float_ts', raw_body, {'webhook-id': event_id, 'webhook-timestamp': f'{ts}.5', 'webhook-signature': sig}, secret, 300),",
          "  ('array_data', arr_body, {'webhook-id': event_id, 'webhook-timestamp': ts, 'webhook-signature': arr_sig}, secret, 300),",
          "  ('empty_whsec', raw_body, headers, 'whsec_', 300),",
          "  ('nan_tol', raw_body, headers, secret, float('nan')),",
          "  ('neg_tol', raw_body, headers, secret, -1),",
          "]:",
          "  try:",
          "    construct_standard_webhook_event(b, h, sec, now_seconds=int(ts) + 15, tolerance_seconds=tol)",
          "  except PealWebhookVerificationError:",
          "    rejections.append(label)",
          "print(json.dumps({'event_id': evt['event_id'], 'type': evt['type'], 'bad': bad, 'rejections': rejections}))",
        ].join("\n"),
        pythonDir,
        rawBody,
        eventId,
        String(timestampSeconds),
        signature,
        secret,
        arrayDataBody,
        arrayDataSig,
      ],
      { encoding: "utf-8" }
    ).trim();

    expect(JSON.parse(pythonStdout)).toEqual({
      bad: false,
      event_id: eventId,
      rejections: [
        "empty_id",
        "float_ts",
        "array_data",
        "empty_whsec",
        "nan_tol",
        "neg_tol",
      ],
      type: "post.published",
    });
  });

  it("verifies all 18 new PR D webhook event envelopes plus sendTestWebhook in both TypeScript and Python constructEvent", async () => {
    const secret = `whsec_${btoa("peal_all_18_contract_secret")}`;
    const timestampSeconds = 1_797_350_400;
    const instant = DateTime.makeUnsafe(timestampSeconds * 1000);
    const workspaceId = WorkspaceId.make("ws_contract_18");
    const postId = PostId.make("post_contract_18");
    const socialAccountId = SocialAccountId.make("sa_contract_18");
    const profileId = ProfileId.make("prof_contract_18");
    const reviewBatchId = ReviewBatchId.make("rev_contract_18");
    const mediaId = MediaAssetId.make("med_contract_18");
    const adAccountId = AdAccountId.make("ad_contract_18");
    const proposalId = AdChangeProposalId.make("prop_contract_18");
    const targetId = PostTargetId.make("tgt_contract_18");

    const sampleTargets = [
      {
        failureReason: null,
        liveVerification: "verifiedPublic" as const,
        permalink: "https://linkedin.com/posts/18",
        platform: "linkedin" as const,
        socialAccountId,
        status: "published" as const,
        targetId,
      },
    ];

    const newEvents: readonly ToldWebhookEvent[] = [
      {
        data: {
          finishedAt: instant,
          outcome: "published",
          postId,
          round: 1,
          targets: sampleTargets,
        },
        type: "post.finished",
      },
      {
        data: {
          failedCount: 1,
          finishedAt: instant,
          postId,
          publishedCount: 1,
          round: 1,
          targets: sampleTargets,
        },
        type: "post.partial",
      },
      {
        data: { expiresAt: instant, postIds: [postId], reviewBatchId },
        type: "review.batch_created",
      },
      {
        data: {
          decidedAt: instant,
          decision: "approved",
          postId,
          reviewBatchId,
        },
        type: "review.decision_recorded",
      },
      {
        data: { platform: "linkedin", reconnected: false, socialAccountId },
        type: "social_account.connected",
      },
      {
        data: {
          organizationId: workspaceId,
          platform: "linkedin",
          profileId,
          reconnected: false,
          socialAccountId,
        },
        type: "connection.connected",
      },
      {
        data: { platform: "linkedin", socialAccountId },
        type: "social_account.disconnected",
      },
      {
        data: {
          organizationId: workspaceId,
          platform: "linkedin",
          profileId,
          socialAccountId,
        },
        type: "connection.revoked",
      },
      {
        data: { expiresAt: instant, platform: "linkedin", socialAccountId },
        type: "social_account.reconnect_required",
      },
      {
        data: {
          expiresAt: null,
          organizationId: workspaceId,
          platform: "linkedin",
          profileId,
          socialAccountId,
        },
        type: "connection.reauth_required",
      },
      {
        data: { contentType: "image/png", mediaId },
        type: "media.ready",
      },
      {
        data: {
          adAccountId,
          kind: "updateBudget",
          network: "meta",
          proposalId,
        },
        type: "ad_change.proposed",
      },
      {
        data: { adAccountId, network: "meta", proposalId, updatedAt: instant },
        type: "ad_change.approved",
      },
      {
        data: { adAccountId, network: "meta", proposalId, updatedAt: instant },
        type: "ad_change.verified",
      },
      {
        data: {
          adAccountId,
          network: "meta",
          proposalId,
          reason: "Meta API rejected budget",
          updatedAt: instant,
        },
        type: "ad_change.failed",
      },
      {
        data: { adAccountId, network: "meta", proposalId, updatedAt: instant },
        type: "ad_change.rejected",
      },
      {
        data: { adAccountId, network: "meta", proposalId, updatedAt: instant },
        type: "ad_change.rolled_back",
      },
      {
        data: {
          adAccountId,
          network: "meta",
          proposalId,
          status: "executing",
          updatedAt: instant,
        },
        type: "ad_change.updated",
      },
    ];

    const WebhookDeliveryBodyJson = Schema.fromJsonString(WebhookDeliveryBody);

    const verifiedNewEvents = await Promise.all(
      newEvents.map(async (evt, idx) => {
        const eventId = `evt_contract_${String(idx)}`;

        const deliveryBody = toWebhookDeliveryBody(evt, {
          event_id: eventId,
          timestamp: timestampSeconds,
          workspaceId,
        });

        const rawBody = Schema.encodeSync(WebhookDeliveryBodyJson)(
          deliveryBody
        );

        const signature = await Effect.runPromise(
          signStandardWebhook({
            body: rawBody,
            eventId,
            secret,
            timestampSeconds,
          })
        );

        const verified = await constructStandardWebhookEvent(
          rawBody,
          {
            "webhook-id": eventId,
            "webhook-signature": signature,
            "webhook-timestamp": String(timestampSeconds),
          },
          secret,
          { nowSeconds: timestampSeconds + 5 }
        );

        expect(verified.type).toBe(evt.type);
        expect(verified.event_id).toBe(eventId);

        // Confirm widened PealWebhookDataValue accepts nested arrays & objects in TypeScript
        const dataValues: readonly PealWebhookDataValue[] = Object.values(
          verified.data
        );

        expect(dataValues.length).toBeGreaterThan(0);

        return {
          body: rawBody,
          eventId,
          signature,
          type: evt.type,
        };
      })
    );

    const signedPayloads = [...verifiedNewEvents];

    // Also verify sendTestWebhook payload format (dual keys: event_id + timestamp + eventId + occurredAt)
    const testDeliveryId = "whd_test_contract_1";

    const testWebhookBody = JSON.stringify({
      data: { endpointId: "wh_ep_1", synthetic: true, workspaceId },
      event_id: testDeliveryId,
      eventId: testDeliveryId,
      occurredAt: DateTime.formatIso(instant),
      timestamp: timestampSeconds,
      type: "post.published",
    });

    const testWebhookSig = await Effect.runPromise(
      signStandardWebhook({
        body: testWebhookBody,
        eventId: testDeliveryId,
        secret,
        timestampSeconds,
      })
    );

    const verifiedTest = await constructStandardWebhookEvent(
      testWebhookBody,
      {
        "webhook-id": testDeliveryId,
        "webhook-signature": testWebhookSig,
        "webhook-timestamp": String(timestampSeconds),
      },
      secret,
      { nowSeconds: timestampSeconds + 5 }
    );

    expect(verifiedTest.event_id).toBe(testDeliveryId);
    expect(verifiedTest.type).toBe("post.published");

    signedPayloads.push({
      body: testWebhookBody,
      eventId: testDeliveryId,
      signature: testWebhookSig,
      type: "post.published",
    });

    // Cross-verify every single one of the 19 payloads in Python
    const pythonDir = path.join(sdkDir, "fern/custom/python");

    const pythonOut = execFileSync(
      "python3",
      [
        "-B",
        "-c",
        [
          "import json, sys",
          "sys.path.insert(0, sys.argv[1])",
          "from webhooks_custom import construct_standard_webhook_event",
          "items = json.loads(sys.argv[2])",
          "ts = sys.argv[3]",
          "secret = sys.argv[4]",
          "verified_types = []",
          "for item in items:",
          "  evt = construct_standard_webhook_event(",
          "    item['body'],",
          "    {'webhook-id': item['eventId'], 'webhook-timestamp': ts, 'webhook-signature': item['signature']},",
          "    secret,",
          "    now_seconds=int(ts) + 5,",
          "  )",
          "  assert evt['event_id'] == item['eventId']",
          "  verified_types.append(evt['type'])",
          "print(json.dumps(verified_types))",
        ].join("\n"),
        pythonDir,
        JSON.stringify(signedPayloads),
        String(timestampSeconds),
        secret,
      ],
      { encoding: "utf-8" }
    ).trim();

    expect(JSON.parse(pythonOut)).toEqual(signedPayloads.map((p) => p.type));
  });

  it("verifies analytics.synced (organicPost & adCampaign) webhook envelopes in both TypeScript and Python constructEvent", async () => {
    const secret = `whsec_${btoa("peal_analytics_synced_contract_secret")}`;
    const timestampSeconds = 1_797_350_400;
    const instant = DateTime.makeUnsafe(timestampSeconds * 1000);
    const workspaceId = WorkspaceId.make("ws_analytics_contract");
    const WebhookDeliveryBodyJson = Schema.fromJsonString(WebhookDeliveryBody);

    const analyticsEvents: readonly {
      readonly event: ToldWebhookEvent;
      readonly eventId: string;
    }[] = [
      {
        event: {
          data: {
            deltaCursor: "42",
            kind: "organicPost",
            scope: "organic",
            syncedAt: instant,
          },
          type: "analytics.synced",
        },
        eventId: `evt_ep_1_${workspaceId}_organicPost_analytics.synced_cursor_42`,
      },
      {
        event: {
          data: {
            deltaCursor: "57",
            kind: "adCampaign",
            scope: "paid",
            syncedAt: instant,
            window: {
              since: "2026-12-11",
              until: "2026-12-18",
            },
          },
          type: "analytics.synced",
        },
        eventId: `evt_ep_1_${workspaceId}_adCampaign_analytics.synced_cursor_57`,
      },
    ];

    const signedPayloads = await Promise.all(
      analyticsEvents.map(async ({ event, eventId }) => {
        const deliveryBody = toWebhookDeliveryBody(event, {
          event_id: eventId,
          timestamp: timestampSeconds,
          workspaceId,
        });

        const rawBody = Schema.encodeSync(WebhookDeliveryBodyJson)(
          deliveryBody
        );

        const signature = await Effect.runPromise(
          signStandardWebhook({
            body: rawBody,
            eventId,
            secret,
            timestampSeconds,
          })
        );

        const verified = await constructStandardWebhookEvent(
          rawBody,
          {
            "webhook-id": eventId,
            "webhook-signature": signature,
            "webhook-timestamp": String(timestampSeconds),
          },
          secret,
          { nowSeconds: timestampSeconds + 5 }
        );

        expect(verified.type).toBe("analytics.synced");
        expect(verified.event_id).toBe(eventId);
        expect(verified.data["workspaceId"]).toBe(workspaceId);
        expect(verified.data["backfillJobId"]).toBeUndefined();

        const dataValues: readonly PealWebhookDataValue[] = Object.values(
          verified.data
        );

        expect(dataValues.length).toBeGreaterThan(0);

        return {
          body: rawBody,
          eventId,
          kind: event.type === "analytics.synced" ? event.data.kind : "",
          signature,
        };
      })
    );

    const pythonDir = path.join(sdkDir, "fern/custom/python");

    const pythonOut = execFileSync(
      "python3",
      [
        "-B",
        "-c",
        [
          "import json, sys",
          "sys.path.insert(0, sys.argv[1])",
          "from webhooks_custom import construct_standard_webhook_event",
          "items = json.loads(sys.argv[2])",
          "ts = sys.argv[3]",
          "secret = sys.argv[4]",
          "out = []",
          "for item in items:",
          "  evt = construct_standard_webhook_event(",
          "    item['body'],",
          "    {'webhook-id': item['eventId'], 'webhook-timestamp': ts, 'webhook-signature': item['signature']},",
          "    secret,",
          "    now_seconds=int(ts) + 5,",
          "  )",
          "  assert evt['event_id'] == item['eventId']",
          "  assert evt['type'] == 'analytics.synced'",
          "  assert 'backfillJobId' not in evt['data']",
          "  out.append({",
          "    'kind': evt['data']['kind'],",
          "    'scope': evt['data']['scope'],",
          "    'deltaCursor': evt['data']['deltaCursor'],",
          "    'window': evt['data'].get('window'),",
          "  })",
          "print(json.dumps(out))",
        ].join("\n"),
        pythonDir,
        JSON.stringify(signedPayloads),
        String(timestampSeconds),
        secret,
      ],
      { encoding: "utf-8" }
    ).trim();

    expect(JSON.parse(pythonOut)).toEqual([
      {
        deltaCursor: "42",
        kind: "organicPost",
        scope: "organic",
        window: null,
      },
      {
        deltaCursor: "57",
        kind: "adCampaign",
        scope: "paid",
        window: {
          since: "2026-12-11",
          until: "2026-12-18",
        },
      },
    ]);
  });

  it("ensures custom TypeScript and Python SDK client wrappers forward options without conflicting base_url/environment or explicit undefined", () => {
    const tsTemplate = readFileSync(
      path.join(sdkDir, "fern/custom/typescript/PealClient.ts.template"),
      "utf-8"
    );

    expect(tsTemplate).not.toContain("baseUrl: options.baseUrl ??");
    expect(tsTemplate).not.toContain("token: options.token ??");

    // Execute TypeScript PealClient.ts.template live against lightweight Fern Client stubs
    const tsProbeDir = mkdtempSync(
      path.join(os.tmpdir(), "peal-ts-sdk-wrapper-")
    );

    try {
      mkdirSync(path.join(tsProbeDir, "src/wrapper"), { recursive: true });
      mkdirSync(path.join(tsProbeDir, "src/api/resources/webhooks/client"), {
        recursive: true,
      });
      writeFileSync(
        path.join(tsProbeDir, "src/Client.ts"),
        [
          "export declare namespace PealClient {",
          "  interface Options {",
          "    baseUrl?: string;",
          "    environment?: string;",
          "    token?: string;",
          "    maxRetries?: number;",
          "  }",
          "}",
          "export class PealClient {",
          "  protected readonly _options: PealClient.Options;",
          "  public readonly receivedOptions: PealClient.Options;",
          "  constructor(options: PealClient.Options = {}) {",
          "    this._options = options;",
          "    this.receivedOptions = options;",
          "  }",
          "  public get webhooks(): unknown { return undefined; }",
          "}",
        ].join("\n"),
        "utf-8"
      );
      writeFileSync(
        path.join(tsProbeDir, "src/api/resources/webhooks/client/Client.ts"),
        [
          "export class WebhooksClient {",
          "  public readonly options: unknown;",
          "  constructor(options: unknown) { this.options = options; }",
          "}",
        ].join("\n"),
        "utf-8"
      );
      copyFileSync(
        path.join(sdkDir, "fern/custom/typescript/webhooks.ts"),
        path.join(tsProbeDir, "src/wrapper/webhooks.ts")
      );
      copyFileSync(
        path.join(sdkDir, "fern/custom/typescript/PealClient.ts.template"),
        path.join(tsProbeDir, "src/wrapper/PealClient.ts")
      );

      const tsStdout = execFileSync(
        "bun",
        [
          "-e",
          [
            `import { PealClient } from ${JSON.stringify(path.join(tsProbeDir, "src/wrapper/PealClient.ts"))};`,
            "delete process.env.PEAL_API_KEY;",
            "delete process.env.PEAL_BASE_URL;",
            "const c0 = new PealClient({ baseUrl: undefined, token: undefined });",
            "process.env.PEAL_API_KEY = 'peal_sk_env';",
            "process.env.PEAL_BASE_URL = 'https://selfhost.example';",
            "const c1 = new PealClient({ maxRetries: 3 });",
            "const c2 = new PealClient({ environment: 'http://127.0.0.1:4000' });",
            "let conflict = false;",
            "try { new PealClient({ baseUrl: 'https://a.example', environment: 'https://b.example' }); } catch { conflict = true; }",
            "let emptyBase = false;",
            "try { new PealClient({ baseUrl: '   ' }); } catch { emptyBase = true; }",
            "console.log(JSON.stringify({",
            "  c0Keys: Object.keys(c0.receivedOptions).sort(),",
            "  c1Opts: c1.receivedOptions,",
            "  c2Opts: c2.receivedOptions,",
            "  hasWebhooksVerify: typeof c1.webhooks.verifySignature === 'function',",
            "  conflict,",
            "  emptyBase,",
            "}));",
          ].join("\n"),
        ],
        { encoding: "utf-8" }
      ).trim();

      expect(JSON.parse(tsStdout)).toEqual({
        c0Keys: [],
        c1Opts: {
          baseUrl: "https://selfhost.example",
          maxRetries: 3,
          token: "peal_sk_env",
        },
        c2Opts: {
          environment: "http://127.0.0.1:4000",
          token: "peal_sk_env",
        },
        conflict: true,
        emptyBase: true,
        hasWebhooksVerify: true,
      });
    } finally {
      rmSync(tsProbeDir, { force: true, recursive: true });
    }

    // Execute Python custom client wrapper against lightweight stub package modules
    const pythonDir = path.join(sdkDir, "fern/custom/python");

    const clientCheck = execFileSync(
      "python3",
      [
        "-B",
        "-c",
        [
          "import enum, importlib.util, json, os, sys, types",
          "pkg = types.ModuleType('peal_social')",
          "pkg.__path__ = [sys.argv[1]]",
          "sys.modules['peal_social'] = pkg",
          "httpx_mod = types.ModuleType('httpx')",
          "httpx_mod.Client = object",
          "httpx_mod.AsyncClient = object",
          "sys.modules['httpx'] = httpx_mod",
          "env_mod = types.ModuleType('peal_social.environment')",
          "class PealEnvironment(enum.Enum):",
          "  PRODUCTION = 'https://api.peal.social'",
          "  LOCAL = 'http://127.0.0.1:4000'",
          "env_mod.PealEnvironment = PealEnvironment",
          "sys.modules['peal_social.environment'] = env_mod",
          "base_mod = types.ModuleType('peal_social.base_client')",
          "class _Base:",
          "  def __init__(self, **kw):",
          "    if kw.get('base_url') is not None and kw.get('environment') is not None:",
          "      raise ValueError('conflict')",
          "    self.init_kw = kw",
          "    self._client_wrapper = object()",
          "base_mod.BasePeal = _Base",
          "base_mod.AsyncBasePeal = _Base",
          "sys.modules['peal_social.base_client'] = base_mod",
          "wh_pkg = types.ModuleType('peal_social.webhooks')",
          "wh_cli = types.ModuleType('peal_social.webhooks.client')",
          "class _Wh:",
          "  def __init__(self, client_wrapper=None): self.cw = client_wrapper",
          "wh_cli.WebhooksClient = _Wh",
          "wh_cli.AsyncWebhooksClient = _Wh",
          "sys.modules['peal_social.webhooks'] = wh_pkg",
          "sys.modules['peal_social.webhooks.client'] = wh_cli",
          "from peal_social.client import Peal, AsyncPeal",
          "os.environ['PEAL_API_KEY'] = 'peal_sk_env'",
          "os.environ.pop('PEAL_BASE_URL', None)",
          "os.environ['PEAL_API_URL'] = 'https://api-url-fallback.example'",
          "c_fallback = Peal()",
          "os.environ['PEAL_BASE_URL'] = 'https://selfhost.example'",
          "c1 = Peal(posthog_session_id='sess_123', custom_opt='ok')",
          "c2 = AsyncPeal(environment=PealEnvironment.LOCAL)",
          "conflict_raised = False",
          "try:",
          "  Peal(base_url='https://a.example', environment=PealEnvironment.PRODUCTION)",
          "except ValueError:",
          "  conflict_raised = True",
          "empty_base_raised = False",
          "try:",
          "  Peal(base_url='   ')",
          "except ValueError:",
          "  empty_base_raised = True",
          "from peal_social.client import HumanApprovalRequiredError, PartialPublishError, RateLimitError, generate_idempotency_key, iterate_cursor_pages",
          "pages = [",
          "  {'data': ['a', 'b'], 'pagination': {'nextCursor': 'cur_2'}},",
          "  {'data': ['c'], 'pagination': {'nextCursor': None}},",
          "]",
          "iterated = list(iterate_cursor_pages(lambda c: pages[0] if c is None else pages[1]))",
          "print(json.dumps({",
          "  'c_fallback_base_url': c_fallback.init_kw.get('base_url'),",
          "  'c1_base_url': c1.init_kw.get('base_url'),",
          "  'c1_has_env': 'environment' in c1.init_kw,",
          "  'c1_has_timeout': 'timeout' in c1.init_kw,",
          "  'c1_token': c1.init_kw.get('token'),",
          "  'c1_ph': c1.init_kw.get('posthog_session_id'),",
          "  'c1_extra': c1.init_kw.get('custom_opt'),",
          "  'c2_env': c2.init_kw.get('environment').value,",
          "  'c2_has_base_url': 'base_url' in c2.init_kw,",
          "  'conflict_raised': conflict_raised,",
          "  'empty_base_raised': empty_base_raised,",
          "  'iterated': iterated,",
          "  'idem_len': len(generate_idempotency_key()),",
          "  'human_code': HumanApprovalRequiredError('nope').code,",
          "  'partial_targets': PartialPublishError('partial', ['t1']).failed_target_ids,",
          "  'rate_retry': RateLimitError('slow', retry_after_seconds=30).retry_after_seconds,",
          "}))",
        ].join("\n"),
        pythonDir,
      ],
      { encoding: "utf-8" }
    ).trim();

    expect(JSON.parse(clientCheck)).toEqual({
      c1_base_url: "https://selfhost.example",
      c1_extra: "ok",
      c1_has_env: false,
      c1_has_timeout: false,
      c1_ph: "sess_123",
      c1_token: "peal_sk_env",
      c2_env: "http://127.0.0.1:4000",
      c2_has_base_url: false,
      c_fallback_base_url: "https://api-url-fallback.example",
      conflict_raised: true,
      empty_base_raised: true,
      human_code: "HUMAN_SESSION_REQUIRED",
      idem_len: 36,
      iterated: ["a", "b", "c"],
      partial_targets: ["t1"],
      rate_retry: 30,
    });
  });
});
