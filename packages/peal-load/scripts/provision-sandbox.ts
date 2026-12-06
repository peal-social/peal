// Provisions N synthetic accounts, workspaces, and full-permission API keys
// against Peal via real HTTP + Domain RPC endpoints (zero raw SQL).
// Designed for sandbox/local stages that run Mailpit (`mailCatcher: true`),
// e.g. via SSH port-forward to the sandbox operators' door:
//
//   ssh -fN -L 13000:127.0.0.1:13000 -L 13002:127.0.0.1:13002 sandbox-ssh.peal.social
//   bun scripts/provision-sandbox.ts [workspaces=20] [apiUrl=http://127.0.0.1:13000] [mailUrl=http://127.0.0.1:13002] [origin=https://sandbox.peal.social]
//
// Writes `.local/sandbox-targets.json` (git-ignored).
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";

const count = Number(process.argv[2] ?? "20");
const apiUrl = (process.argv[3] ?? "http://127.0.0.1:13000").replace(/\/+$/u, "");
const mailUrl = (process.argv[4] ?? "http://127.0.0.1:13002").replace(/\/+$/u, "");
const origin = (process.argv[5] ?? "https://sandbox.peal.social").replace(/\/+$/u, "");

const runId = Date.now().toString(36);
const email = `load-${runId}@example.test`;
const password = "SyntheticLoadTestPassword2026!";

const permissions = [
  "auditLog:read",
  "billing:read",
  "media:delete",
  "media:read",
  "media:upload",
  "member:read",
  "post:create",
  "post:delete",
  "post:read",
  "post:schedule",
  "post:update",
  "shortLink:read",
  "socialAccount:read",
  "webhook:manage",
  "webhook:read",
];

const cookieOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0] ?? "")
    .filter((pair) => pair !== "" && !pair.endsWith("="))
    .join("; ");

const postJson = async (route: string, body: unknown, headers: Record<string, string> = {}) =>
  await fetch(`${apiUrl}${route}`, {
    body: JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      origin,
      ...headers,
    },
    method: "POST",
  });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// 1. Sign up one synthetic owner account and confirm via Mailpit.
console.log(`Signing up synthetic owner ${email} against ${apiUrl}...`);
const signUp = await postJson("/api/auth/sign-up/email", {
  email,
  name: `Load Owner ${runId}`,
  password,
});
if (!signUp.ok) {
  throw new Error(`Sign-up failed: HTTP ${signUp.status} ${await signUp.text()}`);
}

let token: string | undefined;
for (let attempt = 0; attempt < 30 && token === undefined; attempt += 1) {
  const search = await fetch(
    `${mailUrl}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
  );
  if (search.ok) {
    const found = (await search.json()) as { messages?: readonly { ID: string }[] };
    const msg = found.messages?.[0];
    if (msg !== undefined) {
      const full = await fetch(`${mailUrl}/api/v1/message/${msg.ID}`);
      const detail = (await full.json()) as { Text?: string };
      token = /confirm-email\?token=([^\s"&>]+)/u.exec(String(detail.Text ?? ""))?.[1];
    }
  }
  if (token === undefined) await sleep(500);
}
if (token === undefined) {
  throw new Error("Never received confirmation token in Mailpit");
}

const confirm = await postJson("/api/auth/confirm-email", {
  token: decodeURIComponent(token),
});
if (!confirm.ok) {
  throw new Error(`Confirm failed: HTTP ${confirm.status} ${await confirm.text()}`);
}

const signIn = await postJson("/api/auth/sign-in/email", { email, password });
if (!signIn.ok) {
  throw new Error(`Sign-in failed: HTTP ${signIn.status} ${await signIn.text()}`);
}
const cookie = cookieOf(signIn);

// 2. Create N workspaces over Domain RPC NDJSON (`/api/rpc/access`) and issue an API key each.
const workspaces: { apiKey: string; cookie: string; workspaceId: string }[] = [];

for (let i = 0; i < count; i += 1) {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 16);
  const workspaceId = `ws_load_${runId}_${i}_${suffix.slice(0, 6)}`;
  const slug = `load-${runId}-${i}-${suffix.slice(0, 6)}`;

  const rpcPayload = `${JSON.stringify({
    _tag: "Request",
    headers: [],
    id: `${Date.now()}${i}`,
    payload: {
      consistency: "strong",
      input: { name: `Load Workspace ${runId} #${i}`, slug, workspaceId },
    },
    tag: "CreateWorkspace",
  })}\n`;

  const rpcResp = await fetch(`${apiUrl}/rpc/access`, {
    body: rpcPayload,
    headers: {
      "content-type": "application/ndjson",
      cookie,
      origin,
    },
    method: "POST",
  });
  const rpcText = await rpcResp.text();
  if (!rpcResp.ok || rpcText.includes('"Failure"') || rpcText.includes('"Defect"')) {
    throw new Error(`CreateWorkspace ${i} failed: HTTP ${rpcResp.status} ${rpcText}`);
  }

  const keyResp = await postJson(
    "/api/keys",
    { name: `load-key-${i}`, permissions },
    { cookie, "peal-workspace": workspaceId },
  );
  if (!keyResp.ok) {
    throw new Error(`POST /api/keys ${i} failed: HTTP ${keyResp.status} ${await keyResp.text()}`);
  }
  const keyBody = (await keyResp.json()) as { key?: string };
  if (typeof keyBody.key !== "string" || keyBody.key === "") {
    throw new Error(`POST /api/keys ${i} returned empty key`);
  }

  workspaces.push({ apiKey: keyBody.key, cookie, workspaceId });
  if ((i + 1) % 10 === 0 || i === count - 1) {
    console.log(`Provisioned ${i + 1}/${count} workspaces`);
  }
}

const outDir = path.join(import.meta.dirname, "..", ".local");
mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, "sandbox-targets.json");
await Bun.write(
  outPath,
  JSON.stringify(
    {
      apiBase: apiUrl,
      docsBase: "https://sandbox-docs.peal.social",
      shortLinkBase: `${apiUrl}/l`,
      siteBase: "https://sandbox-site.peal.social",
      workspaces,
    },
    null,
    2,
  ),
);
console.log(`Wrote ${workspaces.length} workspaces to ${outPath}`);
