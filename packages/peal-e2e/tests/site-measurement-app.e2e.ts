import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import { Schema } from "effect";

import { confirmedAccount } from "./support/accounts.ts";
import { asPerson } from "./support/person.ts";
import {
  forgetSite,
  site,
  StoredSchema,
  textOf,
} from "./support/site-measurement.ts";
import { openedWorkspace } from "./support/workspaces.ts";

describe("the web app beside the site's answers", { serial: true }, () => {
  const besideRun = randomUUID();

  const member = () =>
    credentials.user("member").username.replace("@", `+${besideRun}-beside@`);

  const password = "synthetic site-measurement password";

  let workspaceId = "";
  let memberId = "";

  test("signs in a member with a workspace", async ({ app, browser }) => {
    const email = member();
    await confirmedAccount(app.baseUrl, {
      email,
      name: "Alex Example",
      password,
    });
    await asPerson(browser);
    await browser.clearCookies();
    await app.open("/");

    const signedIn = await browser.evaluate(
      `fetch('/api/auth/sign-in/email', { method: 'POST', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify({ email, password }))} }).then((answer) => answer.ok)`
    );

    expect(signedIn).toBe(true);
    await app.open("/");
    ({ id: workspaceId } = await openedWorkspace(browser));
    memberId = textOf(
      await browser.evaluate(
        "fetch('/api/auth/get-session').then((answer) => answer.json()).then((session) => session.user.id)"
      )
    );

    expect(workspaceId).not.toBe("");
    expect(memberId).not.toBe("");
  });

  test("keeps nothing of the site's answer in app storage after the site's Don't allow", async ({
    app,
    browser,
    screen,
  }) => {
    await asPerson(browser);
    await forgetSite(browser);
    await browser.goto(`${site()}/`);
    await screen.getByRole("button", "Don’t allow").tap();
    await expect(
      screen.getByRole("region", "Can we keep a cookie?")
    ).toBeHidden();

    await app.open(`/${workspaceId}/posts`);
    await expect(
      screen.getByRole("heading", "Posts", { level: 1 })
    ).toBeVisible();

    const local = Schema.decodeUnknownSync(StoredSchema)(
      await browser.evaluate("Object.keys(localStorage)")
    );

    expect(local.filter((key) => key.startsWith("__ph"))).toEqual([]);
  });

  test("keeps the app clean after the site's Allow", async ({
    app,
    browser,
    screen,
  }) => {
    await asPerson(browser);
    await browser.goto(`${site()}/`);
    await screen
      .getByRole("contentinfo")
      .getByRole("link", "Cookie settings")
      .tap();
    await screen.getByRole("button", "Allow").tap();

    await app.open(`/${workspaceId}/posts`);
    await expect(
      screen.getByRole("heading", "Posts", { level: 1 })
    ).toBeVisible();

    const local = Schema.decodeUnknownSync(StoredSchema)(
      await browser.evaluate("Object.keys(localStorage)")
    );

    expect(local.filter((key) => key.startsWith("__ph"))).toEqual([]);
  });
});
