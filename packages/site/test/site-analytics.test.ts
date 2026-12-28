import { afterAll, describe, expect, it, mock } from "bun:test";

import type {
  CaptureOptions,
  CaptureResult,
  PostHogConfig,
  Properties,
} from "posthog-js";

import {
  GA4_MEASUREMENT_ID,
  saveAnalyticsChoice,
  startAnalytics,
  stopAnalytics,
} from "../src/lib/site-analytics.ts";

/** What PostHog keeps to send later, and what has left the browser. */
const held: string[] = [];
const sent: string[] = [];
const sentProperties: Properties[] = [];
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
    (waits ? held : sent).push(event);
    sentProperties.push(result.properties);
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
        },
        { send_instantly: true }
      );
    },
  },
}));

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

const originalDocument = Object.getOwnPropertyDescriptor(
  globalThis,
  "document"
);

afterAll(() => {
  for (const [name, original] of [
    ["window", originalWindow],
    ["document", originalDocument],
  ] as const) {
    Object.defineProperty(
      globalThis,
      name,
      original ?? { configurable: true, value: undefined, writable: true }
    );
  }
});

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

const openPage = () => {
  const page = Object.assign(new EventTarget(), {
    localStorage: memoryStorage(),
    location: { pathname: "/pricing" },
    sessionStorage: memoryStorage(),
  });

  for (const [name, value] of [
    ["window", page],
    ["document", new EventTarget()],
  ] as const) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      value,
      writable: true,
    });
  }

  return page;
};

describe("a visitor who takes back their answer about analytics", () => {
  it("is not counted any more, whichever tab they said it in", async () => {
    const page = openPage();

    const openChat = () =>
      page.dispatchEvent(new Event("peal:support-chat-open"));

    // Nothing runs yet, so declining leaves the visitor free to accept later.
    expect(stopAnalytics()).toBe(false);
    saveAnalyticsChoice("accepted");
    startAnalytics({ ga4Id: GA4_MEASUREMENT_ID, posthogKey: "phc_synthetic" });
    await Bun.sleep(0);
    page.dispatchEvent(new Event("storage"));
    openChat();
    expect(sent.splice(0)).toContain("$pageview");
    // The page is counted, never what the link to it carried.
    expect(sentProperties[0]).toStrictEqual({
      $current_url: "https://peal.social/pricing",
      $referrer: "$direct",
    });
    expect(config.mask_personal_data_properties).toBe(true);

    saveAnalyticsChoice("declined");
    page.dispatchEvent(new Event("storage"));
    openChat();
    leavePage();
    expect(sent).toStrictEqual([]);
    expect(page).toHaveProperty(`ga-disable-${GA4_MEASUREMENT_ID}`, true);

    // The page still has to load again, whatever answer the browser holds.
    expect(stopAnalytics()).toBe(true);
  });
});
