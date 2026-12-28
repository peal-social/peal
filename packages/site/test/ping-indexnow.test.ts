import { describe, expect, it } from "bun:test";
import path from "node:path";

import {
  buildIndexNowPayload,
  extractSitemapUrls,
  INDEXNOW_ENDPOINT,
  INDEXNOW_HOST,
  INDEXNOW_KEY,
  INDEXNOW_KEY_PATH,
} from "../src/lib/indexnow.ts";

describe("IndexNow configuration and payload builder", () => {
  it("ships a matching public key verification file under packages/site/public", async () => {
    const publicKeyFile = path.join(
      import.meta.dirname,
      "..",
      "public",
      `${INDEXNOW_KEY}.txt`
    );

    const rawContent = await Bun.file(publicKeyFile).text();
    const content = rawContent.trim();

    expect(INDEXNOW_KEY_PATH).toBe(`/${INDEXNOW_KEY}.txt`);
    expect(INDEXNOW_ENDPOINT).toBe("https://api.indexnow.org/indexnow");
    expect(content).toBe(INDEXNOW_KEY);
  });

  it("extracts, decodes, and deduplicates <loc> entries from sitemap XML", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://peal.social/</loc></url>
  <url><loc>https://peal.social/pricing</loc></url>
  <url><loc>https://peal.social/pricing</loc></url>
  <url><loc>https://peal.social/docs?a=1&amp;b=2</loc></url>
  <url><loc>https://peal.social/docs?raw=&amp;lt;tag&amp;gt;</loc></url>
</urlset>`;

    expect(extractSitemapUrls(xml)).toStrictEqual([
      "https://peal.social/",
      "https://peal.social/pricing",
      "https://peal.social/docs?a=1&b=2",
      "https://peal.social/docs?raw=&lt;tag&gt;",
    ]);
  });

  it("builds a valid production payload and rejects non-production hosts or cross-origin URLs", () => {
    const payload = buildIndexNowPayload({
      baseUrl: "https://peal.social",
      urls: [
        "https://peal.social/",
        "https://peal.social/docs",
        "https://peal.social/docs",
      ],
    });

    expect(payload).toStrictEqual({
      host: INDEXNOW_HOST,
      key: INDEXNOW_KEY,
      keyLocation: `https://peal.social/${INDEXNOW_KEY}.txt`,
      urlList: ["https://peal.social/", "https://peal.social/docs"],
    });

    expect(() =>
      buildIndexNowPayload({
        baseUrl: "https://staging.peal.social",
        urls: ["https://staging.peal.social/"],
      })
    ).toThrow(/restricted to https:\/\/peal\.social/u);

    expect(() =>
      buildIndexNowPayload({
        baseUrl: "https://peal.social",
        urls: ["https://docs.peal.social/"],
      })
    ).toThrow(/cross-origin/u);

    expect(() =>
      buildIndexNowPayload({
        baseUrl: "https://peal.social",
        urls: [],
      })
    ).toThrow(/zero URLs/u);
  });
});
