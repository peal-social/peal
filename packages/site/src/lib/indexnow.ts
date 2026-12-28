export const INDEXNOW_KEY = "90eaf6eafdabf64aea08905cd90f1aee";
export const INDEXNOW_KEY_PATH = `/${INDEXNOW_KEY}.txt`;
export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
export const INDEXNOW_HOST = "peal.social";
const INDEXNOW_MAX_URLS_PER_BATCH = 10_000;

interface IndexNowPayload {
  readonly host: string;
  readonly key: string;
  readonly keyLocation: string;
  readonly urlList: readonly string[];
}

const SITEMAP_LOC_RE = /<loc>\s*(?<url>[^<\s][^<]*?)\s*<\/loc>/giu;

const XML_ENTITY_MAP: ReadonlyMap<string, string> = new Map([
  ["&amp;", "&"],
  ["&apos;", "'"],
  ["&gt;", ">"],
  ["&lt;", "<"],
  ["&quot;", '"'],
]);

const XML_ENTITY_RE = /&(?:amp|apos|gt|lt|quot);/gu;

const decodeXmlEntities = (value: string): string =>
  value.replaceAll(
    XML_ENTITY_RE,
    (entity) => XML_ENTITY_MAP.get(entity) ?? entity
  );

export const extractSitemapUrls = (xml: string): readonly string[] => {
  const seen = new Set<string>();
  const urls: string[] = [];

  for (const match of xml.matchAll(SITEMAP_LOC_RE)) {
    const raw = match.groups?.["url"];

    if (raw === undefined) {
      continue;
    }

    const decoded = decodeXmlEntities(raw.trim());

    if (decoded.length > 0 && !seen.has(decoded)) {
      seen.add(decoded);
      urls.push(decoded);
    }
  }

  return urls;
};

export const buildIndexNowPayload = (options: {
  readonly baseUrl: string;
  readonly key?: string;
  readonly urls: readonly string[];
}): IndexNowPayload => {
  const parsedBase = new URL(options.baseUrl);

  if (
    parsedBase.protocol !== "https:" ||
    parsedBase.hostname.toLowerCase() !== INDEXNOW_HOST
  ) {
    throw new Error(
      `IndexNow submissions are restricted to https://${INDEXNOW_HOST} (got ${options.baseUrl}).`
    );
  }

  const key = options.key ?? INDEXNOW_KEY;

  if (!/^[a-zA-Z0-9-]{8,128}$/u.test(key)) {
    throw new Error("IndexNow key must be 8-128 alphanumeric or hyphen chars.");
  }

  const uniqueUrls: string[] = [];
  const seen = new Set<string>();

  for (const rawUrl of options.urls) {
    const parsed = new URL(rawUrl);

    if (parsed.origin !== parsedBase.origin) {
      throw new Error(
        `Refusing to submit cross-origin URL to IndexNow: ${rawUrl}`
      );
    }

    const normalized = parsed.toString();

    if (!seen.has(normalized)) {
      seen.add(normalized);
      uniqueUrls.push(normalized);
    }
  }

  if (uniqueUrls.length === 0) {
    throw new Error("Cannot build IndexNow payload with zero URLs.");
  }

  if (uniqueUrls.length > INDEXNOW_MAX_URLS_PER_BATCH) {
    throw new Error(
      `IndexNow payload exceeds ${String(INDEXNOW_MAX_URLS_PER_BATCH)} URLs per batch (got ${String(uniqueUrls.length)}).`
    );
  }

  return {
    host: INDEXNOW_HOST,
    key,
    keyLocation: `${parsedBase.origin}/${key}.txt`,
    urlList: uniqueUrls,
  };
};
