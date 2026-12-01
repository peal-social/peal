import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import { Schema } from "effect";

import { seedChannels } from "./support/channels.ts";
import { emailedLink } from "./support/mailpit.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// The composer's comforts, in one browser: each test starts where the
// previous one left off. Nothing goes out: "Publish now" is opened and
// left, and the draft is discarded at the end. The module loads again for
// each attempt, so a retry signs up under a new address.
const run = randomUUID();
const name = "Kim Example";

const handles = [
  "@comfort_one@social.example",
  "@comfort_two@social.example",
  "@comfort_three@social.example",
] as const;

const text = "A field note written with every comfort.";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-comforts@`);

const guest = () =>
  credentials.user("member").username.replace("@", `+${run}-comforts-guest@`);

const password = () => credentials.user("member").password;

// The document's height, how far it is scrolled, the window's height, and
// how far the page's panel still has to scroll before its end.
const DocumentSchema = Schema.Struct({
  height: Schema.Number,
  paneLeft: Schema.Number,
  scrolled: Schema.Number,
  window: Schema.Number,
});

const documentOf = `(() => { const pane = document.querySelector("main"); return { height: document.scrollingElement.scrollHeight, paneLeft: pane.scrollHeight - pane.clientHeight - pane.scrollTop, scrolled: document.scrollingElement.scrollTop, window: innerHeight }; })()`;

let workspaceId = "";

describe("the composer's comforts", { serial: true }, () => {
  test("signs up and makes a workspace with three channels", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open("/signup");
    await screen.getByLabel("Name").fill(name);
    await screen.getByLabel("Email").fill(address());
    await screen.getByLabel("Password").fill(password());
    await screen.getByRole("button", "Create my account").tap();
    await expect(screen.getByText("Check your inbox")).toBeVisible();

    // The confirmation link signs the member in.
    await browser.goto(
      await emailedLink(address(), "Confirm your email for Peal")
    );
    // The link's page confirms nothing until asked: it posts the token.
    await screen.getByRole("button", "Confirm my address").tap();
    await expect(screen.getByRole("heading", "Email confirmed")).toBeVisible();

    await app.open("/");
    ({ id: workspaceId } = await openedWorkspace(browser));
    expect(workspaceId).not.toBe("");

    // Three accounts, one after the other. The run's server bills nothing
    // (no payment provider is set), so the free tier's two do not hold it.
    await seedChannels(browser, app.baseUrl, workspaceId, handles);
  });

  test("selects every channel, then none", async ({ app, screen }) => {
    await app.open(`/${workspaceId}/posts/new`);
    await expect(screen.getByRole("heading", "New post")).toBeVisible();

    // The Channels property opens its menu, whose "All channels" ticks
    // every channel, and ticks none once they all are.
    const property = screen.getByRole("button", /^Channels /u);

    await property.tap();
    await screen.getByRole("option", /^All channels/u).tap();
    await expect(property).toHaveText(/3 channels/u);

    await screen.getByRole("option", /^All channels/u).tap();
    await expect(property).toHaveText(/Add channels/u);
    await screen.getByRole("combobox", "Search channels").press("Escape");
  });

  test("ticks a channel by pointer and by key without moving the frame", async ({
    browser,
    screen,
  }) => {
    // The composer is longer than the window: its panel scrolls, the
    // document never does. A checkbox's hidden input laid out against the
    // window, not the panel, made the document taller than the window, and
    // the frame scrolled up with it.
    const read = async () =>
      Schema.decodeUnknownSync(DocumentSchema)(
        await browser.evaluate(documentOf)
      );

    const paneLeft = async () => {
      const { paneLeft: left } = await read();

      return left;
    };

    const stays = async () => {
      const { height, scrolled, window } = await read();

      expect({ height, scrolled }).toEqual({ height: window, scrolled: 0 });
    };

    const property = screen.getByRole("button", /^Channels /u);
    const channel = screen.getByRole("option", handles[2]);

    await stays();
    await property.tap();
    await channel.tap();
    await expect(property).toHaveText(
      new RegExp(RegExp.escape(handles[2]), "u")
    );
    await stays();

    await channel.press("Enter");
    await expect(property).toHaveText(/Add channels/u);
    await screen.getByRole("combobox", "Search channels").press("Escape");
    await stays();

    // More than the panel can scroll: once the wheel has carried it to its
    // end, whatever is left would reach the document.
    await browser.mouse.move(640, 400);
    await browser.mouse.wheel(0, 3000);
    await expect.poll(paneLeft).toBeLessThanOrEqual(1);
    await stays();
  });

  test("inserts an emoji where the text was being written", async ({
    screen,
  }) => {
    const textbox = screen.getByRole("textbox", "Text for all channels");

    await textbox.fill(text);
    await screen.getByRole("button", "Insert an emoji").tap();
    await screen.getByRole("searchbox", "Search emoji").fill("rocket");
    await screen.getByRole("gridcell", "Rocket").tap();

    await expect(textbox).toHaveText(`${text}🚀`);
  });

  test("previews what each channel will receive", async ({ screen }) => {
    await screen.getByRole("button", /^Channels /u).tap();
    await screen.getByRole("option", /^All channels/u).tap();
    await screen.getByRole("combobox", "Search channels").press("Escape");

    // Preview, in the header, docks the previews in the column, beside
    // the post, until it is pressed again.
    const toggle = screen.getByRole("button", "Preview");

    await toggle.tap();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");

    const previews = screen.getByRole("region", "Previews");

    // Asked a second after they show, from the server's own check.
    await expect(previews.getByText(`${text}🚀`)).toHaveCount(handles.length);
    await expect(
      previews.getByText("Each platform lays the post out its own way.", {
        exact: false,
      })
    ).toBeVisible();

    await toggle.tap();
    await expect(previews).toBeHidden();
  });

  test("asks before publishing now, naming the channels", async ({
    screen,
  }) => {
    await screen.getByRole("button", "Publish now").tap();

    const dialog = screen.getByRole("dialog", "Publish this post now?");

    await expect(
      dialog.getByText(
        "It goes out at once and is public on these 3 channels.",
        {
          exact: false,
        }
      )
    ).toBeVisible();

    await Promise.all(
      handles.map(async (handle) => {
        await expect(dialog.getByText(handle)).toBeVisible();
      })
    );

    // Nothing goes out in a run.
    await dialog.getByRole("button", "Not now").tap();
    // A modal dialog swallows presses while it animates out, so a press
    // that closed it cannot land on the page: wait until it is gone.
    await expect(dialog).toBeHidden();
    await screen.getByRole("button", "Save as draft").tap();
    await expect(screen.getByText("Draft saved.")).toBeVisible();
  });

  test("finds the draft among all posts, and filters it out", async ({
    browser,
    screen,
  }) => {
    // Through the sidebar, as the member goes: the list waits for the
    // draft this tab saved (`#publishing/written.ts`).
    await screen
      .getByRole("navigation", "Workspace")
      .getByRole("link", "Posts")
      .tap();

    await expect(
      screen.getByRole("heading", "Posts", { level: 1 })
    ).toBeVisible();
    await expect(
      screen.getByRole("main").getByRole("link", `${text}🚀`)
    ).toBeVisible();

    // A status no tab shows is a filter, with its chip.
    await screen.getByRole("main").getByRole("button", "Filter").tap();
    await screen.getByRole("option", "Status").tap();
    await screen.getByRole("option", "Cancelled").tap();

    await expect(browser).toHaveURL(`/${workspaceId}/posts?status=cancelled`);
    await expect(
      screen.getByRole("heading", "No matching posts")
    ).toBeVisible();
    await expect(
      screen.getByRole("main").getByRole("link", `${text}🚀`)
    ).toBeHidden();

    await screen.getByRole("main").getByRole("link", "Clear").tap();
    await expect(browser).toHaveURL(`/${workspaceId}/posts`);
    await expect(
      screen.getByRole("main").getByRole("link", `${text}🚀`)
    ).toBeVisible();
  });

  test("discards the draft", async ({ screen }) => {
    await screen.getByRole("main").getByRole("link", `${text}🚀`).tap();
    await expect(screen.getByRole("heading", "Edit the draft")).toBeVisible();
    await screen.getByRole("button", "Discard the draft").tap();
    await screen
      .getByRole("dialog", "Discard this draft?")
      .getByRole("button", "Discard the draft")
      .tap();
    await expect(screen.getByText("Draft discarded.")).toBeVisible();
  });

  test("offers a pending invitation's link, for the invited address only", async ({
    app,
    screen,
  }) => {
    await app.open(`/${workspaceId}/settings/members`);
    await screen.getByLabel("Email").fill(guest());
    await screen.getByRole("button", "Send the invitation").tap();

    await expect(
      screen.getByRole("button", `Copy the invitation link for ${guest()}`)
    ).toBeVisible();
    await expect(
      screen.getByText("only the person invited can accept it", {
        exact: false,
      })
    ).toBeVisible();
  });
});
