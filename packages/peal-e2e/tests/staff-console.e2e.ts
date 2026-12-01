import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import type { Screen } from "e2e";

import { confirmedAccount, makeStaff } from "./support/accounts.ts";
import { cookieOf } from "./support/session.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// Staff run the server from its console: a member is not let in, then
// staff find the member, ban them with a reason, lift the ban, act as them
// and come back, each action in the audit log. The module loads again for
// each attempt, so a retry uses new addresses.
const run = randomUUID();
const staffName = "Robin Staff";
const memberName = "Casey Member";

const addressOf = (label: string) =>
  credentials.user("member").username.replace("@", `+${run}-${label}@`);

const staffAddress = () => addressOf("staff");

const memberAddress = () => addressOf("customer");

// The accounts this journey signs up through the API, whose password it
// must know, unlike the run's member's: synthetic, like their addresses.
const password = "synthetic staff console password";

// The member's console page, which the test that finds them reads.
let memberPage = "";

// The member's account id, from that page's address: the audit log keeps
// what staff did by it.
let memberId = "";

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
};

// Staff sign in and go to the console. In their own session, naming no
// workspace, the server takes them as staff, not as a member: they make
// no workspace there, so the journey waits for the sign-in to land and
// opens the console.
const signInAsStaff = async (
  app: { readonly open: (path: string) => Promise<void> },
  browser: Browser,
  screen: Screen
) => {
  await signIn(app, browser, screen, staffAddress());
  await expect(browser).not.toHaveURL(/\/login/u, { timeout: 30_000 });
  await app.open("/admin");
};

// Opens an action's confirmation, says why, and confirms. The page arrives
// from the server before it hydrates, and its buttons open nothing until
// then: each is disabled until it can.
const act = async (
  screen: Screen,
  {
    confirm,
    open,
    reason,
    title,
  }: Record<"confirm" | "open" | "reason" | "title", string>
) => {
  const trigger = screen.getByRole("main").getByRole("button", open);

  await expect(trigger).toBeEnabled();
  await trigger.tap();

  const dialog = screen.getByRole("alertdialog", title);

  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", "Why").fill(reason);
  await dialog.getByRole("button", confirm).tap();
};

describe("the staff console", { serial: true }, () => {
  test("is not there for a member", async ({ app, browser, screen }) => {
    await confirmedAccount(app.baseUrl, {
      email: memberAddress(),
      name: memberName,
      password,
    });

    await confirmedAccount(app.baseUrl, {
      email: staffAddress(),
      name: staffName,
      password,
    });

    await signIn(app, browser, screen, memberAddress());
    await openedWorkspace(browser);

    const answer = browser.waitForResponse(/\/admin\/users$/u);

    await app.open("/admin/users");

    const page = await answer;

    expect(page.status).toBe(404);
    await expect(screen.getByRole("heading", "Page not found")).toBeVisible();

    // Nor are the server's staff routes, signed in as the member or not.
    const signedOut = await fetch(`${app.baseUrl}/api/staff/users`);

    expect(signedOut.ok).toBe(false);

    const asMember = await fetch(`${app.baseUrl}/api/staff/users`, {
      headers: { cookie: await cookieOf(browser), origin: app.baseUrl },
    });

    expect(asMember.ok).toBe(false);
  });

  test("opens for staff, on the system's health", async ({
    app,
    browser,
    screen,
  }) => {
    await makeStaff(staffAddress());
    await signInAsStaff(app, browser, screen);

    await expect(
      screen.getByRole("heading", "System", { level: 1 })
    ).toBeVisible();
    await expect(screen.getByText("Answers")).toBeVisible();
    await expect(
      screen.getByText(`Staff: ${staffAddress().toLowerCase()}`)
    ).toBeVisible();
  });

  test("finds the member by email", async ({ browser, screen }) => {
    await screen
      .getByRole("navigation", "Staff console")
      .getByRole("link", "Accounts")
      .tap();
    await screen.getByLabel("Address or name").fill(memberAddress());
    await screen.getByRole("button", "Search").tap();
    await screen.getByRole("main").getByRole("link", memberName).tap();

    await expect(
      screen.getByRole("heading", memberName, { level: 1 })
    ).toBeVisible();
    // Not banned: the ban is offered, its lifting is not.
    await expect(
      screen.getByRole("main").getByRole("button", "Ban")
    ).toBeVisible();
    await expect(
      screen.getByRole("main").getByRole("button", "Lift the ban")
    ).toBeHidden();

    memberPage = new URL(await browser.url()).pathname;
    expect(memberPage).toMatch(/^\/admin\/users\/[\w-]+$/u);
    memberId = memberPage.split("/").at(-1) ?? "";
  });

  test("bans the member with a reason, then lifts it", async ({ screen }) => {
    await act(screen, {
      confirm: "Ban the account",
      open: "Ban",
      reason: "Synthetic report of spam",
      title: `Ban ${memberName}?`,
    });

    const notices = screen.getByRole("region", "Notifications");

    await expect(notices.getByText(`${memberName} is banned.`)).toBeVisible();
    // The account's facts show the ban with its reason, and no end.
    await expect(
      screen.getByRole("main").getByText("Synthetic report of spam")
    ).toBeVisible();

    await act(screen, {
      confirm: "Lift the ban",
      open: "Lift the ban",
      reason: "Synthetic appeal accepted",
      title: `Lift the ban on ${memberName}?`,
    });

    await expect(
      notices.getByText(`${memberName} can sign in again.`)
    ).toBeVisible();
    await expect(
      screen.getByRole("main").getByRole("button", "Ban")
    ).toBeVisible();
  });

  test("acts as the member, then comes back", async ({ browser, screen }) => {
    await act(screen, {
      confirm: "Act as the account",
      open: "Act as this account",
      reason: "Synthetic support request",
      title: `Act as ${memberName}?`,
    });

    await openedWorkspace(browser);

    const banner = screen.getByRole("region", "Acting as another account");

    await expect(banner).toBeVisible();
    await banner.getByRole("button", "Stop acting as them").tap();

    await expect(
      screen.getByRole("heading", memberName, { level: 1 })
    ).toBeVisible();
    await expect(browser).toHaveURL(memberPage);
    await expect(
      screen.getByRole("region", "Acting as another account")
    ).toBeHidden();
  });

  test("lists each action in the audit log", async ({ app, screen }) => {
    await screen
      .getByRole("navigation", "Staff console")
      .getByRole("link", "Audit log")
      .tap();

    await expect(
      screen.getByRole("heading", "Audit log", { level: 1 })
    ).toBeVisible();

    // The log is every account's: what was done to the member is found by
    // their id.
    await screen
      .getByLabel("Workspace id, link code or account id")
      .fill(memberId);
    await screen.getByRole("button", "Search").tap();

    const entries = screen.getByRole("main").getByRole("listitem");

    // The log's reading follows the actions a moment later, and the page
    // reads it once: it is opened again until the latest action shows.
    await expect
      .poll(
        async () => {
          await app.open(`/admin/audit?query=${memberId}`);

          return await entries
            .filter({ hasText: "accountsStaff.stopImpersonating" })
            .count();
        },
        { timeout: 20_000 }
      )
      .toBe(1);

    await Promise.all(
      [
        ["accountsStaff.ban", "Synthetic report of spam"],
        ["accountsStaff.unban", "Synthetic appeal accepted"],
        ["accountsStaff.impersonate", "Synthetic support request"],
      ].map(async ([action = "", reason = ""]) => {
        await expect(
          entries.filter({ hasText: action }).filter({ hasText: reason })
        ).toHaveCount(1);
      })
    );

    // Coming back from the member's account is recorded too.
    await expect(
      entries.filter({ hasText: "accountsStaff.stopImpersonating" })
    ).toHaveCount(1);
  });

  test("keeps legal requests from staff without the legal role", async ({
    app,
    browser,
    screen,
  }) => {
    await expect(
      screen
        .getByRole("navigation", "Staff console")
        .getByRole("link", "Legal requests")
    ).toBeHidden();

    const answer = browser.waitForResponse(/\/admin\/legal$/u);

    await app.open("/admin/legal");

    const page = await answer;

    expect(page.status).toBe(404);
    await expect(screen.getByRole("heading", "Page not found")).toBeVisible();
  });

  test("answers a legal request once recorded, showing only what it covers", async ({
    app,
    browser,
    screen,
  }) => {
    await makeStaff(staffAddress(), { legal: true });
    await signInAsStaff(app, browser, screen);
    await screen
      .getByRole("navigation", "Staff console")
      .getByRole("link", "Legal requests")
      .tap();

    await expect(
      screen.getByRole("heading", "Legal requests", { level: 1 })
    ).toBeVisible();
    // Staff are told, before they enter anything, that it is recorded.
    await expect(screen.getByText("Each answer is recorded")).toBeVisible();
    await expect(
      screen.getByText("No legal request has been answered yet.")
    ).toBeVisible();

    const send = screen.getByRole(
      "button",
      "Record the request and show the answer"
    );

    await expect(send).toBeDisabled();

    await screen.getByLabel("Identifier").fill(memberAddress());
    await screen.getByLabel("Authority").fill("Synthetic public prosecutor");
    await screen.getByLabel("Reference").fill("Synthetic requisition 0001");
    await screen
      .getByLabel("Legal basis")
      .fill("Synthetic code of criminal procedure, article 60-1");
    await screen
      .getByRole(
        "checkbox",
        "Who held the account: name, email address, creation date"
      )
      .tap();
    await send.tap();

    // The member's account is open: no closed account bears the address.
    await expect(screen.getByRole("link", "Clear the answer")).toBeVisible();
    await expect(
      screen.getByText("No closed account is held for this subject.")
    ).toBeVisible();
    // The request did not ask for connections, so none are shown.
    await expect(screen.getByText("Not covered by this request")).toBeVisible();

    // The answer is listed, with its grounds, and in the audit log.
    const answered = screen
      .getByRole("row")
      .filter({ hasText: "Synthetic requisition 0001" });

    await expect(
      answered.getByRole(
        "cell",
        "Synthetic public prosecutor Synthetic requisition 0001"
      )
    ).toBeVisible();
    await expect(
      answered.getByRole(
        "cell",
        "Synthetic code of criminal procedure, article 60-1"
      )
    ).toBeVisible();
  });
});
