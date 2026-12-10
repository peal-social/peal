import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import type { Screen } from "e2e";
import { Schema } from "effect";

import { confirmedAccount } from "./support/accounts.ts";
import { openedWorkspace } from "./support/workspaces.ts";

const run = randomUUID().slice(0, 8);
const password = "synthetic partner e2e password";

const ownerEmail = credentials
  .user("member")
  .username.replace("@", `+partner-${run}-owner@`);

const WorkspaceCreatedSchema = Schema.Struct({
  externalId: Schema.NullOr(Schema.String),
  id: Schema.String,
  name: Schema.String,
});

const LinkCreatedSchema = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
});

const signIn = async (
  app: { readonly open: (path: string) => Promise<void> },
  browser: Browser,
  screen: Screen,
  email: string
) => {
  await browser.clearCookies();
  await app.open("/login");
  await screen.getByLabel("Email").fill(email);
  await screen.getByLabel("Password").fill(password);
  await screen.getByRole("main").getByRole("button", "Sign in").tap();
  await expect(browser).not.toHaveURL(/\/login/u, { timeout: 30_000 });
};

describe("partner embedding flow end to end", { serial: true }, () => {
  test("owner opens partner self-service, configures branding, BYO OAuth app and key, provisions customer via /api/v1/partner/workspaces, customer connects on branded multi-platform link, then offboards and closes", async ({
    app,
    browser,
    screen,
  }) => {
    await confirmedAccount(app.baseUrl, {
      email: ownerEmail,
      name: "Partner Owner",
      password,
    });

    // 1. Member signs in, opens a home workspace, and opens a partner account self-service.
    await signIn(app, browser, screen, ownerEmail);
    const { id: homeWorkspaceId } = await openedWorkspace(browser);

    await app.open(`/${homeWorkspaceId}/settings/partner`);
    await screen.getByLabel("Name").fill(`Acme Embed ${run}`);
    await screen.getByRole("button", "Open the partner account").tap();

    await expect(screen.getByText("Active partner")).toBeVisible();

    // 2. Owner configures branding, return origins, a partner BYO OAuth app, and creates a partner key.
    await screen.getByLabel("Logo address").fill(`${app.baseUrl}/icon.svg`);
    await screen.getByLabel("Accent colour").fill("#1D4ED8");
    await screen
      .getByLabel("Return origins")
      .fill("https://app.example.com\nhttp://localhost:3000");
    await screen.getByRole("button", "Save").tap();
    await expect(
      screen.getByText("The partner account is saved.")
    ).toBeVisible();

    await screen.getByLabel("App name").fill(`Acme LinkedIn ${run}`);
    await screen.getByLabel("Client ID").fill(`acme_client_${run}`);
    await screen.getByLabel("Client secret").fill("synthetic_byo_secret");
    await screen.getByRole("button", "Add OAuth app").tap();
    await expect(screen.getByText(`Acme LinkedIn ${run}`)).toBeVisible();
    await screen.getByRole("button", "Remove").tap();
    await expect(screen.getByText(`Acme LinkedIn ${run}`)).not.toBeVisible();

    await screen.getByPlaceholder("Production backend").fill("E2E Backend");
    await screen.getByRole("button", "workspaces:delete").tap();
    await screen.getByRole("button", "Create the key").tap();

    const secretCode = screen.getByText(/^peal_partner_/u);

    await expect(secretCode).toBeVisible();
    const rawPartnerKey = await secretCode.textContent();
    const partnerKey = (rawPartnerKey ?? "").trim();

    expect(partnerKey.startsWith("peal_partner_")).toBe(true);

    await screen.getByRole("button", "I saved it").tap();
    await expect(screen.getByText(/E2E Backend/u)).toBeVisible();

    // 3. Partner backend provisions a customer workspace via /api/v1/partner/workspaces and creates a multi-platform hosted link.
    const custRes = await fetch(`${app.baseUrl}/api/v1/partner/workspaces`, {
      body: JSON.stringify({
        externalId: `cust-${run}`,
        name: `Bakery Client ${run}`,
      }),
      headers: {
        authorization: `Bearer ${partnerKey}`,
        "content-type": "application/json",
        "idempotency-key": randomUUID(),
      },
      method: "POST",
    });

    expect(custRes.status).toBe(201);

    const customer = Schema.decodeUnknownSync(WorkspaceCreatedSchema)(
      await custRes.json()
    );

    await expect(screen.getByText(`Bakery Client ${run}`)).toBeVisible();
    await expect(screen.getByText(customer.id)).toBeVisible();

    const linkRes = await fetch(`${app.baseUrl}/api/v1/connect-links`, {
      body: JSON.stringify({
        hours: 2,
        platforms: ["bluesky", "mastodon"],
      }),
      headers: {
        authorization: `Bearer ${partnerKey}`,
        "content-type": "application/json",
        "idempotency-key": randomUUID(),
        "peal-workspace": customer.id,
      },
      method: "POST",
    });

    expect(linkRes.status).toBe(200);

    const link = Schema.decodeUnknownSync(LinkCreatedSchema)(
      await linkRes.json(),
      { onExcessProperty: "ignore" }
    );

    const linkUrl = new URL(link.url);

    // 4. Unauthenticated customer opens the hosted link, sees partner branding, switches platforms, and connects both.
    await browser.clearCookies();
    await app.open(`${linkUrl.pathname}${linkUrl.hash}`);

    const main = screen.getByRole("main");

    await expect(
      main.getByRole("heading", "Connect your accounts")
    ).toBeVisible();
    await expect(main.getByRole("img", `Acme Embed ${run}`)).toBeVisible();
    await expect(main.getByRole("link", "Peal")).not.toBeVisible();

    await main.getByRole("button", "Mastodon").tap();
    await expect(
      main.getByRole("button", "Continue to Mastodon")
    ).toBeVisible();

    await main.getByRole("button", "Bluesky").tap();
    await main.getByLabel("Your Bluesky handle").fill(`bakery-${run}`);
    await main.getByLabel("App password").fill("synthetic-app-password");
    await main.getByRole("button", "Continue to Bluesky").tap();

    await expect(
      main.getByText(
        `@bakery-${run} is connected. Mastodon is left to connect.`
      )
    ).toBeVisible();
    await expect(main.getByText("Connected")).toBeVisible();

    await main.getByLabel("Your Bluesky handle").fill(`masto-${run}`);
    await main.getByLabel("App password").fill("synthetic-app-password");
    await main.getByRole("button", "Continue to Mastodon").tap();

    await expect(main.getByText(`@masto-${run} is connected.`)).toBeVisible();

    // 5. Offboard customer workspace via /api/v1/partner/workspaces, revoke partner key, and close partner account.
    const offboardRes = await fetch(
      `${app.baseUrl}/api/v1/partner/workspaces/${encodeURIComponent(customer.id)}`,
      {
        headers: { authorization: `Bearer ${partnerKey}` },
        method: "DELETE",
      }
    );

    expect(offboardRes.status).toBe(202);

    await signIn(app, browser, screen, ownerEmail);
    await app.open(`/${homeWorkspaceId}/settings/partner`);

    await expect(
      screen.getByText(
        "The account owns no workspace yet. Create them through the API, with a partner key."
      )
    ).toBeVisible();

    await screen.getByRole("button", "Revoke the key E2E Backend").tap();
    await expect(
      screen.getByText("The key E2E Backend is revoked.")
    ).toBeVisible();

    await screen.getByRole("button", "Close the partner account").tap();
    await screen.getByRole("button", "Close the partner account").tap();

    await expect(
      screen.getByRole("button", "Open the partner account")
    ).toBeVisible();
  });
});
