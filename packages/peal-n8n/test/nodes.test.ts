import type { IDataObject } from "n8n-workflow";
import { describe, expect, it } from "vitest";

import openapi from "../../peal-contract/out/openapi.json";
import { PealApi } from "../credentials/PealApi.credentials";
import { exportOptions, readAllPages, slicesOf } from "../nodes/Peal/hooks";
import { Peal } from "../nodes/Peal/Peal.node";
import type { Page } from "../nodes/shared/parse";
import { asObject, textIn } from "../nodes/shared/parse";
import { calls } from "../nodes/shared/routes";

// The public API's document (`openapi`), as the contract writes it
// (`nx run peal-contract:generate`): every route a node calls is one of its.

const published = new Set(
  Object.entries(asObject(asObject(openapi).paths)).flatMap(
    ([route, methods]) =>
      Object.keys(asObject(methods)).map(
        (method) =>
          `${method.toUpperCase()} ${route.replace(/^\/api\/v1/u, "")}`
      )
  )
);

// `=/posts/{{ encodeURIComponent($parameter.postId) }}/cancel` is
// `/posts/{postId}/cancel`.
const routeOf = (url: string): string =>
  url
    .replace(/^=/u, "")
    .replaceAll(
      /\{\{\s*encodeURIComponent\(\$parameter\.(?<name>\w+)\)\s*\}\}/gu,
      "{$<name>}"
    );

describe("the Peal node", () => {
  const { description } = new Peal();

  it("calls only routes of Peal's public API", () => {
    const options = description.properties
      .filter((property) => property.name === "operation")
      .flatMap((property) => property.options ?? []);

    const routes = options.map((option) => {
      const request = "routing" in option ? option.routing?.request : undefined;

      return `${request?.method ?? "?"} ${routeOf(request?.url ?? "")}`;
    });

    expect(routes.filter((route) => !published.has(route))).toStrictEqual([]);
    expect(routes).toHaveLength(options.length);
  });

  it("calls only routes of Peal's public API from its hooks too", () => {
    const routes = Object.values(calls).map(
      ({ method, route }) => `${method} ${route}`
    );

    expect(routes.filter((route) => !published.has(route))).toStrictEqual([]);
  });
});

describe("the credential", () => {
  it("sends the key as a bearer token and checks it on a route any key may read", () => {
    const credential = new PealApi();

    expect(credential.authenticate).toStrictEqual({
      properties: {
        headers: { Authorization: "=Bearer {{$credentials.apiKey}}" },
      },
      type: "generic",
    });
    expect(credential.test.request.url).toBe("/webhooks/event-types");
  });
});

describe(exportOptions, () => {
  it("asks for the export's lines, leaving the encoding to n8n so a refusal keeps Peal's message", () => {
    expect(
      exportOptions(
        { method: "GET", url: "/analytics/export" },
        { format: "ndjson" }
      )
    ).toStrictEqual({
      json: false,
      method: "GET",
      qs: { format: "ndjson" },
      url: "/analytics/export",
    });
  });
});

describe(slicesOf, () => {
  it("cuts a file into its parts, end to end", () => {
    expect(slicesOf([4, 4, 2], 10)).toStrictEqual([
      { end: 4, start: 0 },
      { end: 8, start: 4 },
      { end: 10, start: 8 },
    ]);
  });

  it("refuses parts that don't add up to the file", () => {
    expect(slicesOf([4, 4], 10)).toBeUndefined();
  });
});

describe(readAllPages, () => {
  it("follows nextCursor until the last page, keeping the filters", async () => {
    const pages = new Map<string, Page>([
      ["", { items: [{ id: "a" }, { id: "b" }], nextCursor: "page-2" }],
      ["page-2", { items: [{ id: "c" }], nextCursor: "page-3" }],
      ["page-3", { items: [], nextCursor: undefined }],
    ]);

    const requested: IDataObject[] = [];
    const empty: Page = { items: [], nextCursor: undefined };

    const fetchPage = async (qs: IDataObject): Promise<Page> => {
      requested.push(qs);

      return await Promise.resolve(
        pages.get(textIn(qs, "cursor") ?? "") ?? empty
      );
    };

    const items = await readAllPages(fetchPage, { status: "draft" });

    expect(items).toStrictEqual([
      { json: { id: "a" } },
      { json: { id: "b" } },
      { json: { id: "c" } },
    ]);
    expect(requested).toStrictEqual([
      { limit: "100", status: "draft" },
      { cursor: "page-2", limit: "100", status: "draft" },
      { cursor: "page-3", limit: "100", status: "draft" },
    ]);
  });
});
