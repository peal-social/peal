import { assert, describe, it } from "@effect/vitest";
import { defaultCanaryTargets, runCanary } from "../src/CanaryWorker.ts";

describe("the external Cloudflare Worker canary", () => {
  it("probes production /api/ready, status.peal.social, and Gatus statuses", () => {
    const targets = defaultCanaryTargets("https://app.peal.social", "status.peal.social");
    assert.deepStrictEqual(
      targets.map((target) => target.url),
      [
        "https://app.peal.social/api/ready",
        "https://status.peal.social/",
        "https://status.peal.social/api/v1/endpoints/statuses",
      ],
    );
  });

  it("retries once before alerting Slack and Telegram with probe names and status only", async () => {
    const calls: Array<{ readonly url: string; readonly body: string | undefined }> = [];
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      calls.push({ url, body: typeof init?.body === "string" ? init.body : undefined });
      if (url.endsWith("/api/ready")) {
        return new Response("secret internal stack trace", { status: 503 });
      }
      if (url.endsWith("/api/v1/endpoints/statuses")) {
        return new Response(JSON.stringify([{ name: "api-ready", results: [{ success: true }] }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("ok", { status: 200 });
    }) as typeof fetch;

    const results = await runCanary(
      {
        SLACK_WEBHOOK_URL: "https://hooks.example.test/slack",
        TELEGRAM_BOT_TOKEN: "synthetic-token",
        TELEGRAM_CHAT_ID: "-100123",
      },
      { fetchFn: fakeFetch, retryDelayMs: 0 },
    );

    assert.strictEqual(results.find((r) => r.id === "production-api-ready")?.ok, false);
    assert.strictEqual(results.find((r) => r.id === "status-page")?.ok, true);
    assert.strictEqual(results.find((r) => r.id === "gatus-statuses")?.ok, true);

    // /api/ready probed twice (initial + 1 retry), plus Slack and Telegram alerts.
    assert.strictEqual(calls.filter((c) => c.url.endsWith("/api/ready")).length, 2);
    const slack = calls.find((c) => c.url === "https://hooks.example.test/slack");
    const telegram = calls.find((c) => {
      const parsed = new URL(c.url);
      return parsed.hostname === "api.telegram.org" && parsed.pathname.startsWith("/bot");
    });
    assert.isDefined(slack);
    assert.isDefined(telegram);
    assert.include(slack?.body ?? "", "production-api-ready (503)");
    assert.notInclude(slack?.body ?? "", "secret internal stack trace");
    assert.include(telegram?.body ?? "", "production-api-ready (503)");
  });

  it("sends no alert when a transient error succeeds on retry", async () => {
    let attempts = 0;
    const alerts: Array<string> = [];
    const fakeFetch = (async (input: string | URL | Request) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const { hostname } = new URL(url);
      if (hostname === "hooks.example.test" || hostname === "api.telegram.org") {
        alerts.push(url);
        return new Response("ok", { status: 200 });
      }
      if (url.endsWith("/api/ready")) {
        attempts += 1;
        return new Response("ok", { status: attempts === 1 ? 502 : 200 });
      }
      if (url.endsWith("/api/v1/endpoints/statuses")) {
        return new Response(JSON.stringify([{ name: "ok" }]), { status: 200 });
      }
      return new Response("ok", { status: 200 });
    }) as typeof fetch;

    const results = await runCanary(
      { SLACK_WEBHOOK_URL: "https://hooks.example.test/slack" },
      { fetchFn: fakeFetch, retryDelayMs: 0 },
    );

    assert.isTrue(results.every((r) => r.ok));
    assert.strictEqual(alerts.length, 0);
  });
});
