import { afterAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

import type {
  CaptureOptions,
  CaptureResult,
  PostHogConfig,
  Properties,
} from "posthog-js";

import {
  forgetAnalytics,
  GA4_MEASUREMENT_ID,
  resetAnalyticsStateForTests,
  saveAnalyticsChoice,
  startAnalytics,
  stopAnalytics,
} from "../src/lib/site-analytics.ts";

interface RecordedPostHogEvent {
  readonly event: string;
  readonly properties: Properties;
}

/** What PostHog keeps to send later, and what has left the browser. */
const held: RecordedPostHogEvent[] = [];
const sent: RecordedPostHogEvent[] = [];
let config: Partial<PostHogConfig> = {};

/** Follows `posthog-js`: `before_send` can drop an event, and only batched events wait. */
const capture = (
  event: string,
  properties?: Properties | null,
  options?: CaptureOptions
): void => {
  const beforeSend = config.before_send;
  const hooks = Array.isArray(beforeSend) ? beforeSend : [beforeSend];

  let result: CaptureResult | null = {
    event,
    properties: properties ?? {},
    uuid: "synthetic",
  };

  for (const hook of hooks) {
    result = hook === undefined || result === null ? result : hook(result);
  }

  if (result !== null) {
    const waits = config.request_batching !== false && options === undefined;
    (waits ? held : sent).push({
      event: result.event,
      properties: result.properties,
    });
  }
};

/** Leaving the page captures one more event, then sends everything that waited. */
const leavePage = (): void => {
  capture("$pageleave");
  sent.push(...held.splice(0));
};

await mock.module("posthog-js", () => ({
  default: {
    capture,
    init: (_key: string, options: Partial<PostHogConfig>) => {
      config = options;
      capture(
        "$pageview",
        {
          $current_url:
            "https://peal.social/pricing?email=ada@example.com&gclid=synthetic#plans",
          $referrer: "$direct",
          $web_vitals_FCP_event: {
            entries: [
              { url: "https://peal.social/pricing?email=ada@example.com" },
            ],
            navigationURL:
              "https://peal.social/pricing?email=ada@example.com&gclid=synthetic",
            value: 236,
          },
        },
        { send_instantly: true }
      );
    },
  },
}));

await mock.module("posthog-js/dist/web-vitals", () => ({
  default: {},
}));

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

const originalDocument = Object.getOwnPropertyDescriptor(
  globalThis,
  "document"
);

const originalElement = Object.getOwnPropertyDescriptor(globalThis, "Element");

afterAll(() => {
  for (const [name, original] of [
    ["window", originalWindow],
    ["document", originalDocument],
    ["Element", originalElement],
  ] as const) {
    Object.defineProperty(
      globalThis,
      name,
      original ?? { configurable: true, value: undefined, writable: true }
    );
  }
});

const toDatasetKey = (attrName: string): string =>
  attrName
    .slice("data-".length)
    .replaceAll(/-(?<letter>[a-z])/gu, (_match, letter: string) =>
      letter.toUpperCase()
    );

class FakeElement {
  readonly attributes: ReadonlyMap<string, string>;
  readonly dataset: Readonly<Record<string, string>>;
  readonly parentElement: FakeElement | null;
  readonly tagName: string;

  constructor(
    tagName: string,
    attributes: Readonly<Record<string, string>> = {},
    parentElement: FakeElement | null = null
  ) {
    this.tagName = tagName.toLowerCase();
    this.attributes = new Map(Object.entries(attributes));

    const datasetEntries: Record<string, string> = {};

    for (const [key, value] of Object.entries(attributes)) {
      if (key.startsWith("data-")) {
        datasetEntries[toDatasetKey(key)] = value;
      }
    }

    this.dataset = datasetEntries;
    this.parentElement = parentElement;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  matches(selector: string): boolean {
    const trimmed = selector.trim();

    const match =
      /^(?<tag>[a-z0-9-]+)?(?:\[(?<attr>[a-z0-9-]+)(?:=["']?(?<val>[^"'\]]+)["']?)?\])?$/iu.exec(
        trimmed
      );

    if (match === null) {
      return false;
    }

    const expectedTag = match.groups?.["tag"]?.toLowerCase();

    if (expectedTag !== undefined && expectedTag !== this.tagName) {
      return false;
    }

    const expectedAttr = match.groups?.["attr"];

    if (expectedAttr !== undefined) {
      const actualValue = this.attributes.get(expectedAttr);

      if (actualValue === undefined) {
        return false;
      }

      const expectedVal = match.groups?.["val"];

      if (expectedVal !== undefined && actualValue !== expectedVal) {
        return false;
      }
    }

    return expectedTag !== undefined || expectedAttr !== undefined;
  }

  closest(selector: string): FakeElement | null {
    if (this.matches(selector)) {
      return this;
    }

    return this.parentElement?.closest(selector) ?? null;
  }
}

interface FakeScript {
  async: boolean;
  src: string;
}

interface CookieStoreMock {
  delete: (name: string) => Promise<void>;
  deleted: string[];
  getAll: () => Promise<{ name: string }[]>;
}

interface OpenPageOptions {
  readonly cookieStore?: CookieStoreMock;
  readonly cookies?: string;
  readonly pageStatus?: string;
  readonly pathname?: string;
  readonly title?: string;
}

const memoryStorage = (): Storage => {
  const entries = new Map<string, string>();

  return {
    clear: () => {
      entries.clear();
    },
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => [...entries.keys()][index] ?? null,
    get length() {
      return entries.size;
    },
    removeItem: (key) => {
      entries.delete(key);
    },
    setItem: (key, value) => {
      entries.set(key, value);
    },
  };
};

const openPage = (options: OpenPageOptions = {}) => {
  const gtagCalls: (readonly unknown[])[] = [];
  const appendedScripts: FakeScript[] = [];
  const cookieWrites: string[] = [];
  let cookieJar = options.cookies ?? "";

  const gtag = (...command: readonly unknown[]): void => {
    gtagCalls.push(command);
  };

  const dataLayer: unknown[] = [];

  const page = Object.assign(new EventTarget(), {
    dataLayer,
    gtag,
    localStorage: memoryStorage(),
    location: {
      hostname: "peal.social",
      origin: "https://peal.social",
      pathname: options.pathname ?? "/pricing",
    },
    sessionStorage: memoryStorage(),
  });

  if (options.cookieStore !== undefined) {
    Object.assign(page, { cookieStore: options.cookieStore });
  }

  const doc = Object.assign(new EventTarget(), {
    createElement: (_tag: string): FakeScript => ({
      async: false,
      src: "",
    }),
    documentElement: {
      dataset:
        options.pageStatus === undefined
          ? {}
          : { pageStatus: options.pageStatus },
    },
    head: {
      append: (script: FakeScript) => {
        appendedScripts.push(script);
      },
    },
    querySelector: (selector: string): object | null =>
      options.pageStatus === "404" && selector.includes("noindex") ? {} : null,
    title: options.title ?? "Pricing · Peal",
  });

  Object.defineProperty(doc, "cookie", {
    configurable: true,
    get: () => cookieJar,
    set: (value: string) => {
      cookieWrites.push(value);
      const eqIdx = value.indexOf("=");
      const name = eqIdx === -1 ? value.trim() : value.slice(0, eqIdx).trim();

      if (value.includes("max-age=0")) {
        cookieJar = cookieJar
          .split(";")
          .map((part) => part.trim())
          .filter((part) => part.length > 0 && !part.startsWith(`${name}=`))
          .join("; ");
      } else {
        cookieJar = cookieJar.length > 0 ? `${cookieJar}; ${value}` : value;
      }
    },
  });

  for (const [name, value] of [
    ["window", page],
    ["document", doc],
    ["Element", FakeElement],
  ] as const) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      value,
      writable: true,
    });
  }

  const click = (target: FakeElement): void => {
    const clickEvent = new Event("click");

    Object.defineProperty(clickEvent, "target", {
      configurable: true,
      value: target,
    });
    doc.dispatchEvent(clickEvent);
  };

  return {
    appendedScripts,
    click,
    cookieWrites,
    doc,
    getCookies: () => cookieJar,
    gtagCalls,
    page,
  };
};

beforeEach(() => {
  resetAnalyticsStateForTests();
  held.length = 0;
  sent.length = 0;
  config = {};
});

describe("a visitor who takes back their answer about analytics", () => {
  it("is not counted any more, whichever tab they said it in", async () => {
    const { gtagCalls, page } = openPage();

    const openChat = () =>
      page.dispatchEvent(new Event("peal:support-chat-open"));

    // Nothing runs yet, so declining leaves the visitor free to accept later.
    expect(stopAnalytics()).toBe(false);
    saveAnalyticsChoice("accepted");
    startAnalytics({ ga4Id: GA4_MEASUREMENT_ID, posthogKey: "phc_synthetic" });
    await Bun.sleep(0);
    page.dispatchEvent(new Event("storage"));
    openChat();
    const initialEvents = sent.splice(0);

    expect(initialEvents.map((entry) => entry.event)).toContain("$pageview");
    // The page is counted, never what the link to it carried.
    expect(initialEvents[0]?.properties).toStrictEqual({
      $current_url: "https://peal.social/pricing",
      $referrer: "$direct",
      $web_vitals_FCP_event: {
        entries: [{ url: "https://peal.social/pricing" }],
        navigationURL: "https://peal.social/pricing",
        value: 236,
      },
    });
    expect(config.mask_personal_data_properties).toBe(true);

    saveAnalyticsChoice("declined");
    page.dispatchEvent(new Event("storage"));
    openChat();
    leavePage();
    expect(sent).toStrictEqual([]);
    expect(page).toHaveProperty(`ga-disable-${GA4_MEASUREMENT_ID}`, true);
    expect(gtagCalls).toContainEqual([
      "consent",
      "update",
      {
        ad_personalization: "denied",
        ad_storage: "denied",
        ad_user_data: "denied",
        analytics_storage: "denied",
      },
    ]);

    // The page still has to load again, whatever answer the browser holds.
    expect(stopAnalytics()).toBe(true);
  });
});

describe("Google Consent Mode v2 and cross-browser GA4 compatibility", () => {
  it("sets denied Consent Mode v2 defaults inline in analytics-notice.astro without external script tags", () => {
    const noticeSource = readFileSync(
      path.resolve(
        import.meta.dirname,
        "../src/components/analytics-notice.astro"
      ),
      "utf-8"
    );

    expect(noticeSource).toContain("PUBLIC_GA_MEASUREMENT_ID");
    expect(noticeSource).toContain(
      "gtag('consent','default',{ad_personalization:'denied',ad_storage:'denied',ad_user_data:'denied',analytics_storage:'denied'})"
    );
    expect(noticeSource).not.toMatch(/<script\b[^>]*\bsrc\s*=/iu);
  });

  it("loads GA4, updates Consent Mode v2, and enables bundled PostHog web vitals even without window.cookieStore", async () => {
    const { appendedScripts, gtagCalls } = openPage();

    expect("cookieStore" in globalThis.window).toBe(false);

    startAnalytics({ ga4Id: GA4_MEASUREMENT_ID, posthogKey: "phc_synthetic" });
    await Bun.sleep(0);

    expect(gtagCalls[0]).toStrictEqual([
      "consent",
      "update",
      {
        ad_personalization: "denied",
        ad_storage: "denied",
        ad_user_data: "denied",
        analytics_storage: "granted",
      },
    ]);
    expect(gtagCalls[1]).toStrictEqual([
      "set",
      {
        allow_ad_personalization_signals: false,
        allow_google_signals: false,
        cookie_domain: "none",
        cookie_expires: 180 * 24 * 60 * 60,
        cookie_flags: "SameSite=Lax;Secure",
        cookie_update: false,
      },
    ]);
    expect(gtagCalls[2]?.[0]).toBe("js");
    expect(gtagCalls[3]).toStrictEqual(["config", GA4_MEASUREMENT_ID]);
    expect(appendedScripts).toStrictEqual([
      {
        async: true,
        src: `https://www.googletagmanager.com/gtag/js?id=${GA4_MEASUREMENT_ID}`,
      },
    ]);

    expect(config.capture_performance).toStrictEqual({
      network_timing: false,
      web_vitals: true,
      web_vitals_attribution: false,
    });
    expect(config.disable_external_dependency_loading).toBe(true);
    expect(config.disable_session_recording).toBe(true);
    expect(config.disable_surveys).toBe(true);
    expect(config.autocapture).toBe(false);
    expect(config.persistence).toBe("localStorage");
    expect(config.person_profiles).toBe("identified_only");
  });

  it("cleans up _ga and _ga_* cookies via document.cookie fallback when cookieStore is unavailable", async () => {
    const { cookieWrites, getCookies, page } = openPage({
      cookies: "_ga=GA1.1.123; _ga_JW2G7HC3BZ=GS1.1.456; other_cookie=keep",
    });

    page.localStorage.setItem("ph_project_posthog", "1");
    page.sessionStorage.setItem("ph_project_window_id", "2");

    await forgetAnalytics();

    expect(page.localStorage.getItem("ph_project_posthog")).toBeNull();
    expect(page.sessionStorage.getItem("ph_project_window_id")).toBeNull();
    expect(getCookies()).toBe("other_cookie=keep");
    expect(
      cookieWrites.some((write) =>
        write.startsWith(
          "_ga=; expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=0; path=/"
        )
      )
    ).toBe(true);
    expect(
      cookieWrites.some((write) =>
        write.includes(
          "_ga_JW2G7HC3BZ=; expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=0; path=/; domain=.peal.social"
        )
      )
    ).toBe(true);
  });

  it("prefers window.cookieStore.delete when available", async () => {
    const deleted: string[] = [];

    const cookieStore: CookieStoreMock = {
      delete: async (name: string) => {
        await Promise.resolve();
        deleted.push(name);
      },
      deleted,
      getAll: async () => {
        await Promise.resolve();

        return [
          { name: "_ga" },
          { name: "_ga_JW2G7HC3BZ" },
          { name: "unrelated" },
        ];
      },
    };

    openPage({ cookieStore });

    await forgetAnalytics();

    expect(deleted).toStrictEqual(["_ga", "_ga_JW2G7HC3BZ"]);
  });
});

describe("non-PII marketing events routed identically to PostHog and GA4", () => {
  it("tracks sign_up_clicked with allowlisted plan and placement, log_in_clicked, self_host_clicked, docs_search_used, and outbound_link_clicked", async () => {
    const { click, gtagCalls, page } = openPage({ pathname: "/pricing" });

    startAnalytics({ ga4Id: GA4_MEASUREMENT_ID, posthogKey: "phc_synthetic" });
    await Bun.sleep(0);
    sent.length = 0;
    gtagCalls.length = 0;

    // 1. sign_up_clicked with ?plan=pro inside <main>
    const main = new FakeElement("main");

    const proLink = new FakeElement(
      "a",
      { href: "https://app.peal.social/onboarding/welcome?plan=pro" },
      main
    );

    click(proLink);

    // 2. sign_up_clicked with explicit data-analytics-placement and ?plan=agency
    const heroSection = new FakeElement("section", {
      "data-analytics-placement": "pricing-hero",
    });

    const agencyLink = new FakeElement(
      "a",
      { href: "https://app.peal.social/onboarding/welcome?plan=agency" },
      heroSection
    );

    click(agencyLink);

    // 3. sign_up_clicked via /signup with disallowed plan falls back to "free"
    const header = new FakeElement("header");

    const fallbackSignUp = new FakeElement(
      "a",
      { href: "https://app.peal.social/signup?plan=enterprise_custom" },
      header
    );

    click(fallbackSignUp);

    // 4. log_in_clicked inside <header>
    const loginLink = new FakeElement(
      "a",
      { href: "https://app.peal.social/login" },
      header
    );

    click(loginLink);

    // 5. self_host_clicked inside <footer>
    const footer = new FakeElement("footer");

    const selfHostLink = new FakeElement(
      "a",
      { href: "/docs/self-hosting" },
      footer
    );

    click(selfHostLink);

    // 6. docs_search_used (no query text)
    page.dispatchEvent(new CustomEvent("peal:open-search", { detail: "docs" }));

    // 7. outbound_link_clicked (GitHub, Discord, Status)
    click(
      new FakeElement("a", { href: "https://github.com/peal-social/peal" })
    );
    click(new FakeElement("a", { href: "https://discord.gg/VBZ5pPT9ss" }));
    click(new FakeElement("a", { href: "https://status.peal.social" }));

    const expectedEvents: readonly RecordedPostHogEvent[] = [
      {
        event: "sign_up_clicked",
        properties: { page: "/pricing", placement: "main", plan: "pro" },
      },
      {
        event: "sign_up_clicked",
        properties: {
          page: "/pricing",
          placement: "pricing-hero",
          plan: "agency",
        },
      },
      {
        event: "sign_up_clicked",
        properties: { page: "/pricing", placement: "header", plan: "free" },
      },
      {
        event: "log_in_clicked",
        properties: { page: "/pricing", placement: "header" },
      },
      {
        event: "self_host_clicked",
        properties: { page: "/pricing", placement: "footer" },
      },
      {
        event: "docs_search_used",
        properties: { page: "/pricing" },
      },
      {
        event: "outbound_link_clicked",
        properties: { page: "/pricing", target: "github" },
      },
      {
        event: "outbound_link_clicked",
        properties: { page: "/pricing", target: "discord" },
      },
      {
        event: "outbound_link_clicked",
        properties: { page: "/pricing", target: "status" },
      },
    ];

    expect(sent).toStrictEqual([...expectedEvents]);
    expect(gtagCalls).toStrictEqual(
      expectedEvents.map((item) => ["event", item.event, item.properties])
    );
  });

  it("tracks markdown_action_clicked for data-page-action, page-actions controls, .md links, and llms.txt", async () => {
    const { click, gtagCalls } = openPage({ pathname: "/docs/quickstart" });

    startAnalytics({ ga4Id: GA4_MEASUREMENT_ID, posthogKey: "phc_synthetic" });
    await Bun.sleep(0);
    sent.length = 0;
    gtagCalls.length = 0;

    // Explicit [data-page-action] attribute
    click(new FakeElement("button", { "data-page-action": "copy-markdown" }));

    // Built-in <peal-page-actions> Copy Markdown trigger
    const actionsRoot = new FakeElement("peal-page-actions");

    const copyWrapper = new FakeElement(
      "peal-copy-button",
      { "data-copy-url": "/docs/quickstart.md" },
      actionsRoot
    );

    const copyTrigger = new FakeElement(
      "button",
      { "data-copy-trigger": "" },
      copyWrapper
    );

    click(copyTrigger);

    // Built-in <peal-page-actions> Open in Claude / ChatGPT
    click(
      new FakeElement(
        "a",
        { href: "https://claude.ai/new?q=Read+docs" },
        actionsRoot
      )
    );
    click(
      new FakeElement(
        "a",
        { href: "https://chatgpt.com/?q=Read+docs" },
        actionsRoot
      )
    );

    // Direct .md and /llms.txt links
    click(new FakeElement("a", { href: "/docs/quickstart.md" }));
    click(new FakeElement("a", { href: "/llms.txt" }));

    const expectedEvents: readonly RecordedPostHogEvent[] = [
      {
        event: "markdown_action_clicked",
        properties: { action: "copy-markdown", page: "/docs/quickstart" },
      },
      {
        event: "markdown_action_clicked",
        properties: { action: "copy-markdown", page: "/docs/quickstart" },
      },
      {
        event: "markdown_action_clicked",
        properties: { action: "open-claude", page: "/docs/quickstart" },
      },
      {
        event: "markdown_action_clicked",
        properties: { action: "open-chatgpt", page: "/docs/quickstart" },
      },
      {
        event: "markdown_action_clicked",
        properties: { action: "view-markdown", page: "/docs/quickstart" },
      },
      {
        event: "markdown_action_clicked",
        properties: { action: "view-llms-txt", page: "/docs/quickstart" },
      },
    ];

    expect(sent).toStrictEqual([...expectedEvents]);
    expect(gtagCalls).toStrictEqual(
      expectedEvents.map((item) => ["event", item.event, item.properties])
    );
  });

  it("tracks page_not_found once on 404 pages across both PostHog and GA4", async () => {
    const { gtagCalls } = openPage({
      pageStatus: "404",
      pathname: "/missing-page",
      title: "Page not found · Peal",
    });

    startAnalytics({ ga4Id: GA4_MEASUREMENT_ID, posthogKey: "phc_synthetic" });
    await Bun.sleep(0);

    expect(sent).toContainEqual({
      event: "page_not_found",
      properties: { page: "/missing-page" },
    });
    expect(gtagCalls).toContainEqual([
      "event",
      "page_not_found",
      { page: "/missing-page" },
    ]);
  });
});
