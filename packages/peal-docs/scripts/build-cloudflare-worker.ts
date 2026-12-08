// Builds `packages/peal-docs` for Cloudflare Workers (SSR assistant mode),
// appends Peal's security headers to `dist/client/_headers`, and emits
// `dist/server/peal-worker.mjs` wrapping Blume's generated `blume-worker.mjs`
// with security headers and host-config path blocking.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const docsDir = path.join(import.meta.dirname, "..");
const blumeBin = path.join(docsDir, "node_modules", ".bin", "blume");

const build = Bun.spawnSync([blumeBin, "build"], {
  cwd: docsDir,
  env: {
    ...process.env,
    DOCS_DEPLOY_TARGET: "cloudflare",
  },
  stderr: "inherit",
  stdout: "inherit",
});

if (build.exitCode !== 0) {
  process.exit(build.exitCode);
}

const headersPath = path.join(docsDir, "dist", "client", "_headers");

const securityBlock = [
  "/*",
  "  X-Content-Type-Options: nosniff",
  "  Referrer-Policy: strict-origin-when-cross-origin",
  "  Strict-Transport-Security: max-age=63072000; includeSubDomains",
  "",
].join("\n");

if (existsSync(headersPath)) {
  const existing = readFileSync(headersPath, "utf-8");

  if (!existing.includes("Strict-Transport-Security:")) {
    writeFileSync(headersPath, `${existing.trimEnd()}\n\n${securityBlock}`);
  }
} else {
  writeFileSync(headersPath, securityBlock);
}

const serverDir = path.join(docsDir, "dist", "server");
const blumeWorkerPath = path.join(serverDir, "blume-worker.mjs");

if (existsSync(blumeWorkerPath)) {
  const wrapperSource = `import blumeWorker from "./blume-worker.mjs";

const blockedPaths = new Set([
  "/_headers",
  "/_redirects",
  "/vercel.json",
  "/blume-redirects.json",
]);

const securityHeaders = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
};

const stamp = (response) => {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(securityHeaders)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};

export default {
  async fetch(request, env, ctx) {
    const pathname = new URL(request.url).pathname;
    if (blockedPaths.has(pathname)) {
      return stamp(new Response("Not found\\n", { status: 404 }));
    }
    const response = await blumeWorker.fetch(request, env, ctx);
    return stamp(response);
  },
};
`;

  writeFileSync(path.join(serverDir, "peal-worker.mjs"), wrapperSource);
}
