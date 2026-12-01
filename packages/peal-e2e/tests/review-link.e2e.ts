import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import { confirmedAccount } from "./support/accounts.ts";
import { seedChannel } from "./support/channels.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// An owner asks that every post waits for an approval, writes one, and
// sends a reviewer without an account a link: the reviewer comments and
// approves, the post is scheduled, and the link stops working once the
// post is cancelled. The module loads again for each attempt, so a retry
// signs up under a new address.
const run = randomUUID();
const name = "Robin Owner";
const reviewer = "Ada Reviewer";
const handle = "@review@social.example";
const text = "A synthetic post a client approves before it goes out.";
const remark = "<b>Friday</b> works for us.";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-review@`);

// The account this journey signs up through the API, whose password it
// must know: synthetic, like its address.
const password = "synthetic review link password";

let workspaceId = "";

// The link the owner copies, which the reviewer opens.
let link = "";

// The post's page in the app.
let postPage = "";

describe("a review link", { serial: true }, () => {
  test("starts with a workspace where every post waits", async ({
    app,
    browser,
    screen,
  }) => {
    await confirmedAccount(app.baseUrl, { email: address(), name, password });
    await browser.clearCookies();
    await app.open("/login");
    await screen.getByLabel("Email").fill(address());
    await screen.getByLabel("Password").fill(password);
    await screen.getByRole("main").getByRole("button", "Sign in").tap();
    ({ id: workspaceId } = await openedWorkspace(browser));
    expect(workspaceId).not.toBe("");

    await seedChannel(browser, app.baseUrl, workspaceId, handle);
    await app.open(`/${workspaceId}/settings`);
    // The policy is saved as soon as it is chosen.
    await screen.getByRole("combobox", "Posts wait for an approval").tap();
    await screen.getByRole("option", "Always").tap();

    await expect(
      screen.getByText(
        "Approval setting saved. It applies to posts scheduled from now on."
      )
    ).toBeVisible();
  });

  test("asks for an approval instead of scheduling", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open(`/${workspaceId}/posts/new`);
    await screen.getByRole("button", /^Channels /u).tap();
    await screen
      .getByRole("option", new RegExp(RegExp.escape(handle), "u"))
      .tap();
    await screen.getByRole("combobox", "Search channels").press("Escape");
    await screen.getByRole("textbox", "Text for all channels").fill(text);
    await screen.getByRole("button", /^When /u).tap();
    await screen.getByRole("textbox", "Time").fill("23:59");
    await screen.getByRole("textbox", "Time").press("Escape");
    await screen.getByRole("button", "Ask for approval").tap();

    // Sent, then the calendar renders on the server: longer than an
    // assertion's 5 seconds on a loaded machine.
    await expect(screen.getByRole("navigation", "Calendar views")).toBeVisible({
      timeout: 30_000,
    });

    const waiting = screen.getByRole(
      "link",
      new RegExp(`, Awaiting approval: ${RegExp.escape(text)}$`, "u")
    );

    postPage = (await waiting.getAttribute("href")) ?? "";
    expect(postPage).toContain(`/${workspaceId}/posts/`);

    await waiting.tap();
    await expect(
      screen.getByRole("heading", "Post awaiting approval")
    ).toBeVisible();

    // It also shows under the Needs approval tab of Posts, which the old
    // Approvals page's address opens, with what an owner may decide.
    await app.open(`/${workspaceId}/approvals`);
    await expect(
      screen.getByRole("heading", "Posts", { level: 1 })
    ).toBeVisible();
    await expect(browser).toHaveURL(
      `/${workspaceId}/posts?status=awaitingApproval`
    );
    await expect(
      screen.getByRole("main").getByRole("link", text)
    ).toBeVisible();
    await expect(screen.getByRole("button", `Approve “${text}”`)).toBeVisible();
    await expect(
      screen.getByRole("button", `Request changes on “${text}”`)
    ).toBeVisible();
  });

  test("makes a link that lets its holder approve", async ({ app, screen }) => {
    await app.open(postPage);

    // The review loads after the page, above the links, and pushes them
    // down a few hundred pixels: a list opened before it lands follows its
    // field off the screen. It is read once it shows its comment box, which
    // takes longer than an assertion's 5 seconds on a loaded machine.
    await expect(screen.getByRole("textbox", "Your comment")).toBeVisible({
      timeout: 30_000,
    });
    await screen.getByRole("combobox", "Whoever opens it may").tap();
    await screen.getByRole("option", "View, comment and approve").tap();
    await screen.getByRole("button", "Create a link").tap();

    await expect(screen.getByText("Copy this link now")).toBeVisible();

    link = (await screen.getByText(/\/review#[\w-]{43}$/u).textContent()) ?? "";
    expect(link).toContain("/review#");
  });

  test("shows the post to a reviewer without an account, who comments and approves", async ({
    browser,
    screen,
  }) => {
    await browser.clearCookies();
    await browser.goto(link);

    await expect(screen.getByRole("heading", "Review a post")).toBeVisible();
    await expect(screen.getByText(handle)).toBeVisible();
    await expect(screen.getByRole("main").getByText(text)).toBeVisible();
    await expect(
      screen.getByText(/^This post waits for an approval\./u)
    ).toBeVisible();

    await screen.getByRole("textbox", "Your name").fill(reviewer);
    await screen.getByRole("textbox", "Your comment").fill(remark);
    await screen.getByRole("button", "Comment").tap();

    // What the reviewer typed is shown as the text it is.
    await expect(screen.getByText(remark)).toBeVisible();

    await screen.getByRole("button", "Approve this post").tap();

    await expect(
      screen.getByText("Thank you: the post is approved, and scheduled.")
    ).toBeVisible();
  });

  test("schedules the post, and records who approved it", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open("/login");
    await screen.getByLabel("Email").fill(address());
    await screen.getByLabel("Password").fill(password);
    await screen.getByRole("main").getByRole("button", "Sign in").tap();
    await openedWorkspace(browser);
    await app.open(postPage);

    await expect(screen.getByRole("heading", "Scheduled post")).toBeVisible();
    // The approval is in the post's history. The publishing model records
    // a decision through a link under the member who made the link, and
    // keeps the reviewer's name on the link alone: the history does not
    // name them (the old server wrote "Decided by <name>, through a
    // review link").
    await expect(
      screen
        .getByRole("main")
        .getByRole("listitem")
        .filter({ hasText: /^Approved/u })
        .filter({ hasText: "Decided by" })
    ).toHaveCount(1);
    // The reviewer's comment, under their name, as the text it is.
    await expect(
      screen
        .getByRole("region", "Comments")
        .getByRole("article")
        .filter({ hasText: reviewer })
        .getByText(remark)
    ).toBeVisible();

    // Nothing goes out: the post is cancelled, and its link says so.
    await screen.getByRole("button", "Cancel the post").tap();
    await screen
      .getByRole("dialog", "Cancel this post?")
      .getByRole("button", "Cancel the post")
      .tap();
    await expect(
      screen.getByRole("region", "Notifications").getByText("Post cancelled.")
    ).toBeVisible();

    await browser.clearCookies();
    await browser.goto(link);

    await expect(screen.getByText("This link no longer works")).toBeVisible();
    await expect(
      screen.getByText("The post was cancelled: it will not be published.")
    ).toBeVisible();
  });
});
