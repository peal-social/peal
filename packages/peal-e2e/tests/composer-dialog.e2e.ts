import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import { Schema } from "effect";

import { confirmedAccount } from "./support/accounts.ts";
import { seedChannel } from "./support/channels.ts";
import { untilSettled } from "./support/settled.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// Composer modal (`c`), `/posts/new`, and `/posts/import` (DESIGN.md, Dialogs:
// Composer dialog; INTERACTIONS.md, Composer Dialog): pressing `c` or clicking
// a compose trigger opens the 750×r21 modal over the current page without
// changing the URL, focuses `#post-text` with Shift+Tab reaching `#post-title`,
// protects unsaved drafts with a discard confirmation, switches `uiSelect`
// controls with zero native selects, submits drafts/scheduled posts closing the
// modal with a toast, and expands to full-page `/posts/new`.
const run = randomUUID();
const name = "Sam Example";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-composer-dialog@`);

const password = "synthetic composer dialog journey password";
const channelHandle = `@composer-${run.slice(0, 8)}@example.test`;
const secondChannelHandle = `@composer-b-${run.slice(0, 8)}.bsky.test`;
const thirdChannelHandle = `@composer-long-${run.slice(0, 8)}-extra-long-handle-for-mobile-truncation@example.test`;

let workspaceId = "";

const pathOf = async (browser: Browser) =>
  new URL(await browser.evaluate<string>("location.href")).pathname;

const ComposerBox = Schema.Struct({
  backdropFilter: Schema.String,
  closeHeight: Schema.Number,
  closeWidth: Schema.Number,
  expandHeight: Schema.Number,
  expandWidth: Schema.Number,
  headerHeight: Schema.Number,
  nativeSelectCount: Schema.Number,
  radius: Schema.String,
  width: Schema.Number,
  y: Schema.Number,
});

const composerBoxScript = `(() => {
  const dialog = document.querySelector('[data-slot="composer-dialog"]');
  const backdrop = document.querySelector('[data-slot="composer-dialog-backdrop"]');
  const header = document.querySelector('[data-slot="composer-dialog-header"]');
  const expand = document.querySelector('[data-slot="composer-dialog-expand"]');
  const close = document.querySelector('[data-slot="composer-dialog-close"]');
  if (!dialog || !backdrop || !header || !expand || !close) return null;
  const rect = dialog.getBoundingClientRect();
  const headerRect = header.getBoundingClientRect();
  const expandRect = expand.getBoundingClientRect();
  const closeRect = close.getBoundingClientRect();
  return {
    backdropFilter: getComputedStyle(backdrop).backdropFilter,
    closeHeight: Math.round(closeRect.height),
    closeWidth: Math.round(closeRect.width),
    expandHeight: Math.round(expandRect.height),
    expandWidth: Math.round(expandRect.width),
    headerHeight: Math.round(headerRect.height),
    nativeSelectCount: dialog.querySelectorAll('select').length,
    radius: getComputedStyle(dialog).borderTopLeftRadius,
    width: Math.round(rect.width),
    y: Math.round(rect.y),
  };
})()`;

describe(
  "composer modal, /posts/new, and /posts/import",
  { serial: true },
  () => {
    test("a member opens their workspace and seeds a synthetic channel", async ({
      app,
      browser,
      screen,
    }) => {
      await confirmedAccount(app.baseUrl, {
        email: address(),
        name,
        password,
      });

      await browser.clearCookies();
      await app.open("/login");
      await screen.getByLabel("Email").fill(address());
      await screen.getByLabel("Password").fill(password);
      await screen.getByRole("main").getByRole("button", "Sign in").tap();

      ({ id: workspaceId } = await openedWorkspace(browser));
      expect(workspaceId).not.toBe("");

      await seedChannel(
        browser,
        app.baseUrl,
        workspaceId,
        channelHandle,
        "mastodon"
      );
      await seedChannel(
        browser,
        app.baseUrl,
        workspaceId,
        secondChannelHandle,
        "bluesky"
      );
    });

    test("c opens the 750px r21 composer modal over /posts in light and dark mode, focuses #post-text, Shift+Tab reaches #post-title, and clean Escape restores focus", async ({
      app,
      browser,
      screen,
    }) => {
      await browser.setViewport({ height: 900, width: 1440 });
      await app.open(`/${workspaceId}/posts`);
      await untilSettled(browser);

      const newPostButton = browser.locator(
        '[data-slot="view-bar-end"] [data-slot="button"]'
      );

      await newPostButton.focus();
      await browser.keyboard.press("c");

      const dialog = screen.getByRole("dialog", "New post");

      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveAttribute("aria-modal", "true");
      // URL stays unchanged on /posts.
      expect(await pathOf(browser)).toBe(`/${workspaceId}/posts`);
      // Focus lands in #post-text; Shift+Tab reaches #post-title directly above.
      await expect(browser.locator("#post-text")).toBeFocused();
      await browser.keyboard.press("Shift+Tab");
      await expect(browser.locator("#post-title")).toBeFocused();
      await browser.keyboard.press("Tab");
      await expect(browser.locator("#post-text")).toBeFocused();

      // Measured 750×r21 geometry at 1440×900 (13vh ≈ 117px top, 44px header, 24×24 header buttons, no blur).
      const lightBox = Schema.decodeUnknownSync(ComposerBox)(
        await browser.evaluate(composerBoxScript)
      );

      expect(lightBox).toEqual({
        backdropFilter: "none",
        closeHeight: 24,
        closeWidth: 24,
        expandHeight: 24,
        expandWidth: 24,
        headerHeight: 44,
        nativeSelectCount: 0,
        radius: "21px",
        width: 750,
        y: 117,
      });

      // Verify horizontal wrapping channel pills, flush-right single-row desktop
      // footer, unclipped `Type when` input, and `outline` `xs` upload trigger.
      const composerLayout = Schema.decodeUnknownSync(
        Schema.Struct({
          footerAlignedRight: Schema.Boolean,
          footerSingleRow: Schema.Boolean,
          pillsSideBySide: Schema.Boolean,
          typeWhenWidth: Schema.Number,
          uploadSize: Schema.NullOr(Schema.String),
          uploadVariant: Schema.NullOr(Schema.String),
        })
      )(
        await browser.evaluate(`(() => {
          const dialog = document.querySelector('[data-slot="composer-dialog"]');
          const pills = [...dialog.querySelectorAll('[data-slot="composer-channel-pill"]')];
          const pillRects = pills.map((el) => el.getBoundingClientRect());
          const footer = dialog.querySelector('[data-slot="composer-footer"]');
          const footerRect = footer.getBoundingClientRect();
          const footerBtns = [...footer.querySelectorAll('[data-slot="button"]')].map((el) =>
            el.getBoundingClientRect()
          );
          const typeWhen = dialog.querySelector('#composer-date-phrase');
          const uploadLabel = dialog.querySelector('label[data-slot="button"]');
          return {
            footerAlignedRight:
              footerBtns.length === 3 &&
              footerBtns[0].left > footerRect.left + footerRect.width / 3 &&
              Math.abs(footerRect.right - 24 - footerBtns[2].right) <= 4,
            footerSingleRow:
              footerBtns.length === 3 &&
              Math.abs(footerBtns[0].top - footerBtns[2].top) <= 2,
            pillsSideBySide:
              pillRects.length >= 2 &&
              Math.abs(pillRects[0].top - pillRects[1].top) <= 2 &&
              pillRects[1].left > pillRects[0].right - 1,
            typeWhenWidth: typeWhen ? Math.round(typeWhen.getBoundingClientRect().width) : 0,
            uploadSize: uploadLabel ? uploadLabel.getAttribute("data-size") : null,
            uploadVariant: uploadLabel ? uploadLabel.getAttribute("data-variant") : null,
          };
        })()`)
      );

      expect(composerLayout.pillsSideBySide).toBe(true);
      expect(composerLayout.footerSingleRow).toBe(true);
      expect(composerLayout.footerAlignedRight).toBe(true);
      expect(composerLayout.typeWhenWidth).toBeGreaterThanOrEqual(380);
      expect(composerLayout.uploadSize).toBe("xs");
      expect(composerLayout.uploadVariant).toBe("outline");

      // Dark mode keeps identical geometry with no backdrop blur.
      await browser.evaluate(`document.documentElement.classList.add("dark")`);

      const darkBox = Schema.decodeUnknownSync(ComposerBox)(
        await browser.evaluate(composerBoxScript)
      );

      expect(darkBox).toEqual(lightBox);
      await browser.evaluate(
        `document.documentElement.classList.remove("dark")`
      );

      // Underlying shortcuts (`[`, `g h`) do not fire while composer modal is open,
      // even when focus is on a non-editable control inside the modal.
      await dialog.getByRole("button", "Close").focus();
      await browser.keyboard.press("[");
      await browser.keyboard.press("g");
      await browser.keyboard.press("h");
      await expect(dialog).toBeVisible();
      expect(await pathOf(browser)).toBe(`/${workspaceId}/posts`);

      // Clean Escape closes immediately and restores focus to the trigger.
      await browser.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(newPostButton).toBeFocused();
      expect(await pathOf(browser)).toBe(`/${workspaceId}/posts`);

      // Seed a second Mastodon channel to cover multi-channel platform groups
      // (`group.channels.length > 1`): verify group checkbox indeterminate
      // (`aria-checked="mixed"`) when 1 of 2 channels is chosen, toggling all on
      // and off cleanly, and pills wrapping side by side inside the group.
      await seedChannel(
        browser,
        app.baseUrl,
        workspaceId,
        thirdChannelHandle,
        "mastodon"
      );
      await app.open(`/${workspaceId}/posts`);
      await untilSettled(browser);
      await browser.keyboard.press("c");
      await expect(dialog).toBeVisible();

      const groupCheckbox = browser.locator("#composer-group-mastodon");
      await expect(groupCheckbox).toBeVisible();
      await expect(groupCheckbox).toHaveAttribute("aria-checked", "false");

      await dialog.getByLabel(channelHandle).tap();
      await expect(groupCheckbox).toHaveAttribute("aria-checked", "mixed");

      await groupCheckbox.tap();
      await expect(groupCheckbox).toHaveAttribute("aria-checked", "true");

      await groupCheckbox.tap();
      await expect(groupCheckbox).toHaveAttribute("aria-checked", "false");

      await browser.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    });

    test("dirty Escape opens discard confirmation; Keep editing preserves draft, Discard draft closes both; uiSelect works inside the modal with zero native selects", async ({
      app,
      browser,
      screen,
    }) => {
      await browser.setViewport({ height: 900, width: 1440 });
      await app.open(`/${workspaceId}/posts`);
      await untilSettled(browser);

      const newPostButton = browser.locator(
        '[data-slot="view-bar-end"] [data-slot="button"]'
      );

      await newPostButton.tap();

      const dialog = screen.getByRole("dialog", "New post");

      await expect(dialog).toBeVisible();
      await expect(browser.locator("#post-text")).toBeFocused();
      await browser.locator("#post-text").fill("Unsaved synthetic draft text.");

      // Open Writing Assistant and switch tone via uiSelect; Escape closes only the select.
      await dialog.getByRole("button", "Assistant").tap();
      expect(
        await browser.evaluate<number>(
          `document.querySelectorAll('[data-slot="composer-dialog"] select').length`
        )
      ).toBe(0);

      const toneSelect = dialog.getByRole("combobox", "Tone");

      await expect(toneSelect).toBeVisible();
      await toneSelect.tap();
      await screen.getByRole("option", "Friendly").tap();
      await expect(toneSelect).toContainText("Friendly");

      // Open Poll and check duration uiSelect (Escape closes only the select popup, not the modal).
      await dialog.getByRole("button", "Add a poll").tap();
      const durationSelect = dialog.getByRole("combobox", "Open for");

      await durationSelect.tap();
      await browser.keyboard.press("Escape");
      await expect(dialog).toBeVisible();

      // Dirty Escape from #post-text opens discard confirm focused on safe answer ("Keep editing").
      await browser.locator("#post-text").focus();
      await browser.keyboard.press("Escape");
      const confirm = screen.getByRole("alertdialog", "Discard draft?");

      await expect(confirm).toBeVisible();
      await expect(confirm.getByRole("button", "Keep editing")).toBeFocused();

      // Clicking "Keep editing" dismisses only the discard confirm, keeps the draft, and restores focus to #post-text.
      await confirm.getByRole("button", "Keep editing").tap();
      await expect(confirm).toBeHidden();
      await expect(dialog).toBeVisible();
      await expect(browser.locator("#post-text")).toBeFocused();
      await expect(browser.locator("#post-text")).toHaveValue(
        "Unsaved synthetic draft text."
      );

      // Confirming "Discard draft" closes both dialogs and restores focus to the trigger (`newPostButton`).
      await browser.keyboard.press("Escape");
      await expect(confirm).toBeVisible();
      await confirm.getByRole("button", "Discard draft").tap();
      await expect(confirm).toBeHidden();
      await expect(dialog).toBeHidden();
      await expect(newPostButton).toBeFocused();
      expect(await pathOf(browser)).toBe(`/${workspaceId}/posts`);

      // Cmd/Ctrl+K -> "New post" closes palette, waits for settle, opens composer modal,
      // and Escape restores focus to what had it before the palette (`newPostButton`).
      await newPostButton.focus();
      await browser.keyboard.press("ControlOrMeta+k");
      await expect(screen.getByRole("dialog", "Command menu")).toBeVisible();
      await screen
        .getByRole("listbox")
        .getByRole("option", /^New post/u)
        .tap();
      await expect(dialog).toBeVisible();
      await expect(browser.locator("#post-text")).toBeFocused();
      expect(await pathOf(browser)).toBe(`/${workspaceId}/posts`);
      await browser.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(newPostButton).toBeFocused();
    });

    test("saving a draft and scheduling from the modal closes it, stays on /posts, and shows the confirmation toast", async ({
      app,
      browser,
      screen,
    }) => {
      await browser.setViewport({ height: 900, width: 1440 });
      await app.open(`/${workspaceId}/posts`);
      await untilSettled(browser);

      // Save draft from modal
      await browser
        .locator('[data-slot="view-bar-end"] [data-slot="button"]')
        .tap();

      const dialog = screen.getByRole("dialog", "New post");

      await expect(dialog).toBeVisible();
      await dialog.getByLabel(channelHandle).tap();
      await browser.locator("#post-text").fill("Draft saved from modal.");
      await dialog.getByRole("button", "Save as draft").tap();

      await expect(dialog).toBeHidden();
      await expect(screen.getByText("Draft saved.")).toBeVisible();
      expect(await pathOf(browser)).toBe(`/${workspaceId}/posts`);

      // Schedule from modal (Schedule button disabled until a valid future time is entered)
      await browser
        .locator('[data-slot="view-bar-end"] [data-slot="button"]')
        .tap();
      await expect(dialog).toBeVisible();
      await dialog.getByLabel(channelHandle).tap();
      await browser.locator("#post-text").fill("Scheduled from modal.");

      const scheduleButton = dialog.getByRole("button", "Schedule");

      await expect(scheduleButton).toBeDisabled();
      await dialog.getByLabel("When").fill("2030-06-15T10:30");
      await expect(scheduleButton).toBeEnabled();
      await scheduleButton.tap();

      await expect(dialog).toBeHidden();
      await expect(screen.getByText(/Post scheduled for/u)).toBeVisible();
      expect(await pathOf(browser)).toBe(`/${workspaceId}/posts`);
    });

    test("Expand navigates to full-page /posts/new which focuses #post-text on mount; /posts/import uses the 640px column", async ({
      app,
      browser,
      screen,
    }) => {
      await browser.setViewport({ height: 900, width: 1440 });
      await app.open(`/${workspaceId}/posts`);
      await untilSettled(browser);

      await browser.keyboard.press("c");
      const dialog = screen.getByRole("dialog", "New post");

      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", "Expand to full page").tap();

      await expect(dialog).toBeHidden();
      await expect
        .poll(async () => await pathOf(browser))
        .toBe(`/${workspaceId}/posts/new`);
      await expect(browser.locator("#post-text")).toBeFocused();
      expect(
        await browser.evaluate<number>(
          `document.querySelectorAll('#post-text').length`
        )
      ).toBe(1);

      // Pressing `c` while already on /:ws/posts/new does not open a duplicate modal.
      await browser.locator("h1").focus();
      await browser.keyboard.press("c");
      await expect(dialog).toBeHidden();
      expect(
        await browser.evaluate<number>(
          `document.querySelectorAll('#post-text').length`
        )
      ).toBe(1);

      const cardWidth = await browser.evaluate<number>(
        `Math.round(document.querySelector('[data-slot="post-composer-card"]').getBoundingClientRect().width)`
      );

      expect(cardWidth).toBe(750);

      // SettingsDialog + Cmd/Ctrl+K -> "New post" navigates cleanly to /posts/new without stacking.
      await app.open(`/${workspaceId}/settings/account`);
      await untilSettled(browser);
      await expect(screen.getByRole("dialog", "Profile")).toBeVisible();
      await browser.keyboard.press("ControlOrMeta+k");
      await expect(screen.getByRole("dialog", "Command menu")).toBeVisible();
      await screen
        .getByRole("listbox")
        .getByRole("option", /^New post/u)
        .tap();
      await expect
        .poll(async () => await pathOf(browser))
        .toBe(`/${workspaceId}/posts/new`);
      await expect(screen.getByRole("dialog", "Profile")).toBeHidden();
      await expect(dialog).toBeHidden();
      await expect(browser.locator("#post-text")).toBeFocused();

      // /posts/import renders the 640px column cleanly without tint wash.
      await app.open(`/${workspaceId}/posts/import`);
      await untilSettled(browser);

      const importColumn = await browser.evaluate<number>(
        `Math.round(document.querySelector('[data-slot="file-drop"]').getBoundingClientRect().width)`
      );

      expect(importColumn).toBeLessThanOrEqual(640);
      expect(importColumn).toBeGreaterThanOrEqual(560);
    });

    test("below 640px the mobile compose button opens a full-screen sheet; French locale localizes header and discard copy", async ({
      app,
      browser,
      screen,
    }) => {
      // Switch account language to French via Preferences (signed-in routes follow user locale).
      await browser.setViewport({ height: 900, width: 1440 });
      await app.open(`/${workspaceId}/settings/account/preferences`);

      const preferences = screen.getByRole("dialog", "Preferences");
      const language = preferences.getByRole("combobox", "Language");

      await expect(language).toBeVisible({ timeout: 15_000 });
      await language.tap();
      await screen.getByRole("option", "Français").tap();
      await expect(
        screen
          .getByRole("dialog", "Préférences")
          .getByRole("combobox", "Langue")
      ).toBeVisible({ timeout: 20_000 });

      // Verify `Type when` fits its French placeholder unclipped at desktop width.
      await browser.setViewport({ height: 800, width: 1280 });
      await app.open(`/fr/${workspaceId}/posts`);
      await untilSettled(browser);
      await browser.keyboard.press("c");

      const frDesktopDialog = screen.getByRole(
        "dialog",
        "Nouvelle publication"
      );

      await expect(frDesktopDialog).toBeVisible();

      const frTypeWhen = Schema.decodeUnknownSync(
        Schema.Struct({
          placeholderFits: Schema.Boolean,
          placeholderLength: Schema.Number,
          width: Schema.Number,
        })
      )(
        await browser.evaluate(`(() => {
          const input = document.querySelector('#composer-date-phrase');
          if (!input) return { placeholderFits: false, placeholderLength: 0, width: 0 };
          const style = getComputedStyle(input);
          const canvas = document.createElement("canvas");
          const ctx = canvas.getContext("2d");
          ctx.font = style.font;
          const textWidth = ctx.measureText(input.placeholder).width;
          const available = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
          return {
            placeholderFits: textWidth <= available + 2,
            placeholderLength: input.placeholder.length,
            width: Math.round(input.getBoundingClientRect().width),
          };
        })()`)
      );

      expect(frTypeWhen.placeholderLength).toBeGreaterThan(35);
      expect(frTypeWhen.width).toBeGreaterThanOrEqual(380);
      expect(frTypeWhen.placeholderFits).toBe(true);

      await browser.keyboard.press("Escape");
      await expect(frDesktopDialog).toBeHidden();

      await browser.setViewport({ height: 844, width: 390 });
      await app.open(`/fr/${workspaceId}/posts`);
      await untilSettled(browser);

      await browser.locator('[data-slot="bottom-bar-compose"]').tap();

      const dialog = screen.getByRole("dialog", "Nouvelle publication");

      await expect(dialog).toBeVisible();
      await expect(browser.locator("#post-text")).toBeFocused();

      const sheet = Schema.decodeUnknownSync(
        Schema.Struct({
          height: Schema.Number,
          noOverflow: Schema.Boolean,
          pillsFitViewport: Schema.Boolean,
          radius: Schema.String,
          width: Schema.Number,
        })
      )(
        await browser.evaluate(`(() => {
        const el = document.querySelector('[data-slot="composer-dialog"]');
        const rect = el.getBoundingClientRect();
        const pills = [...el.querySelectorAll('[data-slot="composer-channel-pill"]')];
        const pillsFitViewport = pills.length > 0 && pills.every((pill) => {
          const p = pill.getBoundingClientRect();
          return p.right <= rect.right + 1;
        });
        return {
          height: Math.round(rect.height),
          noOverflow: el.scrollWidth <= el.clientWidth + 1,
          pillsFitViewport,
          radius: getComputedStyle(el).borderTopLeftRadius,
          width: Math.round(rect.width),
        };
      })()`)
      );

      expect(sheet).toEqual({
        height: 844,
        noOverflow: true,
        pillsFitViewport: true,
        radius: "0px",
        width: 390,
      });

      await browser.locator("#post-text").fill("Brouillon synthétique.");
      await dialog.getByRole("button", "Fermer").tap();

      const confirm = screen.getByRole(
        "alertdialog",
        "Abandonner le brouillon\u00A0?"
      );

      await expect(confirm).toBeVisible();
      await expect(
        confirm.getByRole("button", "Continuer à écrire")
      ).toBeFocused();
      await confirm.getByRole("button", "Abandonner le brouillon").tap();
      await expect(dialog).toBeHidden();

      // French Home quick-action descriptions wrap cleanly without mid-word
      // ellipsis at both 1280×800 desktop and 390×844 mobile.
      await app.open(`/fr/${workspaceId}`);
      await untilSettled(browser);

      const measureFrQuickActions = async (width: number, height: number) => {
        await browser.setViewport({ height, width });

        return Schema.decodeUnknownSync(
          Schema.Struct({
            count: Schema.Number,
            unclipped: Schema.Boolean,
          })
        )(
          await browser.evaluate(`(() => {
            const details = [...document.querySelectorAll('[data-slot="quick-action-detail"]')];
            const unclipped = details.every((el) => {
              const style = getComputedStyle(el);
              return (
                style.textOverflow !== "ellipsis" &&
                el.scrollWidth <= el.clientWidth + 1
              );
            });
            return { count: details.length, unclipped };
          })()`)
        );
      };

      const frDesktop = await measureFrQuickActions(1280, 800);
      const frMobile = await measureFrQuickActions(390, 844);

      expect(frDesktop.count).toBeGreaterThan(0);
      expect(frDesktop.unclipped).toBe(true);
      expect(frMobile.count).toBeGreaterThan(0);
      expect(frMobile.unclipped).toBe(true);
    });
  }
);
