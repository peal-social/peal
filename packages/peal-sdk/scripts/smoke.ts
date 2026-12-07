// Installs the packed SDK in a new project outside the workspace, as an app
// installs it from npm, and imports it with Node.js: inside the workspace
// the SDK is source that the test runner compiles, which hides what an
// installed package does. The release workflow runs it on the tarball it
// publishes, before publishing it.
//
//   bun scripts/smoke.ts <peal-social-sdk-x.y.z.tgz>
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const tarball = path.resolve(process.argv[2] ?? "");

if (!tarball.endsWith(".tgz")) {
  throw new Error("Usage: bun scripts/smoke.ts <peal-social-sdk-x.y.z.tgz>");
}

const project = mkdtempSync(path.join(tmpdir(), "peal-sdk-smoke-"));

try {
  writeFileSync(
    path.join(project, "package.json"),
    `${JSON.stringify({ private: true, type: "module" })}\n`
  );
  execFileSync("npm", ["install", "--no-audit", "--no-fund", tarball], {
    cwd: project,
    stdio: "inherit",
  });
  writeFileSync(
    path.join(project, "smoke.js"),
    [
      'import { MediaWaitError, createPeal, defaultBaseUrl, postsCreate, waitForMedia } from "@peal-social/sdk";',
      'const client = createPeal({ apiKey: "peal_synthetic_smoke" });',
      'if (typeof postsCreate !== "function") throw new Error("postsCreate is missing");',
      'if (typeof waitForMedia !== "function") throw new Error("waitForMedia is missing");',
      'if (typeof MediaWaitError !== "function") throw new Error("MediaWaitError is missing");',
      'if (client.getConfig().baseUrl !== defaultBaseUrl) throw new Error("baseUrl");',
      'console.log("@peal-social/sdk imports under Node.js", process.version);',
      "",
    ].join("\n")
  );
  execFileSync("node", ["smoke.js"], { cwd: project, stdio: "inherit" });
} finally {
  rmSync(project, { force: true, recursive: true });
}
