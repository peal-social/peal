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
      'import { createHmac, randomBytes } from "node:crypto";',
      'import { MediaWaitError, PealApiError, WebhookVerificationError, UploadMediaError, apiVersion, collectAll, createPeal, defaultBaseUrl, paginate, paginatePages, sdkVersion, signWebhook, uploadMedia, verifyWebhook, waitForMedia } from "@peal-social/sdk";',
      "const sent = [];",
      "const fetch = async (request) => { sent.push(request); return Response.json({}); };",
      'const peal = createPeal({ apiKey: "peal_synthetic_smoke", fetch, workspace: "synthetic-workspace" });',
      'await peal.posts.create({ body: { content: { parts: [{ text: "synthetic" }] }, targets: [] } });',
      "const [request] = sent;",
      'if (request === undefined || !request.url.startsWith(defaultBaseUrl + "/api/v1/posts")) throw new Error("posts.create was not sent to the default base URL");',
      'if (request.method !== "POST") throw new Error("method");',
      'if (request.headers.get("authorization") !== "Bearer peal_synthetic_smoke") throw new Error("authorization");',
      'if (request.headers.get("peal-workspace") !== "synthetic-workspace") throw new Error("peal-workspace");',
      'if (!/^[0-9a-f-]{36}$/.test(request.headers.get("idempotency-key") ?? "")) throw new Error("idempotency-key");',
      'if (request.headers.get("peal-version") !== apiVersion || request.headers.get("peal-sdk") !== "typescript/" + sdkVersion) throw new Error("peal-version or peal-sdk");',
      // A PUT gets a key of its own, as a POST does.
      'await peal.tags.replace({ body: { colour: "teal", name: "synthetic" }, path: { tagId: "tag_smoke" } });',
      'if (sent[1]?.method !== "PUT" || !/^[0-9a-f-]{36}$/.test(sent[1].headers.get("idempotency-key") ?? "") || sent[1].headers.get("idempotency-key") === request.headers.get("idempotency-key")) throw new Error("a PUT got no idempotency-key of its own");',
      // A rate limit that says when is waited out and the call sent again.
      'const answers = [new Response(null, { status: 429, headers: { "retry-after": "0" } }), Response.json({ id: "ws_smoke" })];',
      "let limitedCalls = 0;",
      'const limited = createPeal({ apiKey: "peal_synthetic_smoke", fetch: async () => answers[limitedCalls++] ?? Response.json({}) });',
      "const afterLimit = await limited.workspace.get();",
      'if (limitedCalls !== 2 || afterLimit.data?.id !== "ws_smoke") throw new Error("a 429 with retry-after was not sent again");',
      // An error answer is a PealApiError, the class the package exports.
      'const missing = createPeal({ apiKey: "peal_synthetic_smoke", fetch: async () => Response.json({ _tag: "PostNotFound", code: "post_not_found", message: "No post.", requestId: "req_smoke" }, { status: 404 }) });',
      'const notFound = await missing.posts.get({ path: { postId: "p_smoke" } });',
      'if (!(notFound.error instanceof PealApiError) || notFound.error.httpStatus !== 404) throw new Error("a 404 did not give a PealApiError");',
      // With no key, the client is made and each call fails before sending.
      "let keylessCalls = 0;",
      'const keyless = await createPeal({ apiKey: "", fetch: async () => { keylessCalls += 1; return Response.json({}); } }).workspace.get();',
      'if (!(keyless.error instanceof Error) || keylessCalls !== 0) throw new Error("a call without a key was sent");',
      'if (typeof paginate !== "function") throw new Error("paginate is missing");',
      'if (typeof paginatePages !== "function") throw new Error("paginatePages is missing");',
      'if (typeof collectAll !== "function") throw new Error("collectAll is missing");',
      'if (typeof signWebhook !== "function") throw new Error("signWebhook is missing");',
      'if (typeof uploadMedia !== "function") throw new Error("uploadMedia is missing");',
      'if (typeof UploadMediaError !== "function") throw new Error("UploadMediaError is missing");',
      'if (typeof waitForMedia !== "function") throw new Error("waitForMedia is missing");',
      'if (typeof MediaWaitError !== "function") throw new Error("MediaWaitError is missing");',
      // A delivery signed with node:crypto, verified with Node.js's Web Crypto.
      'const secret = "whsec_" + randomBytes(32).toString("base64");',
      'const body = JSON.stringify({ id: "evt_smoke", type: "webhook.test", timestamp: new Date().toISOString(), version: 1, workspaceExternalId: null, data: { workspaceId: "ws_smoke", endpointId: "ep_smoke" } });',
      "const timestamp = Math.floor(Date.now() / 1000).toString();",
      'const mac = createHmac("sha256", Buffer.from(secret.slice("whsec_".length), "base64")).update("evt_smoke." + timestamp + "." + body).digest("base64");',
      'const headers = { "webhook-id": "evt_smoke", "webhook-timestamp": timestamp, "webhook-signature": "v1," + mac };',
      "const event = await verifyWebhook({ secret, body: new TextEncoder().encode(body), headers });",
      'if (event.id !== "evt_smoke" || event.data.workspaceId !== "ws_smoke") throw new Error("verifyWebhook did not read the event");',
      'const refused = await verifyWebhook({ secret, body: body + " ", headers }).then(() => "accepted", (error) => error instanceof WebhookVerificationError ? error.code : "other");',
      'if (refused !== "invalid_signature") throw new Error("verifyWebhook accepted a changed body: " + refused);',
      // A test delivery signed by the SDK itself verifies too.
      'const testHeaders = await signWebhook({ secret, body, id: "evt_smoke", timestamp: new Date(Number(timestamp) * 1000) });',
      'if (testHeaders["webhook-signature"] !== headers["webhook-signature"]) throw new Error("signWebhook signed differently from node:crypto");',
      'if ((await verifyWebhook({ secret, body, headers: testHeaders })).id !== "evt_smoke") throw new Error("verifyWebhook refused what signWebhook signed");',
      'console.log("@peal-social/sdk imports under Node.js", process.version);',
      "",
    ].join("\n")
  );
  execFileSync("node", ["smoke.js"], { cwd: project, stdio: "inherit" });
} finally {
  rmSync(project, { force: true, recursive: true });
}
