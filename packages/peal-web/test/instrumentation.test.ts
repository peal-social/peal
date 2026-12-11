import { assert, describe, it } from "@effect/vitest";
import {
  createWebSpanContext,
  isUntracedWebPath,
  normalizeWebRoute,
  safeErrorMessage,
} from "#instrumentation.ts";

describe("peal-web instrumentation", () => {
  it("normalizes dynamic workspace and entity IDs into bounded routes without query strings", () => {
    assert.strictEqual(normalizeWebRoute("/"), "/");
    assert.strictEqual(
      normalizeWebRoute(
        "/w/ws_abcdef123456/posts/550e8400-e29b-41d4-a716-446655440000?token=secret",
      ),
      "/w/:workspace/posts/:id",
    );
    assert.strictEqual(normalizeWebRoute("/fr/w/my-team/calendar"), "/fr/w/:workspace/calendar");
    assert.strictEqual(normalizeWebRoute("/api/v1/posts/post_99887766"), "/api/v1/posts/:id");
  });

  it("marks health checks, static assets, and short links as untraced", () => {
    assert.isTrue(isUntracedWebPath("/healthz"));
    assert.isTrue(isUntracedWebPath("/api/health"));
    assert.isTrue(isUntracedWebPath("/api/ready"));
    assert.isTrue(isUntracedWebPath("/assets/index-abc123.js"));
    assert.isTrue(isUntracedWebPath("/l/abc123"));
    assert.isTrue(isUntracedWebPath("/api/l/abc123"));
    assert.isFalse(isUntracedWebPath("/login"));
    assert.isFalse(isUntracedWebPath("/w/team/posts"));
  });

  it("propagates incoming W3C traceparent traceId and mints a child spanId for downstream calls", () => {
    const incoming = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
    const span = createWebSpanContext(incoming);

    assert.strictEqual(span.traceId, "4bf92f3577b34da6a3ce929d0e0e4736");
    assert.strictEqual(span.parentSpanId, "00f067aa0ba902b7");
    assert.match(span.spanId, /^[0-9a-f]{16}$/u);
    assert.notStrictEqual(span.spanId, "00f067aa0ba902b7");
    assert.strictEqual(span.traceparent, `00-${span.traceId}-${span.spanId}-01`);

    const fresh = createWebSpanContext(null);

    assert.match(fresh.traceId, /^[0-9a-f]{32}$/u);
    assert.strictEqual(fresh.parentSpanId, undefined);
  });

  it("redacts emails, JWTs, Peal API keys, and query tokens from SSR error messages", () => {
    const err = new Error(
      "Failed for alice@example.com with peal_live_secret123 at https://app.peal.test/reset?token=secret_tok and jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig",
    );
    const out = safeErrorMessage(err);
    assert.notInclude(out, "alice@example.com");
    assert.notInclude(out, "peal_live_secret123");
    assert.notInclude(out, "secret_tok");
    assert.notInclude(out, "eyJhbGciOiJIUzI1NiJ9");
    assert.include(out, "[email]");
    assert.include(out, "[key]");
    assert.include(out, "[token]");
  });
});
