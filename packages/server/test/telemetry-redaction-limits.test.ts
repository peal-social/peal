import { describe, expect, it } from "bun:test";
import { normalizeHttpRoute } from "../src/http/PealHttpServer.ts";
import { truncateAtWord } from "../src/shared/ServerHelpers.ts";
import { redactTelemetryText } from "../src/telemetry/Observability.ts";
import { redactWorkerReason } from "../src/workers/WorkerMetrics.ts";

const cap = 8192;
// A header can hold about this much text.
const headerLength = 16_384;
const budgetMs = 1000;

const fill = (unit: string, length: number): string =>
  unit.repeat(Math.ceil(length / unit.length)).slice(0, length);

const elapsedMs = (run: () => void): number => {
  const start = performance.now();
  run();

  return performance.now() - start;
};

/** Places `secret` so the telemetry cap falls `kept` characters into it. */
const cutInside = (
  secret: string,
  { kept, prefix }: { readonly kept: number; readonly prefix: string },
): string => `${fill("word ", cap - kept - prefix.length)}${prefix}${secret} ${fill("word ", 200)}`;

describe("telemetry redaction of hostile text", () => {
  it.each([
    [
      "stack frames that never end",
      `at${" ".repeat(headerLength / 2)}${fill("){", headerLength / 2)}`,
    ],
    ["stack frames with long gaps", fill("at ) ", headerLength)],
    ["words joined by dots", fill("a.", headerLength)],
    ["path segments", fill("/a", headerLength)],
    ["token headers without a body", fill("eyJaaaaaaa-", headerLength)],
    ["unfinished key blocks", fill("-----BEGIN A-----", headerLength)],
  ])("reads %s within budget", (_name, text) => {
    expect(
      elapsedMs(() => {
        // One request can carry the same text in several attributes, so read it many times.
        for (let round = 0; round < 10; round += 1) {
          redactTelemetryText(text);
        }
      }),
    ).toBeLessThan(budgetMs);
  });

  it("reads a long worker error within budget", () => {
    expect(elapsedMs(() => redactWorkerReason(fill("a.", headerLength * 8)))).toBeLessThan(
      budgetMs,
    );
  });
});

describe("secrets at the telemetry cap", () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c3JfMTIzIn0.c3ludGhldGljLXNpZ25hdHVyZQ";

  it.each([
    ["an email address", "", "customer@northwind.example", 12, "customer"],
    ["a JWT before its signature", "", jwt, 40, "eyJhbGci"],
    ["an API key", "", "peal_sk_synthetic_0123456789", 6, "peal_s"],
    ["a bearer token", "authorization: Bearer ", "synthetic0123456789", 5, "synth"],
    ["an address", "", "203.0.113.42", 10, "203.0"],
    ["a query value", "https://a.example/cb?code=", "syntheticcode", 9, "synthetic"],
  ])("never lets half of %s through", (_name, prefix, secret, kept, leaked) => {
    const scrubbed = redactTelemetryText(cutInside(secret, { kept, prefix }));

    expect(scrubbed).toEndWith("...[TRUNCATED]");
    expect(scrubbed).not.toContain(leaked);
  });

  it("removes a private key whose end lies past the cap", () => {
    for (const label of ["RSA PRIVATE KEY", "PGP PRIVATE KEY BLOCK"]) {
      const scrubbed = redactTelemetryText(
        `${fill("word ", cap - 200)}\n-----BEGIN ${label}-----\n${fill("c3ludGhldGlj\n", 4000)}-----END ${label}-----`,
      );

      expect(scrubbed).toContain("[REDACTED_PEM]");
      expect(scrubbed).not.toContain("c3ludGhl");
    }
  });

  it("removes a stack frame payload whose end lies past the cap", () => {
    const scrubbed = redactTelemetryText(
      `at handler (/app/auth.ts:42:9) {\n  note: 'synthetic value',\n${fill("  x: 1,\n", cap)}}`,
    );

    expect(scrubbed).toStartWith("at handler (/app/auth.ts:42:9) [REDACTED_LOCALS]");
    expect(scrubbed).not.toContain("synthetic value");
  });

  it("keeps the whole words before the cap", () => {
    expect(truncateAtWord("one two three", 9)).toBe("one two");
    expect(truncateAtWord("one two three", 13)).toBe("one two three");
    expect(truncateAtWord("one two three", 7)).toBe("one two");
    expect(truncateAtWord("undivided", 4)).toBe("");
  });

  it("keeps a worker error whole up to the limit, and marks a longer one", () => {
    expect(redactWorkerReason("!".repeat(300))).toBe("!".repeat(300));
    expect(redactWorkerReason("!".repeat(301))).toBe(`${"!".repeat(300)}...`);
  });

  it("caps worker errors without half a secret", () => {
    const scrubbed = redactWorkerReason(
      `${"!".repeat(150)} ${fill(" ", 1840)} customer@northwind.example`,
    );

    expect(scrubbed).not.toContain("customer");
    expect(scrubbed).toEndWith("...");
  });
});

describe("routes in telemetry", () => {
  it.each([
    ["/api/oauth-grants/grant_1", "/api/oauth-grants/:grantId"],
    ["/api/auth/sso/saml2/sp/acs/peal_ws_1", "/api/auth/sso/saml2/sp/acs/:provider"],
    ["/v1/WorkspacePosts/ws_1/watch", "/v1/WorkspacePosts/:key/watch"],
  ])("name no id in %j", (pathname, route) => {
    expect(normalizeHttpRoute(pathname)).toBe(route);
  });
});

describe("telemetry redaction of whole text", () => {
  it.each([
    ["GET /v1/x?a=1&b=2#/cb?q=zz", "GET /v1/x?a=[REDACTED]&b=[REDACTED]#/cb?q=[REDACTED]"],
    ["https://a.example/p?q=one?two=three", "https://a.example/p?q=[REDACTED]"],
    ["is it done? yes", "is it done? yes"],
    ["at f (/a.ts:1:2)\n    at g (/b.ts:3:4)", "at f (/a.ts:1:2)\n    at g (/b.ts:3:4)"],
    ["at f (/a.ts:1:2) { code: 'E1' }\nnext", "at f (/a.ts:1:2) [REDACTED_LOCALS]\nnext"],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    ],
  ])("reads %j", (text, expected) => {
    expect(redactTelemetryText(text)).toBe(expected);
  });
});
