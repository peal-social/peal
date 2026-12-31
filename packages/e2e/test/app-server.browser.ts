// The built web app in Chromium against the real server process, on one origin as when self-hosted.
// It covers what the in-process flows cannot: `main.ts`, the served bundle, real cookies and files.
import { afterAll, beforeAll, expect, it } from "bun:test";

import type { Browser } from "playwright-core";
import { chromium } from "playwright-core";

import { startServer } from "./support/server-process.ts";

/** A 1 by 1 pixel PNG. */
const picture = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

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

it("signs up, uploads a picture, rejects direct ConnectSocialAccount, and persists workspace changes after reload", async () => {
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

  // SEC-5: Direct /v1/ConnectSocialAccount must not be exposed on the public HTTP API.
  const sessionResponse = await page.request.get("/api/session");
  const sessionText = await sessionResponse.text();
  const workspaceMatch = /ws_[a-z0-9]+/u.exec(sessionText);
  const workspaceId = workspaceMatch?.[0] ?? "";
  expect(workspaceId).not.toBe("");

  const directConnectResponse = await page.request.post(
    "/v1/ConnectSocialAccount",
    {
      data: {
        input: {
          displayName: "Ada on Bluesky",
          externalAccountId: "did:plc:synthetic",
          handle: "@ada.peal.example",
          loginKind: null,
          platform: "bluesky",
          socialAccountId: "soc_browser",
          tokenExpiresAt: null,
          vaultRef: "vault:soc_browser",
          workspaceId,
        },
      },
      headers: {
        "content-type": "application/json",
        origin: server.origin,
        "x-peal-workspace-id": workspaceId,
      },
    }
  );

  expect(directConnectResponse.status()).toBe(404);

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

  // The app reads the uploaded picture back from the server after a full page reload.
  await page.reload();
  await page.getByRole("heading", { name: "launch.png" }).waitFor();

  // Persist a workspace rename over /rpc (RenameWorkspace) with the real browser session cookie and verify after reload.
  await page.getByRole("link", { name: "Settings" }).click();
  const workspaceNameInput = page.getByLabel("Workspace name");
  await workspaceNameInput.waitFor();
  await workspaceNameInput.fill("Ada Studio");

  const renamedWorkspace = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.replace(/\/+$/u, "") === "/rpc" &&
      response.request().method() === "POST"
  );

  await page.getByRole("button", { exact: true, name: "Save changes" }).click();
  const renameResponse = await renamedWorkspace;
  expect(renameResponse.status()).toBe(200);

  await page.reload();
  await page.getByLabel("Workspace name").waitFor();
  expect(await page.getByLabel("Workspace name").inputValue()).toBe(
    "Ada Studio"
  );

  expect(problems).toEqual([]);
}, 60_000);
