// The static image's nginx (config/static/default.conf) sends HSTS on the
// site's and the docs' answers, as the web app does, once the edge says the
// reader came over HTTPS. nginx drops a server's add_header lines in a
// location that has add_header lines of its own, so each such location
// repeats it.
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const config = readFileSync(
  path.join(import.meta.dirname, "..", "config", "static", "default.conf"),
  "utf-8"
);

// The web app's value (packages/peal-web/next.config.ts).
const hsts = '"max-age=63072000; includeSubDomains"';

// The docs' server, from its `server {` to the end of the file.
const docsServer = config.slice(
  config.lastIndexOf("server {", config.indexOf("listen 8081;"))
);

// The blocks that set headers: each server, and each location in one, with
// the lines that are its own (not a nested block's).
const blocksWithHeaders = (
  text = config
): { name: string; own: string[] }[] => {
  const blocks: { name: string; own: string[] }[] = [];
  const open: { name: string; own: string[] }[] = [];

  for (const raw of text.split("\n")) {
    const line = raw.replace(/#.*$/u, "").trim();

    if (line.endsWith("{")) {
      open.push({ name: line.slice(0, -1).trim(), own: [] });
    } else if (line === "}") {
      const closed = open.pop();

      if (closed?.own.some((own) => own.startsWith("add_header ")) === true) {
        blocks.push(closed);
      }
    } else if (line !== "") {
      open.at(-1)?.own.push(line);
    }
  }

  return blocks;
};

describe("the static image's nginx", () => {
  it("sends HSTS only to readers the edge says came over HTTPS", () => {
    expect(config).toContain(
      "map $http_x_forwarded_proto $strict_transport_security {"
    );
    expect(config).toMatch(
      new RegExp(
        `\\n\\s+https\\s+${hsts.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&")};`,
        "u"
      )
    );
    expect(config).toMatch(/\n\s+default\s+"";/u);
    expect(config).not.toContain("preload");
  });

  it("sends it from every block that sets headers", () => {
    const blocks = blocksWithHeaders();

    expect(blocks.map(({ name }) => name)).toContain("server");

    expect(
      blocks
        .filter(
          ({ own }) =>
            !own.includes(
              "add_header Strict-Transport-Security $strict_transport_security always;"
            )
        )
        .map(({ name }) => name)
    ).toStrictEqual([]);
  });

  it("allows indexing of both site and docs (no X-Robots-Tag noindex header)", () => {
    expect(config).not.toContain("X-Robots-Tag");
  });

  it("emits Link discovery headers for llms.txt, Markdown mirrors, and api-catalog", () => {
    expect(config).toContain('rel="describedby"; type="text/markdown"');
    expect(config).toContain(
      'rel="api-catalog"; type="application/linkset+json"'
    );
    expect(config).toContain(
      '</index.md>; rel="alternate"; type="text/markdown"'
    );
    expect(config).toContain(
      '</pricing.md>; rel="alternate"; type="text/markdown"'
    );
    expect(config).toContain(
      '</agents.md>; rel="alternate"; type="text/markdown"'
    );
  });

  it("serves /.well-known/api-catalog as application/linkset+json on both site and docs", () => {
    const siteServer = config.slice(0, config.indexOf(docsServer));

    expect(siteServer).toContain("location = /.well-known/api-catalog");
    expect(siteServer).toContain('default_type "application/linkset+json";');
    expect(docsServer).toContain("location = /.well-known/api-catalog");
    expect(docsServer).toContain('default_type "application/linkset+json";');
  });

  it("quotes nginx map regex keys so directives parse cleanly", () => {
    expect(config).toContain("map $http_accept $docs_prefers_markdown {");
    expect(config).toContain(
      "map $docs_prefers_markdown:$uri $docs_md_candidate {"
    );
    expect(config).not.toMatch(/^\s*~[^"\n]*;/mu);
  });

  it("negotiates Accept: text/markdown on the docs server with try_files, Vary: Accept, and RSS charset/gzip", () => {
    expect(config).toContain("application/rss+xml");
    expect(docsServer).toContain("add_header Vary Accept always;");
    expect(docsServer).toContain("try_files $docs_root_try /index.html =404;");
    expect(docsServer).toContain(
      "try_files $docs_md_candidate $uri $uri/index.html $uri.html =404;"
    );
    expect(docsServer).toContain("location ~ \\.md$");
  });
});
