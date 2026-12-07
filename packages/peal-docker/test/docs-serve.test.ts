// The docs assistant's rate limit counts readers by the address serve.ts
// puts in X-Forwarded-For. One IPv6 network (a /64) is one reader there,
// as anyone holding it can pick any address in it for every question.
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  docsLinkHeaderOf,
  markdownPathFor,
  markdownTokenEstimate,
  negotiateMarkdownRequest,
  prefersMarkdown,
  readerAddressOf,
  resolveMarkdownFile,
} from "../config/docs/serve.ts";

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

  it.each([
    ["text/markdown", true],
    ["text/x-markdown", true],
    ["text/markdown, text/html", true],
    ["text/markdown;q=0.9, text/html;q=0.8", true],
    ["text/markdown;q=0.8, text/html;q=0.8", true],
    ["text/html, text/markdown;q=0.9", false],
    ["text/markdown;q=0", false],
    ["text/html, */*;q=0.8", false],
    [undefined, false],
  ])("evaluates Accept=%j as prefersMarkdown=%s", (accept, expected) => {
    expect(prefersMarkdown(accept)).toBe(expected);
  });

  it.each([
    ["/", "/index.md"],
    ["/peal-api/quickstart", "/peal-api/quickstart.md"],
    ["/peal-api/quickstart/?tab=cli", "/peal-api/quickstart.md"],
    ["/_astro/app.js", undefined],
    ["/api/chat", undefined],
    ["/.well-known/api-catalog", undefined],
    ["/llms.txt", undefined],
    ["/../secrets", undefined],
    ["/%2e%2e/secrets", undefined],
  ])("maps %s to Markdown path %j", (url, expected) => {
    expect(markdownPathFor(url)).toBe(expected);
  });

  it("rewrites matching requests to .md with Vary, Content-Type, and X-Markdown-Tokens", () => {
    const tempClient = mkdtempSync(path.join(tmpdir(), "peal-docs-md-"));

    try {
      mkdirSync(path.join(tempClient, "peal-api"), { recursive: true });
      writeFileSync(
        path.join(tempClient, "peal-api", "quickstart.md"),
        "# API Quickstart\n\nHello Peal.\n",
        "utf-8"
      );

      expect(
        resolveMarkdownFile(tempClient, "/../etc/passwd.md")
      ).toBeUndefined();

      const headers = new Map<string, string>();

      const req = {
        headers: { accept: "text/markdown, text/html;q=0.9" },
        method: "GET",
        url: "/peal-api/quickstart?lang=ts",
      };

      const res = {
        setHeader: (
          name: string,
          value: string | number | readonly string[]
        ) => {
          headers.set(name.toLowerCase(), String(value));
        },
      };

      expect(negotiateMarkdownRequest(req, res, tempClient)).toBeTruthy();
      expect(req.url).toBe("/peal-api/quickstart.md?lang=ts");
      expect(Object.fromEntries(headers)).toStrictEqual({
        "content-type": "text/markdown; charset=utf-8",
        vary: "Accept",
        "x-markdown-tokens": String(
          markdownTokenEstimate("# API Quickstart\n\nHello Peal.\n".length)
        ),
      });
    } finally {
      rmSync(tempClient, { force: true, recursive: true });
    }
  });

  it("leaves standard browser HTML requests untouched while setting Vary: Accept", () => {
    const tempClient = mkdtempSync(path.join(tmpdir(), "peal-docs-html-"));

    try {
      mkdirSync(path.join(tempClient, "peal-api"), { recursive: true });
      writeFileSync(
        path.join(tempClient, "peal-api", "quickstart.md"),
        "# API Quickstart\n",
        "utf-8"
      );

      const htmlHeaders = new Map<string, string>();

      const htmlReq = {
        headers: { accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
        method: "GET",
        url: "/peal-api/quickstart",
      };

      const htmlRes = {
        setHeader: (
          name: string,
          value: string | number | readonly string[]
        ) => {
          htmlHeaders.set(name.toLowerCase(), String(value));
        },
      };

      expect(
        negotiateMarkdownRequest(htmlReq, htmlRes, tempClient)
      ).toBeFalsy();
      expect(htmlReq.url).toBe("/peal-api/quickstart");
      expect(htmlHeaders.get("vary")).toBe("Accept");
      expect(htmlHeaders.has("x-markdown-tokens")).toBeFalsy();
    } finally {
      rmSync(tempClient, { force: true, recursive: true });
    }
  });
});
