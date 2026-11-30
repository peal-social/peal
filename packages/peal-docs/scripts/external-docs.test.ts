// The contract's document links its namespaces and endpoints to pages of
// these docs (`externalDocs`, peal-contract's `docsLink`): each link names
// an English page docs/ holds, by its address on the docs site.
import { describe, expect, it } from "bun:test";
import { readdir } from "node:fs/promises";
import path from "node:path";

import { OpenApi } from "effect/http-api";
import { docsSite } from "peal-contract/docs-link";
import { PublicApi } from "peal-contract/PublicApi";

// The public API's OpenAPI document, which the reference renders.
const openApiDocument = (): OpenApi.OpenAPISpec => OpenApi.fromApi(PublicApi);

const root = path.join(import.meta.dirname, "..", "docs");

// Every English page by its address: docs/guides/index.mdx is /guides.
const pages = async (): Promise<Set<string>> => {
  const files = await readdir(root, { recursive: true });

  return new Set(
    files
      .filter((file) => file.endsWith(".mdx") && !file.startsWith("fr/"))
      .map(
        (file) =>
          `/${file.replace(/\.mdx$/u, "").replace(/(?:^|\/)index$/u, "")}`.replace(
            /\/$/u,
            ""
          ) || "/"
      )
  );
};

const links = (): readonly {
  readonly from: string;
  readonly url: string;
}[] => {
  const document = openApiDocument();

  const fromTags = document.tags.flatMap((tag) =>
    tag.externalDocs === undefined
      ? []
      : [{ from: `tag ${tag.name}`, url: tag.externalDocs.url }]
  );

  const fromOperations = Object.values(document.paths).flatMap((item) =>
    [item.get, item.put, item.post, item.delete, item.patch].flatMap(
      (operation) =>
        operation?.externalDocs === undefined
          ? []
          : [
              {
                from: operation.operationId,
                url: operation.externalDocs.url,
              },
            ]
    )
  );

  return [...fromTags, ...fromOperations];
};

describe("the reference's links to the docs", () => {
  it("each name a page the docs serve", async () => {
    const served = await pages();

    const broken = links().filter(({ url }) => {
      const address = url.startsWith(docsSite)
        ? url.slice(docsSite.length).split("#")[0]
        : undefined;

      return address === undefined || !served.has(address || "/");
    });

    expect(links().length).toBeGreaterThan(0);
    expect(broken).toStrictEqual([]);
  });
});
