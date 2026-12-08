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
      'import { MediaWaitError, createPeal, defaultBaseUrl, paginate, waitForMedia } from "@peal-social/sdk";',
      "const sent = [];",
      "const fetch = async (request) => { sent.push(request); return Response.json({}); };",
      'const peal = createPeal({ apiKey: "peal_synthetic_smoke", fetch, workspace: "synthetic-workspace" });',
      'await peal.posts.create({ body: { content: { parts: [{ text: "synthetic" }] }, targets: [] } });',
      "const [request] = sent;",
      'if (request === undefined || !request.url.startsWith(defaultBaseUrl + "/api/v1/posts")) throw new Error("posts.create was not sent to the default base URL");',
      'if (request.method !== "POST") throw new Error("method");',
      'if (request.headers.get("authorization") !== "Bearer peal_synthetic_smoke") throw new Error("authorization");',
      'if (request.headers.get("peal-workspace") !== "synthetic-workspace") throw new Error("peal-workspace");',
      'if (typeof paginate !== "function") throw new Error("paginate is missing");',
      'if (typeof waitForMedia !== "function") throw new Error("waitForMedia is missing");',
      'if (typeof MediaWaitError !== "function") throw new Error("MediaWaitError is missing");',
      'console.log("@peal-social/sdk imports under Node.js", process.version);',
      "",
    ].join("\n")
  );
  execFileSync("node", ["smoke.js"], { cwd: project, stdio: "inherit" });
} finally {
  rmSync(project, { force: true, recursive: true });
}
