import { describe, expect, it } from "@effect/vitest";
import { reportOf } from "#errors/report.ts";
import {
  currentTraceId,
  generateTraceparent,
  normalizeTraceId,
  parseTraceId,
  rememberTraceId,
} from "#errors/trace-context.ts";

describe("W3C trace context", () => {
  it("generates valid W3C traceparent headers and extracts trace IDs", () => {
    const generated = generateTraceparent();

    expect(generated.traceId).toMatch(/^[0-9a-f]{32}$/u);
    expect(generated.spanId).toMatch(/^[0-9a-f]{16}$/u);
    expect(generated.traceparent).toBe(`00-${generated.traceId}-${generated.spanId}-01`);
    expect(parseTraceId(generated.traceparent)).toBe(generated.traceId);
  });

  it("rejects malformed or all-zero trace IDs", () => {
    expect(parseTraceId(null)).toBeNull();
    expect(parseTraceId("not-a-traceparent")).toBeNull();
    expect(parseTraceId("00-00000000000000000000000000000000-0123456789abcdef-01")).toBeNull();
    expect(normalizeTraceId("user@example.com")).toBeNull();
  });

  it("remembers the latest valid trace ID and attaches it to client error reports", () => {
    const { traceId } = generateTraceparent();

    rememberTraceId(traceId);
    expect(currentTraceId()).toBe(traceId);

    const report = reportOf(new Error("boom"), {
      kind: "uncaught",
      page: "/studio/posts",
      release: "abc123def456",
      route: null,
      traceId: currentTraceId(),
      userAgent: "TestAgent",
    });

    expect(report.traceId).toBe(traceId);
  });
});
