import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import { Schema } from "effect";

import { confirmedAccount } from "./support/accounts.ts";
import { seedChannel } from "./support/channels.ts";
import { serverUrl, testRoute } from "./support/session.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// The inbox (DESIGN.md, Inbox; INTERACTIONS.md, Inbox): a post published on
// the run's fake Mastodon gets two comments from the fake platform, then
// the list's one-line view bar, its Filter and Display popovers, a thread's
// 50px row opened in the detail with the selected look (no coloured edge),
// a reply sent with ⌘Enter, Mark as answered and the counts that follow it,
// and the Messages view without a Resend button.
const run = randomUUID();
const name = "Sam Example";
const handle = "@inbox@social.example";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-inbox@`);

// Synthetic, like the address.
const password = "synthetic inbox journey password";

const text = `A synthetic post for the inbox journey ${run}.`;

let workspaceId = "";
let channelId = "";

const PlatformSchema = Schema.Struct({
  posts: Schema.Array(
    Schema.Struct({
      kind: Schema.String,
      platformPostId: Schema.String,
      text: Schema.String,
    })
  ),
});

const SentSchema = Schema.Struct({
  sent: Schema.Array(
    Schema.Struct({ kind: Schema.String, text: Schema.String })
  ),
});

// A test route of the run's server that answers JSON, read as `schema` says.
const serverJson = async <A>(
  path: string,
  schema: Schema.Decoder<A>
): Promise<A> => {
  const answer = await fetch(`${serverUrl()}${path}`);
  const body: unknown = await answer.json();

  return Schema.decodeUnknownSync(schema)(body);
};

const LayoutSchema = Schema.Struct({
  barHeight: Schema.Number,
  edges: Schema.Number,
  rowHeight: Schema.Number,
  rowSelectedFill: Schema.String,
});

// The list's view bar, the first row's height and highlight, and how many
// rows draw a coloured edge (a ::before narrower than the row).
const layoutNow = async (browser: Browser) =>
  Schema.decodeUnknownSync(LayoutSchema)(
    await browser.evaluate(`(() => {
      const bar = document.querySelector('[data-slot="split-pane-list"] [data-slot="view-bar"]');
      const rows = [...document.querySelectorAll('[data-slot="data-row"]')];
      const row = rows[0];
      return {
        barHeight: bar.getBoundingClientRect().height,
        edges: rows.filter((each) => {
          const before = getComputedStyle(each, "::before");
          return before.width !== "auto" && parseFloat(before.width) < 8;
        }).length,
        rowHeight: row.getBoundingClientRect().height,
        rowSelectedFill: getComputedStyle(row, "::before").backgroundColor,
      };
    })()`)
  );

describe("the inbox", { serial: true }, () => {
  test("a member's published post gets two comments", async ({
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

    channelId = await seedChannel(browser, app.baseUrl, workspaceId, handle);
    await app.open(`/${workspaceId}/posts/new`);
    await expect(screen.getByRole("heading", "New post")).toBeVisible();
    await screen.getByLabel(handle).tap();
    await screen.getByRole("textbox", "Text for all channels").fill(text);
    await screen.getByRole("button", "Publish now").tap();

    // The fake platform holds the post once it went out.
    let platformPostId = "";
    await expect
      .poll(
        async () => {
          const { posts } = await serverJson("/test/platform", PlatformSchema);

          platformPostId =
            posts.find(
              (post) => post.kind === "post" && post.text.includes(run)
            )?.platformPostId ?? "";

          return platformPostId;
        },
        { timeout: 60_000 }
      )
      .not.toBe("");

    const planted = await Promise.all(
      ["Do you deliver on Sundays?", "Is the shop open on holidays?"].map(
        async (said, index) =>
          await testRoute("/test/inbox/comments", {
            platformCommentId: `comment-${run}-${String(index)}`,
            platformPostId,
            text: said,
          })
      )
    );

    expect(planted.every((answer) => answer.ok)).toBe(true);

    const ran = await testRoute("/test/jobs/inboxComments", {});

    expect(ran.ok).toBe(true);
  });

  test("lists the thread in one 43px view bar, filters it in the Filter popover and orders it in Display", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 900, width: 1440 });

    // The inbox reads the comments a moment after the job ran.
    await expect
      .poll(
        async () => {
          await app.open(`/${workspaceId}/inbox`);

          return await browser.locator('[data-slot="data-row"]').count();
        },
        { timeout: 60_000 }
      )
      .toBe(1);

    const views = screen.getByRole("navigation", "Inbox lists");
    await expect(views.getByRole("link", "Comments 1")).toHaveAttribute(
      "aria-current",
      "page"
    );
    await expect(screen.getByText("2 of 2 waiting")).toBeVisible();
    // No native select, no sort chips in the bar.
    await expect(browser.locator("select")).toHaveCount(0);
    await expect(screen.getByRole("button", "Newest first")).toBeHidden();

    const layout = await layoutNow(browser);
    expect(layout.barHeight).toBeLessThanOrEqual(44);
    expect(layout.rowHeight).toBe(50);

    // Filter: the channel's pill narrows the list and goes in the address.
    await screen.getByRole("button", "Filters").tap();
    await screen
      .getByRole("group", "Channel")
      .getByRole("button", handle.replace(/^@/u, ""), { exact: false })
      .tap();
    await expect(browser).toHaveURL(new RegExp(`channel=${channelId}`, "u"));
    await screen.getByRole("button", "Waiting for an answer").tap();
    await expect(browser).toHaveURL(/status=waiting/u);
    await expect(browser.locator('[data-slot="data-row"]')).toHaveCount(1);
    await browser.keyboard.press("Escape");
    await expect(screen.getByRole("button", "Filters")).toBeFocused();

    // Display: the ordering is a segmented control.
    await screen.getByRole("button", "Display").tap();
    await screen.getByRole("button", "Needs reply first").tap();
    await browser.keyboard.press("Escape");
    await expect(browser.locator('[data-slot="data-row"]')).toHaveCount(1);
  });

  test("opens the thread with the selected look, replies with ⌘Enter and marks the other comment answered", async ({
    browser,
    screen,
  }) => {
    const row = browser.locator('[data-slot="data-row"]').first();
    await row.tap();

    await expect(row).toHaveAttribute("aria-current", "page");
    const layout = await layoutNow(browser);
    expect(layout.edges).toBe(0);
    expect(layout.rowSelectedFill).not.toBe("rgba(0, 0, 0, 0)");

    // The comments are rows, the oldest waiting one being answered.
    await expect(browser.locator('[data-slot="comment-row"]')).toHaveCount(2);
    await expect(browser.locator('[data-slot="card"]')).toHaveCount(0);
    await expect(
      screen.getByText(
        "On Mastodon a reply reaches the person only when it mentions them",
        {
          exact: false,
        }
      )
    ).toBeVisible();

    const reply = `A synthetic answer ${run}`;
    const box = screen.getByRole("textbox", /^Reply to /u);
    await box.fill(reply);
    await box.press("Control+Enter");

    await expect
      .poll(
        async () => {
          const { sent } = await serverJson("/test/inbox", SentSchema);

          return sent.filter(
            (each) => each.kind === "reply" && each.text.includes(reply)
          ).length;
        },
        { timeout: 30_000 }
      )
      .toBe(1);

    // The other comment: its actions show with focus in its row.
    const other = browser
      .locator('[data-slot="comment-row"]')
      .filter({ hasText: "Is the shop open on holidays?" });

    await other.getByRole("button", "Mark as answered").tap();
    await expect(other.getByText("No answer needed")).toBeVisible({
      timeout: 15_000,
    });

    // Nothing waits any more: the count leaves the tab.
    await expect
      .poll(
        async () => {
          await browser.reload();

          return await browser.evaluate(
            `document.querySelector('[data-slot="view-tab"][data-view="comments"]')?.textContent ?? ""`
          );
        },
        { timeout: 30_000 }
      )
      .toBe("Comments");
  });

  test("the Messages view offers no Resend", async ({ screen }) => {
    await screen
      .getByRole("navigation", "Inbox lists")
      .getByRole("link", "Messages")
      .tap();
    await expect(screen.getByRole("heading", "No messages")).toBeVisible();
    await expect(screen.getByRole("button", /Resend/u)).toHaveCount(0);
  });
});
