import { describe, expect, it } from "@effect/vitest";
import {
  clientAddressAttributes,
  collectorConfig,
  collectorRedactionRules,
  sensitiveHeaderAttributes,
} from "../src/Docker/CollectorConfig.ts";
import { boundPlatform } from "../src/DomainMetrics.ts";
import { boundHttpMethod } from "../src/HttpMetrics.ts";
import { normalizeHttpRoute, surfaceOfPath } from "../src/Route.ts";
import { isUntraced } from "../src/Telemetry.ts";

describe("privacy, redaction, and cardinality guardrails", () => {
  const applyCollectorRedaction = (input: string): string => {
    let out = input;
    for (const rule of collectorRedactionRules) {
      out = out.replace(new RegExp(rule.pattern, "gu"), rule.replacement);
    }
    return out;
  };

  it("scrubs emails, JWTs, Peal API keys, Stripe secrets, webhook secrets, and auth headers", () => {
    const payloads = [
      "Contact alice.smith+test@customer-corp.eu for access",
      "JWT eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c3JfMTIzNCJ9.signature_value_here",
      "Key peal_live_9876543210abcdef_secret",
      "Stripe sk_live_51NxSecretKeyValue and rk_test_99887766",
      "Webhook secret whsec_0123456789abcdef",
      "Header Authorization: Bearer super.secret.token-value",
      "Header Authorization: Basic dXNlcjpwYXNz",
      "Header Authorization: Token custom-opaque-synthetic-123",
      "PostHog keys phc_synthetic0123456789 and phx_syntheticabcdef0123",
      `Axiom token ${"xaat"}-synthetic-0123456789`,
      "GitHub token ghp_synthetic0123456789abc",
      "AI keys sk-ant-synthetic-0123456789 and sk-proj-synthetic-0123456789",
    ];
    const forbidden = [
      "alice.smith+test@customer-corp.eu",
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
      "peal_live_9876543210abcdef_secret",
      "sk_live_51NxSecretKeyValue",
      "rk_test_99887766",
      "whsec_0123456789abcdef",
      "super.secret.token-value",
      "dXNlcjpwYXNz",
      "custom-opaque-synthetic-123",
      "phc_synthetic0123456789",
      "phx_syntheticabcdef0123",
      `${"xaat"}-synthetic-0123456789`,
      "ghp_synthetic0123456789abc",
      "sk-ant-synthetic-0123456789",
      "sk-proj-synthetic-0123456789",
    ];

    const combined = applyCollectorRedaction(payloads.join(" | "));
    for (const secret of forbidden) {
      expect(combined).not.toContain(secret);
    }
  });

  it("deletes every client IP attribute on traces, logs, and metrics pipelines", () => {
    const config = collectorConfig({
      telemetry: "production",
      memoryMiB: 256,
      stage: "production",
      axiom: {
        edgeUrl: "https://eu-central-1.aws.edge.axiom.co",
        datasets: {
          traces: "peal-production-traces",
          logs: "peal-production-logs",
          metrics: "peal-production-metrics",
        },
      },
      operator: undefined,
    });
    for (const pipeline of [
      config.service.pipelines.traces,
      config.service.pipelines.logs,
      config.service.pipelines.metrics,
    ]) {
      expect(pipeline.processors).toContain("attributes/client_address");
      expect(pipeline.processors).toContain("attributes/sensitive_headers");
    }
    const deleted = config.processors["attributes/client_address"].actions.map((a) => a.key);
    for (const ipAttr of clientAddressAttributes) {
      expect(deleted).toContain(ipAttr);
    }
    const deletedHeaders = config.processors["attributes/sensitive_headers"].actions.map(
      (a) => a.key,
    );
    for (const headerAttr of sensitiveHeaderAttributes) {
      expect(deletedHeaders).toContain(headerAttr);
    }

    // Effect OTel records exceptions as span events, so transform/redact must scrub spanevent context too.
    const spaneventBlock = config.processors["transform/redact"].trace_statements.find(
      (block) => block.context === "spanevent",
    );
    expect(spaneventBlock).toBeDefined();
    expect(spaneventBlock?.statements.join("\n")).toContain('attributes["exception.message"]');
    expect(spaneventBlock?.statements.join("\n")).toContain('attributes["exception.stacktrace"]');

    const spanBlock = config.processors["transform/redact"].trace_statements.find(
      (block) => block.context === "span",
    );
    expect(spanBlock?.statements.join("\n")).toContain('attributes["db.query.text"]');
    expect(spanBlock?.statements.join("\n")).toContain('attributes["url.full"]');

    const logBlock = config.processors["transform/redact"].log_statements[0];
    expect(logBlock?.statements.join("\n")).toContain('attributes["stderr"]');

    // Tail sampling must match real Alchemy Domain span attributes and real Stripe webhook routes.
    const policies = config.processors.tail_sampling.policies;
    expect(policies).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "publishing-critical",
          string_attribute: { key: "domain.policy", values: ["Dispatch"] },
        }),
        expect.objectContaining({
          name: "publishing-send-target",
          string_attribute: { key: "domain.saga", values: ["SendTarget"] },
        }),
      ]),
    );
    const billingPolicy = policies.find((p) => p.name === "billing-routes");
    expect(
      (billingPolicy as { string_attribute?: { values: ReadonlyArray<string> } })?.string_attribute
        ?.values,
    ).toEqual(
      expect.arrayContaining([
        "/api/stripe/events",
        "/api/stripe/events/thin",
        "/rpc/billing/w/:workspace",
      ]),
    );
  });

  it("keeps untraced paths dark (short links, health/ready probes, unsubscribe capability URLs)", () => {
    for (const dark of [
      "/api/health",
      "/api/ready",
      "/l/abc1234",
      "/api/l/0000000",
      "/api/notifications/weekly-digest/unsubscribe/secret-capability-token",
    ]) {
      expect(isUntraced(dark), dark).toBe(true);
    }
    expect(isUntraced("/api/v1/posts")).toBe(false);
    expect(isUntraced("/rpc/publishing")).toBe(false);
  });

  it("bounds dynamic route IDs, query strings, platforms, and HTTP methods to prevent cardinality explosions", () => {
    expect(
      normalizeHttpRoute(
        "/api/v1/posts/550e8400-e29b-41d4-a716-446655440000?code=oauth_secret&state=xyz",
      ),
    ).toBe("/api/v1/posts/:id");
    expect(normalizeHttpRoute("/w/my-team/social-accounts/acc_987654321")).toBe(
      "/w/:workspace/social-accounts/:id",
    );
    expect(normalizeHttpRoute("/api/v1/users/a@b.co")).toBe("/api/v1/users/:id");
    expect(normalizeHttpRoute("/api/v1/billing/cus_987654321")).toBe("/api/v1/billing/:id");
    expect(surfaceOfPath("/api/v1/posts")).toBe("public_api");
    expect(surfaceOfPath("/rpc/publishing")).toBe("domain");
    expect(surfaceOfPath("/mcp")).toBe("mcp");
    expect(surfaceOfPath("/api/auth/sign-in")).toBe("auth");
    expect(surfaceOfPath("/unknown")).toBe("internal");

    expect(boundPlatform("@alice.bsky.social")).toBe("other");
    expect(boundPlatform("mastodon")).toBe("mastodon");
    expect(boundHttpMethod("PROPFIND")).toBe("OTHER");
    expect(boundHttpMethod("post")).toBe("POST");
  });
});
