import { describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  constructStandardWebhookEvent,
  PealWebhookVerificationError,
  verifyStandardWebhookSignature,
} from "../fern/custom/typescript/webhooks.ts";
import { signStandardWebhook } from "../packages/server/src/adapters/Registry.ts";

const rootDir = path.resolve(import.meta.dirname, "..");

const OpenApiContractSchema = Schema.fromJsonString(
  Schema.Struct({
    components: Schema.Struct({
      schemas: Schema.Record(Schema.String, Schema.Json),
      securitySchemes: Schema.Record(Schema.String, Schema.Json),
    }),
    openapi: Schema.String,
    paths: Schema.Record(
      Schema.String,
      Schema.Struct({
        get: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
        post: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
      })
    ),
    security: Schema.Array(Schema.Record(Schema.String, Schema.Json)),
    servers: Schema.Array(Schema.Record(Schema.String, Schema.Json)),
  })
);

describe("Fern SDK & OpenAPI contract quality", () => {
  it("exports clean named $ref schemas, zero inline command bodies, zero Infinity unions, and full Fern metadata", () => {
    const raw = readFileSync(
      path.join(rootDir, "fern/openapi/openapi.json"),
      "utf-8"
    );

    expect(raw).not.toContain('"Infinity"');
    expect(raw).not.toContain('"-Infinity"');
    expect(raw).not.toContain('"NaN"');

    const doc = Schema.decodeSync(OpenApiContractSchema)(raw);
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

    let sseCount = 0;

    for (const [routePath, pathItem] of Object.entries(doc.paths)) {
      const op = pathItem.post ?? pathItem.get;

      expect(op, `Missing operation on ${routePath}`).toBeDefined();

      if (op !== undefined) {
        expect(op["x-fern-sdk-group-name"], routePath).toBeTruthy();
        expect(op["x-fern-sdk-method-name"], routePath).toBeTruthy();
        expect(op["summary"], routePath).toBeTruthy();
        expect(op["description"], routePath).toBeTruthy();
        expect(
          op["security"],
          `Empty security override on ${routePath}`
        ).toBeUndefined();

        if (routePath.endsWith("/watch")) {
          expect(op["x-fern-streaming"], routePath).toEqual({ format: "sse" });
          sseCount += 1;
        }
      }
    }

    expect(sseCount).toBe(3);

    const sdkConfig = readFileSync(
      path.join(rootDir, "fern/sdk-config.yml"),
      "utf-8"
    );

    expect(sdkConfig).toContain("schemaVersion: sdk-config/v1");
    expect(sdkConfig).toContain("environmentVariable: PEAL_API_KEY");
    expect(sdkConfig).toContain('packageName: "@peal-social/sdk"');
    expect(sdkConfig).toContain("packageName: peal-social");
    expect(sdkConfig).toContain("streamAbstraction: true");
    expect(sdkConfig).toContain("defaultEndpoint:");
  });

  it("verifies @peal/server Standard Webhooks HMAC-SHA256 signatures in TypeScript and Python SDK helpers", async () => {
    const secret = "whsec_peal_contract_test_secret";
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
      "webhook-id": eventId,
      "webhook-signature": `v1,invalid_rotated_sig ${signature}`,
      "webhook-timestamp": String(timestampSeconds),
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

    let expiredError: Error | undefined;

    try {
      await verifyStandardWebhookSignature(rawBody, headers, secret, {
        nowSeconds: timestampSeconds + 601,
      });
    } catch (error) {
      if (error instanceof Error) {
        expiredError = error;
      }
    }

    expect(expiredError).toBeInstanceOf(PealWebhookVerificationError);

    // Cross-verify the Python SDK helper against the exact same `@peal/server` signature.
    const pythonDir = path.join(rootDir, "fern/custom/python");

    const pythonStdout = execFileSync(
      "python3",
      [
        "-B",
        "-c",
        [
          "import json, sys",
          "sys.path.insert(0, sys.argv[1])",
          "from webhooks_custom import construct_standard_webhook_event, verify_standard_webhook_signature",
          "raw_body, event_id, ts, sig, secret = sys.argv[2:7]",
          "headers = {'webhook-id': event_id, 'webhook-timestamp': ts, 'webhook-signature': f'v1,old {sig}'}",
          "evt = construct_standard_webhook_event(raw_body, headers, secret, now_seconds=int(ts) + 15)",
          "bad = verify_standard_webhook_signature(raw_body + ' ', headers, secret, now_seconds=int(ts) + 15)",
          "print(json.dumps({'event_id': evt['event_id'], 'type': evt['type'], 'bad': bad}))",
        ].join("\n"),
        pythonDir,
        rawBody,
        eventId,
        String(timestampSeconds),
        signature,
        secret,
      ],
      { encoding: "utf-8" }
    ).trim();

    expect(JSON.parse(pythonStdout)).toEqual({
      bad: false,
      event_id: eventId,
      type: "post.published",
    });
  });
});
