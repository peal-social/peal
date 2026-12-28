// Submits every canonical URL from Peal's production sitemap to IndexNow
// (Bing, ChatGPT Search, Copilot, Yandex, Naver, Seznam, and Yep).
//
// Usage:
//   bun packages/site/scripts/ping-indexnow.ts [--base-url https://peal.social] [--sitemap-file <path>] [--dry-run]
import {
  parseStrictFlags,
  readBooleanFlag,
  readStringFlag,
} from "@peal/utils/cli";

import {
  buildIndexNowPayload,
  extractSitemapUrls,
  INDEXNOW_ENDPOINT,
  INDEXNOW_KEY,
  INDEXNOW_KEY_PATH,
} from "../src/lib/indexnow.ts";

const DEFAULT_BASE_URL = "https://peal.social";
const REQUEST_TIMEOUT_MS = 15_000;

interface PingIndexNowOptions {
  readonly baseUrl: string;
  readonly dryRun: boolean;
  readonly sitemapFile?: string;
}

const fetchText = async (url: string): Promise<string> => {
  const response = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(
      `GET ${url} failed with HTTP ${String(response.status)} ${response.statusText}`
    );
  }

  return await response.text();
};

const loadSitemapUrls = async (
  baseUrl: string,
  sitemapFile?: string
): Promise<readonly string[]> => {
  if (sitemapFile !== undefined) {
    return extractSitemapUrls(await Bun.file(sitemapFile).text());
  }

  const indexXml = await fetchText(`${baseUrl}/sitemap-index.xml`);
  const childSitemaps = extractSitemapUrls(indexXml);

  if (childSitemaps.length === 0) {
    return extractSitemapUrls(await fetchText(`${baseUrl}/sitemap-0.xml`));
  }

  const childXmls = await Promise.all(
    childSitemaps.map(async (childUrl) => await fetchText(childUrl))
  );

  return childXmls.flatMap((xml) => extractSitemapUrls(xml));
};

const verifyPublicKeyFile = async (baseUrl: string): Promise<void> => {
  const keyUrl = `${baseUrl}${INDEXNOW_KEY_PATH}`;
  const rawContent = await fetchText(keyUrl);
  const content = rawContent.trim();

  if (content !== INDEXNOW_KEY) {
    throw new Error(
      `IndexNow key verification failed at ${keyUrl}: unexpected file contents.`
    );
  }
};

const parseCliArgs = (argv: readonly string[]): PingIndexNowOptions => {
  const flags = parseStrictFlags(argv, {
    "base-url": { type: "string" },
    "dry-run": { type: "boolean" },
    "sitemap-file": { type: "string" },
  });

  const baseUrl = (readStringFlag(flags, "base-url") ?? DEFAULT_BASE_URL)
    .trim()
    .replace(/\/+$/u, "");

  const sitemapFile = readStringFlag(flags, "sitemap-file");
  const dryRun = readBooleanFlag(flags, "dry-run");

  return sitemapFile === undefined
    ? { baseUrl, dryRun }
    : { baseUrl, dryRun, sitemapFile };
};

const runPingIndexNow = async (options: PingIndexNowOptions): Promise<void> => {
  const urls = await loadSitemapUrls(options.baseUrl, options.sitemapFile);

  const payload = buildIndexNowPayload({
    baseUrl: options.baseUrl,
    urls,
  });

  if (options.dryRun) {
    process.stdout.write(
      `[indexnow] DRY RUN: ready to submit ${String(payload.urlList.length)} URL(s) for ${payload.host} (keyLocation=${payload.keyLocation}).\n`
    );

    return;
  }

  await verifyPublicKeyFile(options.baseUrl);

  const response = await fetch(INDEXNOW_ENDPOINT, {
    body: JSON.stringify(payload),
    headers: {
      "Content-Type": "application/json; charset=utf-8",
    },
    method: "POST",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (response.status !== 200 && response.status !== 202) {
    const rawBody = await response.text();
    const body = rawBody.slice(0, 300);

    throw new Error(
      `IndexNow submission failed with HTTP ${String(response.status)}: ${body}`
    );
  }

  process.stdout.write(
    `[indexnow] OK: submitted ${String(payload.urlList.length)} URL(s) for ${payload.host} (HTTP ${String(response.status)}).\n`
  );
};

if (import.meta.main) {
  const options = parseCliArgs(process.argv.slice(2));

  await runPingIndexNow(options);
}
