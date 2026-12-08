// Builds `packages/peal-blog` for Cloudflare Workers (EmDash on D1 + R2 + KV),
// appends Peal's security headers to `dist/client/_headers`, and emits
// `dist/server/peal-worker.mjs` wrapping Astro's generated `entry.mjs` with
// raw-path refusal, defense-in-depth Access checks, and security headers.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const blogDir = path.join(import.meta.dirname, "..");
const astroBin = path.join(blogDir, "node_modules", ".bin", "astro");

const build = Bun.spawnSync([astroBin, "build"], {
  cwd: blogDir,
  env: {
    ...process.env,
    ASTRO_TELEMETRY_DISABLED: "1",
    BLOG_DEPLOY_TARGET: "cloudflare",
  },
  stderr: "inherit",
  stdout: "inherit",
});

if (build.exitCode !== 0) {
  process.exit(build.exitCode);
}

const headersPath = path.join(blogDir, "dist", "client", "_headers");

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

const serverDir = path.join(blogDir, "dist", "server");
const entryPath = path.join(serverDir, "entry.mjs");

if (!existsSync(entryPath)) {
  console.error(`Expected Astro Cloudflare entry at ${entryPath}`);
  process.exit(1);
}

const wrapperSource = `import astroWorker from "./entry.mjs";
import { wrapBlogFetch } from "../../src/cloudflare-worker.ts";

export default {
  ...astroWorker,
  fetch: wrapBlogFetch((request, env, ctx) => astroWorker.fetch(request, env, ctx)),
};
`;

writeFileSync(path.join(serverDir, "peal-worker.mjs"), wrapperSource);
