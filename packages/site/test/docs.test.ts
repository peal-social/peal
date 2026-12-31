import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

import { Glob } from "bun";
import { Schema } from "effect";

import {
  absolutizeDocsLinks,
  cleanRawMarkdown,
} from "../src/lib/agent-markdown.ts";
import type { ApiReferenceEndpoint } from "../src/lib/api-reference.ts";
import {
  listApiEndpoints,
  renderEndpointMarkdown,
} from "../src/lib/api-reference.ts";
import { extractRenderedCode } from "../src/lib/code-html.ts";
import { orderedPageIds } from "../src/lib/docs-nav.ts";

const docsDir = path.resolve(import.meta.dirname, "../src/content/docs");

const pages = [...new Glob("**/*.mdx").scanSync(docsDir)].map((file) => ({
  id: file.replace(/\.mdx$/u, ""),
  source: readFileSync(path.join(docsDir, file), "utf-8"),
}));

const endpoints = listApiEndpoints();

const fencesOf = (source: string, lang: string): readonly string[] =>
  [
    ...source.matchAll(
      new RegExp(`^\`\`\`${lang}\\n(?<code>[\\s\\S]*?)^\`\`\`$`, "gmu")
    ),
  ].map((match) => match.groups?.["code"] ?? "");

const decodeObject = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json))
);

const camel = (name: string): string =>
  name.replaceAll(/_(?<letter>[a-z])/gu, (_match, letter: string) =>
    letter.toUpperCase()
  );

const isJsonList: (value: Schema.Json) => value is readonly Schema.Json[] =
  Schema.is(Schema.Array(Schema.Json));

const isJsonObject: (
  value: Schema.Json
) => value is Readonly<Record<string, Schema.Json>> = Schema.is(
  Schema.Record(Schema.String, Schema.Json)
);

/** Every key path in a request body, with array positions written as `[]`. */
const keyPaths = (value: Schema.Json, prefix = ""): readonly string[] => {
  if (isJsonList(value)) {
    return value.flatMap((item) =>
      keyPaths(item, `${prefix.replace(/\.$/u, "")}[].`)
    );
  }

  if (isJsonObject(value)) {
    return Object.entries(value).flatMap(([key, item]) => [
      `${prefix}${key}`,
      ...keyPaths(item, `${prefix}${key}.`),
    ]);
  }

  return [];
};

const matchesPath = (template: string, actual: string): boolean =>
  new RegExp(`^${template.replaceAll(/\{[^}]+\}/gu, "[^/]+")}$`, "u").test(
    actual
  );

const findEndpoint = (
  method: string,
  pathname: string
): ApiReferenceEndpoint | undefined =>
  endpoints
    .filter(
      (endpoint) =>
        (endpoint.method === "SSE" ? "GET" : endpoint.method) === method
    )
    // Prefer the literal path, so `/posts/validate` never matches `/posts/{postId}`.
    .toSorted((left, right) => left.pathParams.length - right.pathParams.length)
    .find((endpoint) => matchesPath(endpoint.path, pathname));

interface CurlCall {
  readonly endpoint: ApiReferenceEndpoint | undefined;
  readonly json: string | undefined;
  readonly method: string;
  readonly pathname: string;
}

const curlCallsIn = (code: string): readonly CurlCall[] =>
  code.split(/^(?=curl )/mu).flatMap((command) => {
    const pathname = /https:\/\/api\.peal\.social(?<path>\/v1\/[^"?\s]+)/u.exec(
      command
    )?.groups?.["path"];

    if (pathname === undefined) {
      return [];
    }

    const method =
      /-X (?<method>[A-Z]+)/u.exec(command)?.groups?.["method"] ?? "GET";

    const body = /-d (?<quote>['"])(?<json>\{[\s\S]*\})\k<quote>/u.exec(
      command
    )?.groups;

    // Double-quoted bodies expand shell variables, so undo their escaping.
    const json =
      body?.["quote"] === '"'
        ? body["json"]?.replaceAll('\\"', '"')
        : body?.["json"];

    return [
      { endpoint: findEndpoint(method, pathname), json, method, pathname },
    ];
  });

/** A field is only required in a sample when the sample includes its parent. */
const hasParent = (name: string, used: readonly string[]): boolean =>
  !name.includes(".") ||
  used.includes(name.slice(0, name.lastIndexOf(".")).replace(/\[\]$/u, ""));

const bodyProblems = (
  endpoint: ApiReferenceEndpoint,
  json: string
): readonly string[] => {
  const decoded = decodeObject(json);

  if (decoded._tag === "None") {
    return ["the body isn't valid JSON"];
  }

  const known = new Set(endpoint.bodyParams.map((param) => param.name));
  const used = keyPaths(decoded.value);

  const missing = endpoint.bodyParams.filter(
    ({ name, required }) =>
      required === true && hasParent(name, used) && !used.includes(name)
  );

  return [
    ...used.filter((key) => !known.has(key)).map((key) => `unknown: ${key}`),
    ...missing.map((param) => `missing: ${param.name}`),
  ];
};

describe("documentation structure", () => {
  it("lists every page in the navigation exactly once", () => {
    expect(orderedPageIds.toSorted()).toStrictEqual(
      pages.map((page) => page.id).toSorted()
    );
  });

  it("opens every page with a title and a one-sentence summary, and no second title", () => {
    for (const { id, source } of pages) {
      const [, frontmatter = "", body = ""] = source.split(/^---$/mu, 3);

      expect(frontmatter, id).toMatch(/^title: \S/mu);
      expect(frontmatter, id).toMatch(/^description: \S.*[.]$/mu);
      expect(body.replaceAll(/^```[\s\S]*?^```$/gmu, ""), id).not.toMatch(
        /^# /mu
      );
    }
  });
});

describe("moved documentation pages", () => {
  it("redirects each old address, with or without a trailing slash, to a page that exists", () => {
    const pageIds = new Set(pages.map((page) => page.id));

    const redirects = readFileSync(
      path.resolve(import.meta.dirname, "../public/_redirects"),
      "utf-8"
    )
      .split("\n")
      .map((line) => line.split(" "))
      .flatMap(([from = "", to = ""]) =>
        to.startsWith("/docs/") ? [{ from, to }] : []
      );

    const targets = new Map(redirects.map(({ from, to }) => [from, to]));

    const problems = redirects.flatMap(({ from, to }) => {
      const bare = from.replace(/\/$/u, "");

      return [
        ...(pageIds.has(to.slice("/docs/".length))
          ? []
          : [`${from} goes to ${to}, which isn't a page`]),
        ...(pageIds.has(bare.slice("/docs/".length))
          ? [`${from} hides a page that exists`]
          : []),
        ...(targets.get(bare) === to && targets.get(`${bare}/`) === to
          ? []
          : [`${bare} needs the same redirect with and without a slash`]),
      ];
    });

    expect(targets.get("/docs/self-hosting/environment-variables")).toBe(
      "/docs/environment-variables"
    );
    expect(problems).toStrictEqual([]);
  });
});

describe("API field descriptions", () => {
  it("uses a field's own description over the shared one for its name", () => {
    const title = endpoints
      .find((item) => item.href === "/docs/api-reference/posts/create")
      ?.bodyParams.find((param) => param.name === "input.title");

    // Post titles are internal, while other fields named `title` are public.
    expect(title?.description).toContain("Never published");
  });
});

describe("API samples in the docs", () => {
  it("calls endpoints that exist, with fields that exist", () => {
    const calls = pages.flatMap(({ id, source }) =>
      fencesOf(source, "bash")
        .flatMap(curlCallsIn)
        .map((call) => ({
          ...call,
          id,
        }))
    );

    for (const { endpoint, id, json, method, pathname } of calls) {
      expect(endpoint, `${id}: ${method} ${pathname}`).toBeDefined();

      if (json !== undefined && endpoint !== undefined) {
        expect(bodyProblems(endpoint, json), id).toStrictEqual([]);
      }
    }

    expect(
      calls.filter((call) => call.json !== undefined).length
    ).toBeGreaterThan(4);
  });

  it("uses SDK methods that exist and that an API key may call", () => {
    const callable = new Set(
      endpoints
        .filter((endpoint) => endpoint.inSdk)
        .map((endpoint) => `${endpoint.group}.${endpoint.sdkMethod}`)
    );

    // Added by the SDK wrappers rather than the OpenAPI document.
    callable.add("media.upload");
    callable.add("webhooks.constructEvent");

    for (const { id, source } of pages) {
      const calls = [
        ...fencesOf(source, "ts").flatMap((code) => [
          ...code.matchAll(/\bpeal\s*\.(?<call>\w+\s*\.\w+)\(/gu),
        ]),
        ...fencesOf(source, "python").flatMap((code) => [
          ...code
            .replaceAll(".with_raw_response", "")
            .matchAll(/\bclient\.(?<call>\w+\.\w+)\(/gu),
        ]),
      ].map((match) =>
        camel((match.groups?.["call"] ?? "").replaceAll(/\s/gu, ""))
      );

      expect(
        calls.filter((call) => !callable.has(call)),
        id
      ).toStrictEqual([]);
    }
  });
});

describe("API reference", () => {
  it("covers every endpoint and gives each its own address", () => {
    expect(new Set(endpoints.map((endpoint) => endpoint.href)).size).toBe(
      endpoints.length
    );
    expect(endpoints.length).toBeGreaterThan(80);
  });

  it("keeps endpoints an API key can never call out of the SDKs", () => {
    expect(
      endpoints
        .filter(({ access, inSdk }) => inSdk && access.kind === "session")
        .map(({ path: route }) => route)
    ).toStrictEqual([]);
  });

  it("shows only cURL for an endpoint the SDKs leave out", () => {
    const reserve = endpoints.find(
      (endpoint) => endpoint.path === "/v1/ReserveMediaUpload"
    );

    expect(reserve?.requestTabs.map((tab) => tab.id)).toStrictEqual(["curl"]);
  });

  it("never shows an API key example for something only a person can do", () => {
    const approve = endpoints.find(
      (endpoint) => endpoint.path === "/v1/ApproveAdChange"
    );

    expect(approve?.requestTabs).toStrictEqual([]);
    expect(
      approve === undefined ? "" : renderEndpointMarkdown(approve)
    ).toContain("Only works in a signed-in browser session");
  });
});

describe("Markdown for agents", () => {
  it("turns cards into links, unwraps groups, and keeps code untouched", () => {
    const cleaned = absolutizeDocsLinks(
      cleanRawMarkdown(
        [
          "<Cards>",
          '<Card title="Quickstart" href="/docs/quickstart" icon="zap">Start `here`.</Card>',
          "</Cards>",
          "",
          "<CodeGroup>",
          "",
          "```ts",
          'const link = "[x](/docs/mcp)";',
          "```",
          "",
          "</CodeGroup>",
          "",
          "See [scopes](/docs/developers/authentication#scopes) and [pricing](/pricing).",
        ].join("\n")
      ),
      "https://peal.social"
    );

    expect(cleaned).toContain(
      "- [Quickstart](https://peal.social/docs/quickstart.md): Start `here`."
    );
    expect(cleaned).toContain('const link = "[x](/docs/mcp)";');
    expect(cleaned).toContain(
      "[scopes](https://peal.social/docs/developers/authentication.md#scopes)"
    );
    expect(cleaned).toContain("[pricing](https://peal.social/pricing.md)");
    expect(cleaned).not.toContain("CodeGroup");
  });

  it("recovers the original code from highlighted HTML", () => {
    expect(
      extractRenderedCode(
        '<pre class="astro-code" data-language="ts"><code><span class="line"><span>if (a &#x26;&#x26; b &#x3C; 1) {</span></span>\n<span class="line">}</span></code></pre>'
      )
    ).toStrictEqual([{ code: "if (a && b < 1) {\n}", lang: "ts" }]);
  });
});
