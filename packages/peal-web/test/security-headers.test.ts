import { describe, expect, it } from "@effect/vitest";
import {
  applySecurityHeaders,
  hstsValue,
  isHostedLinkPath,
  securityHeadersFor,
} from "#server/headers.ts";

describe("security headers", () => {
  it("sets base security headers on every page", () => {
    const headers = securityHeadersFor("/login", false);

    expect(headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(headers.get("x-frame-options")).toBe("DENY");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(headers.get("strict-transport-security")).toBeNull();
  });

  it("includes HSTS only in production", () => {
    const headers = securityHeadersFor("/login", true);

    expect(headers.get("strict-transport-security")).toBe(hstsValue);
  });

  it("sets strict no-store and no-referrer on hosted link and email confirmation paths", () => {
    for (const pathname of [
      "/connect/link",
      "/fr/connect/link",
      "/confirm-email",
      "/fr/confirm-email",
      "/verify-email",
    ]) {
      expect(isHostedLinkPath(pathname)).toBeTruthy();

      const headers = securityHeadersFor(pathname, true);

      expect(headers.get("cache-control")).toBe("no-store");
      expect(headers.get("referrer-policy")).toBe("no-referrer");
    }
  });

  it("preserves a route-specific CSP when applying security headers", () => {
    const response = new Response("ok", {
      headers: { "Content-Security-Policy": "default-src 'none'; sandbox" },
    });

    const secured = applySecurityHeaders(response, "/studio-assets/a.svg", true);

    expect(secured.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(secured.headers.get("x-frame-options")).toBe("DENY");
  });
});
