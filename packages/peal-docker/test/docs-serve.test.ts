// The docs assistant's rate limit counts readers by the address serve.ts
// puts in X-Forwarded-For. One IPv6 network (a /64) is one reader there,
// as anyone holding it can pick any address in it for every question.
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { docsLinkHeaderOf, readerAddressOf } from "../config/docs/serve.ts";

describe("config/docs/serve.ts runtime dependencies", () => {
  it("imports only Node built-in modules (node:*)", () => {
    const source = readFileSync(
      path.join(import.meta.dirname, "../config/docs/serve.ts"),
      "utf-8"
    );

    const specifiers = [
      ...source.matchAll(/from\s+["'](?<spec>[^"']+)["']/gu),
    ].map((match) => match.groups?.["spec"] ?? "");

    expect(specifiers.length).toBeGreaterThan(0);
    expect(
      specifiers.filter((spec) => !spec.startsWith("node:"))
    ).toStrictEqual([]);
  });
});

describe(readerAddressOf, () => {
  it.each([
    ["203.0.113.7", "203.0.113.7"],
    ["2001:db8:1:2::1", "2001:db8:1:2::"],
    ["2001:db8:1:2:aaaa:bbbb:cccc:dddd", "2001:db8:1:2::"],
    ["2001:0DB8:0001:0002:0:0:0:ffff", "2001:db8:1:2::"],
    ["2001:db8::", "2001:db8:0:0::"],
    ["::1", "0:0:0:0::"],
    ["fe80::1%eth0", "fe80:0:0:0::"],
    ["[2001:db8:1:2::5]", "2001:db8:1:2::"],
    ["[2001:db8:1:2::5]:443", "2001:db8:1:2::"],
    ["64:ff9b::198.51.100.4", "64:ff9b:0:0::"],
  ])("counts %s as %s", (address, reader) => {
    expect(readerAddressOf(address)).toBe(reader);
  });

  it("counts every address of one /64 as one reader, and the next /64 apart", () => {
    expect(readerAddressOf("2001:db8:1:2:1::")).toBe(
      readerAddressOf("2001:db8:1:2:ffff:ffff:ffff:ffff")
    );
    expect(readerAddressOf("2001:db8:1:3::1")).not.toBe(
      readerAddressOf("2001:db8:1:2::1")
    );
  });

  it.each([
    ["::ffff:198.51.100.4", "198.51.100.4"],
    ["::FFFF:198.51.100.4", "198.51.100.4"],
    ["::ffff:c633:6404", "198.51.100.4"],
    ["0:0:0:0:0:ffff:198.51.100.4", "198.51.100.4"],
  ])("reads the IPv4-mapped %s as %s", (address, reader) => {
    expect(readerAddressOf(address)).toBe(reader);
  });

  it.each(["", "unknown", "300.1.2.3", "2001:db8::1::2", "1:2:3:4:5:6:7:8:9"])(
    "takes %j for no address",
    (address) => {
      expect(readerAddressOf(address)).toBeUndefined();
    }
  );
});

describe("the docs' Node server", () => {
  it("never emits an X-Robots-Tag noindex header", () => {
    const source = readFileSync(
      path.join(import.meta.dirname, "../config/docs/serve.ts"),
      "utf-8"
    );

    expect(source).not.toContain("noindex");
  });

  it("builds Link headers with alternate Markdown, llms.txt, and api-catalog for HTML routes", () => {
    expect(docsLinkHeaderOf("/")).toContain(
      '</index.md>; rel="alternate"; type="text/markdown"'
    );
    expect(docsLinkHeaderOf("/api-quickstart")).toContain(
      '</api-quickstart.md>; rel="alternate"; type="text/markdown"'
    );
    expect(docsLinkHeaderOf("/api-quickstart")).toContain(
      '</llms.txt>; rel="describedby"; type="text/markdown"'
    );
    expect(docsLinkHeaderOf("/api-quickstart")).toContain(
      '</.well-known/api-catalog>; rel="api-catalog"; type="application/linkset+json"'
    );
  });

  it("omits rel=alternate on non-HTML asset and machine-readable routes", () => {
    expect(docsLinkHeaderOf("/llms.txt")).not.toContain('rel="alternate"');
    expect(docsLinkHeaderOf("/_astro/app.js")).not.toContain('rel="alternate"');
  });
});
