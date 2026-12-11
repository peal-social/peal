import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import { Schema } from "effect";

import { confirmedAccount } from "./support/accounts.ts";
import { seedChannel } from "./support/channels.ts";
import { serverUrl, testRoute } from "./support/session.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// The inbox (DESIGN.md, Inbox; INTERACTIONS.md, Inbox): two posts published
// on the run's fake Mastodon get comments from the fake platform (two
// under the first, one under the second), then the list's one-line view
// bar, which stays while the list scrolls, its Filter and Display popovers,
// the rows' focus ring after a shortcut (only the focused row), a thread's
// 50px row opened in the detail with the selected look (no coloured edge),
// a reply sent with ⌘Enter, Mark as answered and the counts that follow
// it. The test routes plant no direct message, so "never a Resend on an
// unconfirmed message" is the unit tests' (inbox-page-wiring.test.ts).
const run = randomUUID();
const name = "Sam Example";
const handle = "@inbox@social.example";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-inbox@`);

// Synthetic, like the address.
const password = "synthetic inbox journey password";

const firstText = `A synthetic post for the inbox journey ${run}, first.`;
const secondText = `A synthetic post for the inbox journey ${run}, second.`;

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
  headerHeight: Schema.Number,
  edges: Schema.Number,
  rowHeight: Schema.Number,
  rowSelectedFill: Schema.String,
});

// The list's view bar, the first row's height and highlight, and how many
// rows draw a coloured edge (a ::before narrower than the row).
const layoutNow = async (browser: Browser) =>
  Schema.decodeUnknownSync(LayoutSchema)(
    await browser.evaluate(`(() => {
      const header = document.querySelector('[data-slot="context-sidebar"] [data-slot="context-header"]');
      const rows = [...document.querySelectorAll('[data-slot="data-row"]')];
      const row = rows[0];
      return {
        headerHeight: header.getBoundingClientRect().height,
        edges: rows.filter((each) => {
          const before = getComputedStyle(each, "::before");
          return before.width !== "auto" && parseFloat(before.width) < 8;
        }).length,
        rowHeight: row.getBoundingClientRect().height,
        rowSelectedFill: getComputedStyle(
          document.querySelector('[data-slot="data-row"][aria-current="true"]') ?? row,
          "::before"
        ).backgroundColor,
      };
    })()`)
  );

// Which rows draw a ring (a box-shadow on their highlight), by position.
const ringed = async (browser: Browser) =>
  Schema.decodeUnknownSync(Schema.Array(Schema.Number))(
    await browser.evaluate(`(() =>
      [...document.querySelectorAll('[data-slot="data-row"]')]
        .map((row, index) => [index, getComputedStyle(row, "::before").boxShadow])
        .filter(([, shadow]) => shadow !== "none")
        .map(([index]) => index)
    )()`)
  );

describe("the inbox", { serial: true }, () => {
  test("a member's published posts get comments", async ({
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

    // Publishes a post now and answers its id on the fake platform, once
    // the post went out.
    const published = async (said: string): Promise<string> => {
      let platformPostId = "";

      await app.open(`/${workspaceId}/posts/new`);
      await expect(screen.getByRole("heading", "New post")).toBeVisible();
      await screen.getByLabel(handle).tap();
      await screen.getByRole("textbox", "Text for all channels").fill(said);
      await screen.getByRole("button", "Publish now").tap();
      await expect
        .poll(
          async () => {
            const { posts } = await serverJson(
              "/test/platform",
              PlatformSchema
            );

            platformPostId =
              posts.find((post) => post.kind === "post" && post.text === said)
                ?.platformPostId ?? "";

            return platformPostId;
          },
          { timeout: 60_000 }
        )
        .not.toBe("");

      return platformPostId;
    };

    const first = await published(firstText);
    const second = await published(secondText);

    const planted = await Promise.all(
      [
        { on: first, said: "Do you deliver on Sundays?" },
        { on: first, said: "Is the shop open on holidays?" },
        { on: second, said: "Which flour do you use?" },
      ].map(
        async ({ on, said }, index) =>
          await testRoute("/test/inbox/comments", {
            platformCommentId: `comment-${run}-${String(index)}`,
            platformPostId: on,
            text: said,
          })
      )
    );

    expect(planted.every((answer) => answer.ok)).toBe(true);

    const ran = await testRoute("/test/jobs/inboxComments", {});

    expect(ran.ok).toBe(true);
  });

  test("lists the threads in the contextual sidebar under the Inbox header, filters them in the Filter popover and orders them in Display", async ({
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
      .toBe(2);

    const views = screen.getByRole("navigation", "Inbox lists");
    await expect(views.getByRole("link", "Comments 2")).toHaveAttribute(
      "aria-current",
      "page"
    );
    await expect(screen.getByText("2 of 2 waiting")).toBeVisible();
    await expect(screen.getByText("1 of 1 waiting")).toBeVisible();
    // No native select, no sort chips in the bar.
    await expect(browser.locator("select")).toHaveCount(0);
    await expect(screen.getByRole("button", "Newest first")).toBeHidden();

    // The list is the Inbox context's: its header row (28px) with the
    // title, the panel showing the empty detail beside it at 292px.
    const sidebar = screen.getByRole("complementary", "Inbox");
    await expect(sidebar.getByText("Inbox", { exact: true })).toBeVisible();
    await expect(
      screen.getByRole("main").getByText("Nothing open")
    ).toBeVisible();

    const layout = await layoutNow(browser);
    expect(layout.headerHeight).toBe(28);
    expect(layout.rowHeight).toBe(50);

    // Comments, Reviews, and Messages fit on ONE horizontal line inside the
    // 244px contextual sidebar without wrapping, overflowing, or truncating
    // any label span (including with two-digit non-zero counts on all 3 tabs)
    // in both English and French.
    const measureInboxTabs = async () =>
      Schema.decodeUnknownSync(
        Schema.Struct({
          allInside: Schema.Boolean,
          noLiveTruncation: Schema.Boolean,
          noAllCountsTruncation: Schema.Boolean,
          singleLine: Schema.Boolean,
          tabCount: Schema.Number,
        })
      )(
        await browser.evaluate(`(() => {
          const sidebarEl = document.querySelector('[data-slot="context-sidebar"]');
          const sidebarBox = sidebarEl.getBoundingClientRect();
          const tabEls = [...sidebarEl.querySelectorAll('[data-slot="view-tab"]')];
          const tabs = tabEls.map((el) => el.getBoundingClientRect());
          const tops = tabs.map((t) => Math.round(t.top));
          const noTrunc = (els) =>
            els.every((el) => {
              const labelSpan = el.querySelector('span:not([data-slot="view-tab-count"])');
              return labelSpan !== null && labelSpan.scrollWidth <= labelSpan.clientWidth + 0.5;
            });
          const noLiveTruncation = noTrunc(tabEls);

          // Also verify worst-case non-zero counts (12 / 4 / 9) on all 3 tabs
          // inside an identical-width clone so zero ellipsis truncation holds
          // when every tab shows a waiting/unread badge simultaneously.
          const toolbar = sidebarEl.querySelector('[data-slot="context-toolbar"]');
          const nav = toolbar.querySelector('[data-slot="view-tabs"]');
          const clone = nav.cloneNode(true);
          const counts = ["12", "4", "9"];
          const cloneTabs = [...clone.querySelectorAll('[data-slot="view-tab"]')];
          cloneTabs.forEach((tab, index) => {
            let badge = tab.querySelector('[data-slot="view-tab-count"]');
            if (!badge) {
              badge = document.createElement("span");
              badge.setAttribute("data-slot", "view-tab-count");
              badge.className = "shrink-0 text-micro font-normal text-ink-muted tabular-nums";
              tab.append(" ", badge);
            }
            badge.textContent = counts[index] ?? "9";
          });
          toolbar.append(clone);
          const noAllCountsTruncation = noTrunc(cloneTabs);
          clone.remove();

          return {
            allInside: tabs.every((t) => t.left >= sidebarBox.left && t.right <= sidebarBox.right + 1),
            noAllCountsTruncation,
            noLiveTruncation,
            singleLine: tabs.length === 3 && Math.max(...tops) - Math.min(...tops) <= 2,
            tabCount: tabs.length,
          };
        })()`)
      );

    expect(await measureInboxTabs()).toEqual({
      allInside: true,
      noAllCountsTruncation: true,
      noLiveTruncation: true,
      singleLine: true,
      tabCount: 3,
    });

    // Check French locale ("Commentaires 12", "Avis 4", "Messages 9") too,
    // then return to the English inbox for the rest of the journey.
    await app.open(`/fr/${workspaceId}/inbox`);
    await expect(
      browser.locator('[data-slot="context-sidebar"] [data-slot="view-tab"]')
    ).toHaveCount(3);
    expect(await measureInboxTabs()).toEqual({
      allInside: true,
      noAllCountsTruncation: true,
      noLiveTruncation: true,
      singleLine: true,
      tabCount: 3,
    });
    await app.open(`/${workspaceId}/inbox`);
    await expect(browser.locator('[data-slot="data-row"]')).toHaveCount(2);

    // Inbox rows in the 244px sidebar own their horizontal inset and let the
    // date fit its text, giving the title and waiting count generous room.
    const rowReadability = Schema.decodeUnknownSync(
      Schema.Struct({
        subtitleOverflows: Schema.Boolean,
        titleWidth: Schema.Number,
      })
    )(
      await browser.evaluate(`(() => {
        const row = document.querySelector('[data-slot="context-sidebar"] [data-slot="data-row"]');
        const subtitle = row.querySelector('[data-slot="data-row-subtitle"]');
        const title = subtitle.previousElementSibling;
        return {
          subtitleOverflows: subtitle.scrollWidth > subtitle.clientWidth + 1,
          titleWidth: Math.round(title.getBoundingClientRect().width),
        };
      })()`)
    );

    expect(rowReadability.titleWidth).toBeGreaterThanOrEqual(100);
    expect(rowReadability.subtitleOverflows).toBe(false);

    // A short window: the rows scroll under the views, which stay 70px
    // down the sidebar (16 + 28 + 26).
    await browser.setViewport({ height: 160, width: 1440 });
    const scrollRows = `document.querySelector('[data-slot="context-sidebar"] [data-slot="context-list-scroll"]')`;
    await browser.evaluate(`${scrollRows}.scrollTop = 200`);

    const scrolled = Schema.decodeUnknownSync(
      Schema.Struct({ tabsTop: Schema.Number, scrollTop: Schema.Number })
    )(
      await browser.evaluate(`(() => {
        const aside = document.querySelector('[data-slot="context-sidebar"]');
        const tabs = aside.querySelector('[data-slot="view-tabs"]');
        return {
          tabsTop: tabs.getBoundingClientRect().top - aside.getBoundingClientRect().top,
          scrollTop: ${scrollRows}.scrollTop,
        };
      })()`)
    );

    expect(scrolled.scrollTop).toBeGreaterThan(0);
    expect(scrolled.tabsTop).toBe(70);
    await browser.setViewport({ height: 900, width: 1440 });

    // Filter: the channel's pill, named with its platform, narrows the list
    // and goes in the address.
    await screen.getByRole("button", "Filters").tap();
    await screen
      .getByRole("group", "Channel")
      .getByRole("button", /on Mastodon$/u)
      .tap();
    await expect(browser).toHaveURL(new RegExp(`channel=${channelId}`, "u"));
    await screen.getByRole("button", "Waiting for an answer").tap();
    await expect(browser).toHaveURL(/status=waiting/u);
    await expect(browser.locator('[data-slot="data-row"]')).toHaveCount(2);
    await browser.keyboard.press("Escape");
    await expect(screen.getByRole("button", "Filters")).toBeFocused();

    // Display: the ordering is a segmented control.
    await screen.getByRole("button", "Display").tap();
    await screen.getByRole("button", "Needs reply first").tap();
    await browser.keyboard.press("Escape");
    await expect(browser.locator('[data-slot="data-row"]')).toHaveCount(2);

    // Narrowing the viewport to <= 880px closes (unmounts) an open sidebar
    // Filter popover so it never stays active inside a display:none aside.
    await screen.getByRole("button", "Filters").tap();
    const searchInput = screen.getByRole("searchbox", "Filter");
    await expect(searchInput).toBeVisible();
    await searchInput.fill("no-such-channel-xyz");
    await expect(browser.locator('[data-slot="data-row"]')).toHaveCount(0);
    await browser.setViewport({ height: 900, width: 800 });
    await expect(browser.locator('input[type="search"]')).toHaveCount(0);
    await browser.setViewport({ height: 900, width: 1440 });
    await expect(searchInput).toBeHidden();

    // Leaving Inbox and coming back via the rail resets non-URL Filter prefs.
    const rail = screen.getByRole("navigation", "Main navigation");
    await rail.getByRole("link", "Home").tap();
    await expect(browser).toHaveURL(`/${workspaceId}`);
    await rail.getByRole("link", "Inbox").tap();
    await expect(browser.locator('[data-slot="data-row"]')).toHaveCount(2);
  });

  test("after a shortcut no row rings; the focused row alone does, and the ring follows Tab", async ({
    app,
    browser,
  }) => {
    await app.open(`/${workspaceId}/inbox`);
    await expect(browser.locator('[data-slot="data-row"]')).toHaveCount(2);

    // `g i` puts the shell in the keyboard's modality.
    await browser.keyboard.press("g");
    await browser.keyboard.press("i");
    await expect(browser.locator('[data-modality="keyboard"]')).toHaveCount(1);
    const atRest = await ringed(browser);

    expect(atRest.join(",")).toBe("");

    await browser.evaluate(
      `document.querySelector('[data-slot="data-row"]').focus()`
    );
    const focused = await ringed(browser);

    expect(focused.join(",")).toBe("0");

    await browser.keyboard.press("Tab");
    const tabbed = await ringed(browser);

    expect(tabbed.join(",")).toBe("1");
  });

  test("at 800px the header's menu opens the inbox's list in the drawer; following a row closes it and opens the thread in the panel", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 900, width: 800 });
    await app.open(`/${workspaceId}/inbox`);
    await screen.getByRole("button", "Open the menu").tap();

    const drawer = screen.getByRole("dialog", "Inbox");
    await expect(drawer.getByRole("button", "Filters")).toBeVisible();
    await expect(drawer.getByRole("navigation", "Inbox lists")).toBeVisible();

    await drawer.getByRole("link", /1 of 1 waiting/u).tap();
    await expect(drawer).toBeHidden();
    await expect(browser.locator('[data-slot="comment-row"]')).toHaveCount(1);
    await browser.setViewport({ height: 900, width: 1440 });
  });

  test("opens the thread with the selected look, replies with ⌘Enter and marks the other comment answered", async ({
    browser,
    screen,
  }) => {
    const row = browser
      .locator('[data-slot="data-row"]')
      .filter({ hasText: "2 of 2 waiting" });

    await row.tap();
    await expect(row).toHaveAttribute("aria-current", "true");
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

    // The other comment: its actions are always there.
    const other = browser
      .locator('[data-slot="comment-row"]')
      .filter({ hasText: "Is the shop open on holidays?" });

    await other.getByRole("button", "Mark as answered").tap();
    await expect(other.getByText("No answer needed")).toBeVisible({
      timeout: 15_000,
    });

    // Nothing waits under this post any more: the tab counts the other.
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
      .toBe("Comments 1");
  });
});
