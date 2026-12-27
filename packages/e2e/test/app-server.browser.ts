// The built web app in Chromium against the real server process, on one origin as when self-hosted.
// It covers what the in-process flows cannot: `main.ts`, the served bundle, real cookies and files.
import { afterAll, beforeAll, expect, it } from "bun:test";
import path from "node:path";

import type { Browser } from "playwright-core";
import { chromium } from "playwright-core";

const repoRoot = path.resolve(import.meta.dirname, "../../..");
const START_DEADLINE_MS = 30_000;

/** A 1 by 1 pixel PNG. */
const picture = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

const findFreePort = async (): Promise<number> => {
  const probe = Bun.serve({ fetch: () => new Response(), port: 0 });
  const { port } = probe;
  await probe.stop(true);

  if (port === undefined) {
    throw new Error("No free port");
  }

  return port;
};

const isHealthy = async (origin: string): Promise<boolean> => {
  try {
    const { ok } = await fetch(`${origin}/healthz`);

    return ok;
  } catch {
    return false;
  }
};

const startServer = async () => {
  const port = await findFreePort();
  const origin = `http://127.0.0.1:${String(port)}`;

  const child = Bun.spawn([process.execPath, "packages/server/src/main.ts"], {
    cwd: repoRoot,
    // Only these: a developer's own settings must not reach the server.
    env: {
      HOST: "127.0.0.1",
      PATH: process.env["PATH"] ?? "",
      PEAL_API_URL: origin,
      PEAL_APP_DIST_DIR: path.join(repoRoot, "packages/app/dist"),
      PEAL_APP_URL: origin,
      PORT: String(port),
    },
    stderr: "inherit",
    stdout: "ignore",
  });

  const deadline = performance.now() + START_DEADLINE_MS;

  const waitUntilHealthy = async (): Promise<void> => {
    if (child.exitCode !== null || performance.now() > deadline) {
      child.kill();
      throw new Error("The server did not start");
    }

    if (await isHealthy(origin)) {
      return;
    }

    await Bun.sleep(100);
    await waitUntilHealthy();
  };

  await waitUntilHealthy();

  return { child, origin };
};

let browser: Browser;
let server: Awaited<ReturnType<typeof startServer>>;

beforeAll(async () => {
  [server, browser] = await Promise.all([startServer(), chromium.launch()]);
}, 60_000);

afterAll(async () => {
  await browser.close();
  server.child.kill();
  await server.child.exited;
});

it("signs up, uploads a picture and schedules a post that is still there after a reload", async () => {
  const page = await browser.newPage({ baseURL: server.origin });
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") {
      problems.push(message.text());
    }
  });
  page.on("response", (response) => {
    if (response.status() >= 400) {
      problems.push(`${String(response.status())} ${response.url()}`);
    }
  });

  await page.goto("/signup");
  await page.getByLabel("Full name").fill("Ada Moreau");
  await page.getByLabel("Email").fill("ada@peal.example");
  await page.getByLabel("Password").fill("CorrectHorseBatteryStaple123!");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "Continue as a creator" }).click();
  await page.getByRole("heading", { level: 1, name: "Overview" }).waitFor();

  // Connecting for real needs the platform, so the account is recorded with the browser's session.
  const connected = await page.evaluate(`(async () => {
    const session = await (await fetch("/api/session")).text();
    const workspaceId = /ws_[a-z0-9]+/u.exec(session)[0];
    const response = await fetch("/v1/ConnectSocialAccount", {
      body: JSON.stringify({ input: {
        displayName: "Ada on Bluesky",
        externalAccountId: "did:plc:synthetic",
        handle: "@ada.peal.example",
        loginKind: null,
        platform: "bluesky",
        socialAccountId: "soc_browser",
        tokenExpiresAt: null,
        vaultRef: "vault:soc_browser",
        workspaceId,
      } }),
      headers: { "content-type": "application/json", "x-peal-workspace-id": workspaceId },
      method: "POST",
    });
    return response.status;
  })()`);

  expect(connected).toBe(200);

  await page.getByRole("link", { name: "Media" }).click();
  await page.getByRole("button", { name: "Upload media" }).first().click();
  const upload = page.getByRole("dialog", { name: "Upload media" });
  await upload.locator('input[type="file"]').setInputFiles({
    buffer: picture,
    mimeType: "image/png",
    name: "launch.png",
  });
  await upload.getByRole("button", { exact: true, name: "Upload" }).click();
  await page.getByRole("heading", { name: "launch.png" }).waitFor();

  // The app reads the account and the picture back from the server.
  await page.reload();
  await page.getByRole("heading", { name: "launch.png" }).waitFor();
  await page.getByRole("link", { name: "Overview" }).click();
  await page.getByText("Ada on Bluesky").first().waitFor();

  await page.getByRole("link", { name: "Publish" }).click();
  await page.getByRole("button", { name: "New post" }).first().click();
  const composer = page.getByRole("dialog", { name: "New post" });
  await composer.getByLabel("Title").fill("Launch day");
  await composer.getByLabel("Post copy").fill("Written in a real browser");
  await composer.getByRole("button", { name: /launch\.png/u }).click();
  await composer.getByRole("button", { exact: true, name: "Schedule" }).click();
  await composer.waitFor({ state: "hidden" });

  await page.reload();
  const row = page.getByRole("article").filter({ hasText: "Launch day" });
  await row.getByText("Scheduled", { exact: true }).waitFor();
  await row.getByRole("button", { exact: true, name: "Launch day" }).click();
  const saved = page.getByRole("dialog", { name: "Edit post" });
  await saved
    .getByRole("button", { name: /launch\.png.*Attached/u, pressed: true })
    .waitFor();
  expect(await saved.getByLabel("Post copy").inputValue()).toBe(
    "Written in a real browser"
  );

  expect(problems).toEqual([]);
}, 60_000);
