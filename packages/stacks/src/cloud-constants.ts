import * as Array from "effect/Array";

export const PEAL_CLOUD_PRIMARY_OBJECT_NAME = "peal-primary";
export const PEAL_CLOUD_BACKUP_OBJECT_NAME = "peal-backup";
export const PEAL_CLOUD_JURISDICTION = "eu" as const;
export const PEAL_CLOUD_LOCATION_HINT = "weur" as const;
export const PEAL_SERVER_CONTAINER_KEY = "PealServerContainer";
export const PEAL_BACKUP_CONTAINER_KEY = "PealBackupContainer";
export const PEAL_SERVER_PORT = 3001;
export const PRIMARY_INACTIVITY_TIMEOUT_MS = 21_600_000;
export const PRIMARY_KEEPALIVE_ALARM_INTERVAL_MS = 60_000;
export const PRIMARY_BOOT_GRACE_MS = 180_000;
export const PRIMARY_LIVENESS_FAILURE_THRESHOLD = 3;
export const PRIMARY_ROLLOUT_GRACE_TIMEOUT_MS = 45_000;
export const PRIMARY_PORT_READY_ATTEMPTS = 60;
export const PRIMARY_PORT_READY_DELAY_MS = 400;
export const BACKUP_INACTIVITY_TIMEOUT_MS = 900_000;
export const BACKUP_BOOT_INSPECT_ATTEMPTS = 30;
export const BACKUP_BOOT_INSPECT_DELAY_MS = 500;
export const BACKUP_INSTANCE_TYPE = "basic" as const;
export const KEEPALIVE_CRON_EXPRESSION = "*/5 * * * *";
export const BACKUP_CRON_EXPRESSION = "0 */6 * * *";
export const CONTAINER_ENV_CHUNK_MAX_BYTES = 4_000;
export const SERVER_ENV_CHUNK_SLOTS = 4;
export const BACKUP_ENV_CHUNK_SLOTS = 2;

export const SERVER_ENV_CHUNK_KEYS = [
  "PEAL_SERVER_CONTAINER_ENV_0",
  "PEAL_SERVER_CONTAINER_ENV_1",
  "PEAL_SERVER_CONTAINER_ENV_2",
  "PEAL_SERVER_CONTAINER_ENV_3",
] as const;

export const BACKUP_ENV_CHUNK_KEYS = [
  "PEAL_BACKUP_CONTAINER_ENV_0",
  "PEAL_BACKUP_CONTAINER_ENV_1",
] as const;

export const ALLOWED_APP_INSTANCE_TYPES = [
  "standard-1",
  "standard-2",
  "standard-3",
  "standard-4",
] as const;

export type AppContainerInstanceType = (typeof ALLOWED_APP_INSTANCE_TYPES)[number];

export const DEFAULT_APP_INSTANCE_TYPE: AppContainerInstanceType = "standard-1";

const DB_RTT_WARMUP_QUERIES = 20;
const DB_RTT_SAMPLE_QUERIES = 500;

export const DB_RTT_BENCHMARK_SCRIPT = [
  "const url = process.env.DATABASE_URL;",
  'if (!url) { console.error("DATABASE_URL is not set"); process.exit(1); }',
  "let containerColo = null;",
  "let containerLoc = null;",
  "try {",
  '  const traceRes = await fetch("https://1.1.1.1/cdn-cgi/trace", { signal: AbortSignal.timeout(3000) });',
  "  if (traceRes.ok) {",
  "    const txt = await traceRes.text();",
  "    const coloMatch = /^colo=(.+)$/m.exec(txt);",
  "    const locMatch = /^loc=(.+)$/m.exec(txt);",
  "    containerColo = coloMatch ? coloMatch[1].trim() : null;",
  "    containerLoc = locMatch ? locMatch[1].trim() : null;",
  "  }",
  "} catch {}",
  "const sql = new Bun.SQL({ url, max: 1 });",
  "try {",
  `  for (let i = 0; i < ${String(DB_RTT_WARMUP_QUERIES)}; i += 1) { await sql\`SELECT 1\`; }`,
  "  const samples = [];",
  `  for (let i = 0; i < ${String(DB_RTT_SAMPLE_QUERIES)}; i += 1) {`,
  "    const t0 = performance.now();",
  "    await sql`SELECT 1`;",
  "    samples.push(performance.now() - t0);",
  "  }",
  "  samples.sort((a, b) => a - b);",
  "  const pct = (p) => Number(samples[Math.min(samples.length - 1, Math.ceil((p / 100) * samples.length) - 1)].toFixed(3));",
  "  const max = Number(samples[samples.length - 1].toFixed(3));",
  "  console.log(JSON.stringify({ containerColo, containerLoc, n: samples.length, p50: pct(50), p95: pct(95), p99: pct(99), max }));",
  "} finally {",
  "  await sql.close();",
  "}",
].join("\n");

const ALLOWED_APP_INSTANCE_TYPE_SET: ReadonlySet<string> = new Set(ALLOWED_APP_INSTANCE_TYPES);

export const isAllowedAppInstanceType = (value: string): value is AppContainerInstanceType =>
  ALLOWED_APP_INSTANCE_TYPE_SET.has(value);

/**
 * Splits a UTF-8 string into at most `slots` chunks, each strictly `<= maxBytesPerChunk`
 * UTF-8 bytes so every individual Cloudflare Worker `secret_text` binding stays safely
 * below Cloudflare's 5 KB per-variable limit.
 */
export const splitUtf8IntoChunks = (input: {
  readonly maxBytesPerChunk: number;
  readonly slots: number;
  readonly value: string;
}): readonly string[] => {
  const encoder = new TextEncoder();
  const totalBytes = encoder.encode(input.value).byteLength;
  const maxTotalBytes = input.slots * input.maxBytesPerChunk;

  if (totalBytes > maxTotalBytes) {
    throw new Error(
      `Container environment payload (${String(totalBytes)} bytes) exceeds ${String(input.slots)} x ${String(input.maxBytesPerChunk)} byte chunk budget.`,
    );
  }

  const chunks: string[] = [];
  let current = "";
  let currentBytes = 0;

  for (const codePoint of input.value) {
    const pieceBytes = encoder.encode(codePoint).byteLength;

    if (currentBytes + pieceBytes > input.maxBytesPerChunk) {
      chunks.push(current);
      current = codePoint;
      currentBytes = pieceBytes;
    } else {
      current += codePoint;
      currentBytes += pieceBytes;
    }
  }

  if (current.length > 0 || Array.isReadonlyArrayEmpty(chunks)) {
    chunks.push(current);
  }

  if (chunks.length > input.slots) {
    throw new Error(
      `Container environment payload required ${String(chunks.length)} chunks (limit: ${String(input.slots)}).`,
    );
  }

  while (chunks.length < input.slots) {
    chunks.push("");
  }

  return chunks;
};

/**
 * Reassembles chunked secret strings (ignoring empty trailing padding slots).
 */
export const assembleContainerEnvironmentJson = (chunks: readonly (string | undefined)[]): string =>
  chunks.map((chunk) => chunk ?? "").join("");

/**
 * Computes a lowercase hex SHA-256 digest using Web Crypto (`crypto.subtle`).
 */
export const sha256Hex = async (value: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  const bytes = new Uint8Array(digest);
  let hex = "";

  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, "0");
  }

  return hex;
};

/**
 * Compares two tokens in constant time by hashing both to fixed-length SHA-256
 * digests and XOR-folding every byte so neither value nor length leaks via timing.
 */
export const constantTimeTokenEquals = async (input: {
  readonly expected: string;
  readonly provided: string;
}): Promise<boolean> => {
  if (input.expected.length === 0 || input.provided.length === 0) {
    return false;
  }

  const encoder = new TextEncoder();
  const [expectedHash, providedHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(input.expected)),
    crypto.subtle.digest("SHA-256", encoder.encode(input.provided)),
  ]);
  const expectedBytes = new Uint8Array(expectedHash);
  const providedBytes = new Uint8Array(providedHash);

  let difference = 0;

  for (let index = 0; index < expectedBytes.length; index += 1) {
    difference |= (expectedBytes[index] ?? 0) ^ (providedBytes[index] ?? 0);
  }

  return difference === 0;
};
