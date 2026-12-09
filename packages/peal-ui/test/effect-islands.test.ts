import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, Story, TestHost } from "effect/ui/testing";
import { rateCard } from "peal-contract/rate-card";
import { AccountPricerIsland } from "../src/effect/island-account-pricer.ts";
import { CodeBlockIsland } from "../src/effect/island-code-block.ts";
import { ConnectMenuIsland } from "../src/effect/island-connect-menu.ts";
import { FaqSectionIsland } from "../src/effect/island-faq.ts";
import { SiteFooterIsland } from "../src/effect/island-footer.ts";
import { SiteHeaderIsland } from "../src/effect/island-header.ts";
import { HeroStageIsland } from "../src/effect/island-hero-stage.ts";
import { RateCardIsland } from "../src/effect/island-rate-card.ts";
import { encodeHighlighted } from "../src/lib/highlighted-code.ts";
import { PricingChanged } from "../src/lib/site/measurement/pricing-changed.ts";

const firstMatch = (locator: Locator.Locator): Locator.Locator =>
  Locator.make(`${locator.description}[0]`, (root) => {
    const match = Locator.all(root, locator)[0];

    return match === undefined ? [] : [match];
  });

const pricerBands = rateCard.prices.usd.accounts.bands.map((band) => ({
  monthly: band.monthly,
  upTo: band.upTo,
}));

const samplePricerProps = {
  bands: pricerBands,
  cta: { href: "/signup", label: "Start free" },
  initial: 3,
  locale: "en-US",
  max: 500,
  sidePlans: [
    {
      action: { href: "/self-host", label: "Self-host" },
      items: ["Unlimited workspaces"],
      line: "Run on your own server",
      price: "$0",
      title: "Self-hosted",
    },
  ],
  text: {
    average: "{price} avg / account",
    cloud: {
      line: "Managed cloud",
      title: "Cloud",
    },
    decrease: "Decrease accounts",
    excluded: "Excludes tax",
    free: "Free",
    increase: "Increase accounts",
    label: "Connected accounts",
    last: "{from}+",
    perAccount: "{price} / account",
    perMonth: "/mo",
    range: "{from}–{to}",
    valueText: "{count} accounts",
  },
};

const sampleCodeProps = {
  copied: "Copied",
  copy: "Copy",
  label: "SDK language",
  samples: [
    {
      filename: "publish.ts",
      highlighted: encodeHighlighted([[{ text: "const x = 1;" }]]),
      label: "TypeScript",
      value: "ts",
    },
    {
      filename: "publish.sh",
      highlighted: encodeHighlighted([[{ text: "curl https://peal.social/api/v1/posts" }]]),
      label: "cURL",
      value: "curl",
    },
  ],
};

describe("peal-ui Effect UI islands (HtmlPlay, HtmlScene, Story.fromLog, TestClock)", () => {
  it.effect(
    "AccountPricerIsland steps, clamps at zero, debounces PricingChanged via seq, and replays purely",
    () =>
      Effect.gen(function* () {
        const dispatched: Array<{ readonly accounts: number; readonly band: number }> = [];
        const onPricingChanged = (event: Event) => {
          if (event instanceof PricingChanged) {
            dispatched.push({ accounts: event.detail.accounts, band: event.detail.band });
          }
        };

        globalThis.addEventListener(PricingChanged.type, onPricingChanged);

        try {
          const play = yield* HtmlPlay.make(AccountPricerIsland, samplePricerProps);
          const countInput = HtmlLocator.role("spinbutton", { name: "Connected accounts" });
          const increase = HtmlLocator.role("button", { name: "Increase accounts" });
          const decrease = HtmlLocator.role("button", { name: "Decrease accounts" });

          yield* play.expect(countInput).toHaveValue("3");
          yield* play.expect(decrease).toBeDisabled(false);

          // Two rapid clicks within the 2s debounce window must coalesce into one PricingChanged event.
          yield* play.click(increase);
          yield* play.click(increase);
          yield* play.expect(countInput).toHaveValue("5");

          yield* TestClock.adjust("1 second");
          yield* TestHost.settle;
          expect(dispatched).toHaveLength(0);

          yield* TestClock.adjust("2 seconds");
          yield* TestHost.settle;
          expect(dispatched).toHaveLength(1);
          expect(dispatched[0]?.accounts).toBe(5);

          // Typing 0 clamps and disables the decrease button so accounts cannot go negative.
          yield* play.type(countInput, "0");
          yield* play.expect(countInput).toHaveValue("0");
          yield* play.expect(decrease).toBeDisabled(true);

          // Pure replay verifies update() has zero hidden impurity.
          const replay = Story.fromLog(AccountPricerIsland, play.root.log());
          expect(replay.divergence).toBeUndefined();
        } finally {
          globalThis.removeEventListener(PricingChanged.type, onPricingChanged);
        }
      }).pipe(Effect.provide(TestHost.layer({ flush: { seed: 7 } })), Effect.scoped),
  );

  it.effect(
    "CodeBlockIsland switches language tabs, copies active tab text, and resets Copied after 2s",
    () =>
      Effect.gen(function* () {
        const copiedTexts: string[] = [];
        const prevNavigator = globalThis.navigator;

        Object.defineProperty(globalThis, "navigator", {
          configurable: true,
          value: {
            clipboard: {
              writeText: async (text: string) => {
                copiedTexts.push(text);
              },
            },
          },
          writable: true,
        });

        try {
          const play = yield* HtmlPlay.make(CodeBlockIsland, sampleCodeProps);
          const tsTab = HtmlLocator.role("tab", { name: "TypeScript" });
          const curlTab = HtmlLocator.role("tab", { name: "cURL" });
          const copyBtn = HtmlLocator.role("button", { name: "Copy" });

          yield* play.expect(tsTab).toHaveAttribute("aria-selected", "true");
          yield* play.expect(Locator.text("const x = 1;")).toExist();

          // Switch to cURL tab and verify code panel updates.
          yield* play.click(curlTab);
          yield* play.expect(curlTab).toHaveAttribute("aria-selected", "true");
          yield* play.expect(Locator.text("curl https://peal.social/api/v1/posts")).toExist();

          // Click Copy: copies active tab's plain text, flips label to Copied, then resets after 2s.
          yield* play.click(copyBtn);
          expect(copiedTexts).toEqual(["curl https://peal.social/api/v1/posts"]);
          yield* play.expect(HtmlLocator.role("button", { name: "Copied" })).toExist();

          yield* TestClock.adjust("2 seconds");
          yield* TestHost.settle;
          yield* play.expect(HtmlLocator.role("button", { name: "Copy" })).toExist();
        } finally {
          Object.defineProperty(globalThis, "navigator", {
            configurable: true,
            value: prevNavigator,
            writable: true,
          });
        }
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "ConnectMenuIsland keeps popover unmounted in SSR, toggles cleanly, and copies setup prompt",
    () =>
      Effect.gen(function* () {
        const props = {
          clients: [
            { href: "https://example.com/claude", icon: "claude" as const, name: "Claude" },
            { href: "https://example.com/cursor", icon: "cursor" as const, name: "Cursor" },
          ],
          label: "Connect Peal",
          place: "hero" as const,
          setup: {
            copied: "Prompt copied",
            label: "Copy setup prompt",
            prompt: "Connect Peal MCP at https://peal.social/mcp",
          },
        };

        const ssr = yield* HtmlServer.renderToHtml(ConnectMenuIsland, props, {
          budget: 0,
          static: true,
        });

        expect(ssr.html).toContain("Connect Peal");
        expect(ssr.html).not.toContain('role="dialog"');
        expect(ssr.html).not.toContain('role="menuitem"');
        expect(ssr.html).not.toContain("Claude");

        const play = yield* HtmlPlay.make(ConnectMenuIsland, props);
        const trigger = HtmlLocator.role("button", { name: "Connect Peal" });
        const popup = HtmlLocator.role("dialog");

        yield* play.expect(popup).toBeAbsent();
        yield* play.click(trigger);
        yield* play.expect(popup).toExist();
        yield* play.expect(HtmlLocator.role("menuitem", { name: "Claude" })).toExist();
        yield* play.expect(HtmlLocator.role("menuitem", { name: "Copy setup prompt" })).toExist();

        // Toggling trigger again dismisses the popover cleanly.
        yield* play.click(trigger);
        yield* play.expect(popup).toBeAbsent();

        const replay = Story.fromLog(ConnectMenuIsland, play.root.log());
        expect(replay.divergence).toBeUndefined();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("FaqSectionIsland opens questions across distinct groups without closing others", () =>
    Effect.gen(function* () {
      const props = {
        groups: [
          {
            questions: [
              { answer: "Yes, AGPL-3.0-only.", question: "Is Peal open source?" },
              { answer: "Two accounts are free.", question: "Is there a free tier?" },
            ],
            title: "Licensing",
          },
          {
            questions: [{ answer: "Use our MCP server.", question: "Can agents schedule posts?" }],
            title: "Automation",
          },
        ],
        label: "FAQ",
        title: { text: "Frequently asked" },
      };

      const play = yield* HtmlPlay.make(FaqSectionIsland, props);
      const q1 = HtmlLocator.role("button", { name: "Is Peal open source?" });
      const q2 = HtmlLocator.role("button", { name: "Can agents schedule posts?" });

      yield* play.expect(Locator.text("Yes, AGPL-3.0-only.")).toBeAbsent();
      yield* play.expect(Locator.text("Use our MCP server.")).toBeAbsent();

      yield* play.click(q1);
      yield* play.expect(Locator.text("Yes, AGPL-3.0-only.")).toExist();

      // Opening a question in group 2 must keep group 1's question open.
      yield* play.click(q2);
      yield* play.expect(Locator.text("Yes, AGPL-3.0-only.")).toExist();
      yield* play.expect(Locator.text("Use our MCP server.")).toExist();

      // Clicking q1 again collapses only q1.
      yield* play.click(q1);
      yield* play.expect(Locator.text("Yes, AGPL-3.0-only.")).toBeAbsent();
      yield* play.expect(Locator.text("Use our MCP server.")).toExist();

      const replay = Story.fromLog(FaqSectionIsland, play.root.log());
      expect(replay.divergence).toBeUndefined();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("SiteHeaderIsland toggles desktop menus, mobile drawer, and theme cycle", () =>
    Effect.gen(function* () {
      const props = {
        drawer: { close: "Close navigation", open: "Open navigation", title: "Navigation" },
        home: { href: "/", label: "Peal home", name: "Peal" },
        items: [
          {
            feature: {
              caption: "Explore",
              description: "Schedule across every social channel.",
              href: "/features",
              title: "Publishing",
            },
            groups: [
              {
                label: "Core",
                links: [
                  {
                    href: "/composer",
                    intro: {
                      body: "Write once and adapt per network.",
                      headline: "Multi-channel composer",
                    },
                    title: "Composer",
                  },
                ],
              },
            ],
            kind: "menu" as const,
            label: "Product",
            preview: "rows" as const,
            value: "product",
          },
          { href: "/pricing", kind: "link" as const, label: "Pricing" },
        ],
        label: "Primary",
        signIn: { href: "/login", label: "Sign in" },
      };

      const play = yield* HtmlPlay.make(SiteHeaderIsland, props);
      const productBtn = HtmlLocator.role("button", { name: "Product" });

      yield* play.expect(productBtn).toHaveAttribute("aria-expanded", "false");
      yield* play.expect(Locator.text("Schedule across every social channel.")).toBeAbsent();

      // Open desktop Product menu, then focus a row link to update preview copy.
      yield* play.click(productBtn);
      yield* play.expect(productBtn).toHaveAttribute("aria-expanded", "true");
      yield* play.expect(Locator.text("Schedule across every social channel.")).toExist();

      yield* play.focus(HtmlLocator.role("link", { name: "Composer" }));
      yield* play.expect(Locator.text("Multi-channel composer")).toExist();

      // Opening the mobile drawer closes any open desktop menu and mounts the dialog.
      yield* play.click(HtmlLocator.role("button", { name: "Open navigation" }));
      yield* play.expect(HtmlLocator.role("dialog", { name: "Navigation" })).toExist();
      yield* play.expect(firstMatch(productBtn)).toHaveAttribute("aria-expanded", "false");

      // Close drawer.
      yield* play.click(HtmlLocator.role("button", { name: "Close navigation" }));
      yield* play.expect(HtmlLocator.role("dialog", { name: "Navigation" })).toBeAbsent();

      // Cycle theme button: system -> light -> dark -> system.
      const themeBtn = firstMatch(Locator.attr("data-slot", "theme-toggle"));
      yield* play.expect(themeBtn).toHaveAttribute("data-theme-preference", "system");
      yield* play.click(themeBtn);
      yield* play.expect(themeBtn).toHaveAttribute("data-theme-preference", "light");
      yield* play.click(themeBtn);
      yield* play.expect(themeBtn).toHaveAttribute("data-theme-preference", "dark");
      yield* play.click(themeBtn);
      yield* play.expect(themeBtn).toHaveAttribute("data-theme-preference", "system");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("SiteFooterIsland opens and closes language menu popover and marks current page", () =>
    Effect.gen(function* () {
      const props = {
        columns: [
          {
            label: "Company",
            links: [
              { current: true, href: "/about", label: "About" },
              { href: "/cookies", label: "Cookies", opens: "consent" as const },
            ],
          },
        ],
        home: { href: "/", label: "Peal home", name: "Peal" },
        languages: {
          label: "Language",
          links: [
            { current: true, href: "/", hrefLang: "en", label: "English", lang: "en" },
            { href: "/fr", hrefLang: "fr", label: "Français", lang: "fr" },
          ],
        },
      };

      const play = yield* HtmlPlay.make(SiteFooterIsland, props);
      const langTrigger = HtmlLocator.role("button", { name: "Language, English" });

      yield* play.expect(HtmlLocator.role("menuitem", { name: "Français" })).toBeAbsent();
      yield* play.click(langTrigger);
      yield* play.expect(HtmlLocator.role("menuitem", { name: "Français" })).toExist();
      yield* play
        .expect(HtmlLocator.role("menuitem", { name: "English" }))
        .toHaveAttribute("aria-current", "page");

      yield* play.click(langTrigger);
      yield* play.expect(HtmlLocator.role("menuitem", { name: "Français" })).toBeAbsent();

      // Consent trigger link preserves data-consent-open hook.
      yield* play
        .expect(HtmlLocator.role("link", { name: "Cookies" }))
        .toHaveAttribute("data-consent-open", "");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "HeroStageIsland switches top-level stage tabs and nested composer channel previews",
    () =>
      Effect.gen(function* () {
        const props = {
          code: sampleCodeProps,
          label: "Product tour",
          tabs: [
            {
              chips: [{ href: "/composer", icon: "rocket" as const, label: "Composer" }],
              chipsLabel: "Workspace links",
              content: {
                composer: {
                  action: "Schedule",
                  author: { initials: "AL", name: "Alice" },
                  channels: [
                    {
                      count: "14 / 300",
                      fit: { state: "done" as const, text: "Fits" },
                      handle: "@alice.bsky.social",
                      mark: { kind: "letters" as const, letters: "BS" },
                      name: "Bluesky",
                      text: "Hello Bluesky!",
                      value: "bsky",
                    },
                    {
                      count: "15 / 500",
                      fit: { state: "done" as const, text: "Fits" },
                      handle: "@alice@mastodon.social",
                      mark: { kind: "letters" as const, letters: "MA" },
                      name: "Mastodon",
                      text: "Hello Mastodon!",
                      value: "masto",
                    },
                  ],
                  channelsLabel: "Channels",
                  previewLabel: "Preview",
                  textLabel: "Post",
                  time: "09:00",
                  url: "app.peal.social/posts/new",
                },
                kind: "composer" as const,
              },
              label: "Workspace",
              tile: "ink" as const,
              value: "workspace",
            },
            {
              chips: [{ href: "/docs/api", icon: "code" as const, label: "API Docs" }],
              chipsLabel: "API links",
              content: { kind: "code" as const },
              label: "API",
              tile: "light" as const,
              value: "api",
            },
          ],
        };

        const play = yield* HtmlPlay.make(HeroStageIsland, props);

        // Initial tab shows Bluesky composer + preview; clicking Mastodon swaps both panes.
        yield* play.expect(firstMatch(Locator.text("Hello Bluesky!"))).toExist();
        yield* play.click(HtmlLocator.role("tab", { name: "Mastodon" }));
        yield* play.expect(firstMatch(Locator.text("Hello Mastodon!"))).toExist();

        // Switching to API tab mounts CodeBlockIsland inside the panel.
        yield* play.click(HtmlLocator.role("tab", { name: "API" }));
        yield* play.expect(Locator.text("const x = 1;")).toExist();
        yield* play.click(HtmlLocator.role("tab", { name: "cURL" }));
        yield* play.expect(Locator.text("curl https://peal.social/api/v1/posts")).toExist();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("RateCardIsland expands collapsible rate-card groups and renders plan actions", () =>
    Effect.gen(function* () {
      const props = {
        eyebrow: { label: "Pricing" },
        groups: [
          {
            icon: "rocket" as const,
            id: "publishing",
            lead: "All scheduling capabilities",
            rows: [
              { check: true, name: "Multi-channel composer", values: ["Included", "Included"] },
            ],
            title: "Publishing",
          },
          {
            icon: "code" as const,
            id: "api",
            rows: [{ name: "REST & MCP", values: ["Included", "Included"] }],
            title: "API & Automation",
          },
        ],
        headingId: "rate-card-heading",
        note: {
          link: { href: "/terms", label: "Read terms" },
          text: "Prices exclude tax.",
        },
        plans: [
          {
            action: { href: "/signup", label: "Start free", primary: true },
            line: "Pay as you grow",
            name: "Cloud",
          },
          { line: "AGPL-3.0-only", name: "Self-hosted" },
        ],
        rows: [{ name: "Monthly base", values: ["$0", "$0"] }],
        title: "Compare plans",
      };

      const play = yield* HtmlPlay.make(RateCardIsland, props);

      yield* play.expect(Locator.text("Monthly base")).toExist();
      yield* play.expect(Locator.text("Multi-channel composer")).toBeAbsent();

      yield* play.click(HtmlLocator.role("button", { name: /Publishing/u }));
      yield* play.expect(Locator.text("Multi-channel composer")).toExist();

      yield* play.click(HtmlLocator.role("button", { name: /API & Automation/u }));
      yield* play.expect(Locator.text("Multi-channel composer")).toExist();
      yield* play.expect(Locator.text("REST & MCP")).toExist();

      yield* play
        .expect(HtmlLocator.role("link", { name: "Read terms" }))
        .toHaveAttribute("href", "/terms");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );
});
