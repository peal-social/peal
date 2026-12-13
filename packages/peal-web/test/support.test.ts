import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import * as Predicate from "effect/Predicate";
import { Window } from "happy-dom";
import {
  forgetCrispConversation,
  HELP_LINKS,
  normalizeCrispWebsiteId,
  openSupportChat,
  resetSupportStateForTests,
} from "../src/lib/support.ts";

type CrispCommand = readonly unknown[];

const isCrispArray = (value: typeof globalThis.window.$crisp): value is Array<CrispCommand> =>
  Array.isArray(value);

const readCrispArray = (): Array<CrispCommand> => {
  const queue = globalThis.window.$crisp;
  if (!isCrispArray(queue)) {
    throw new Error("Expected window.$crisp to be an array queue");
  }
  return queue;
};

interface SavedDomGlobals {
  readonly window: unknown;
  readonly document: unknown;
  readonly location: unknown;
}

const VALID_CRISP_ID = "123e4567-e89b-12d3-a456-426614174000";

const personA = {
  userId: "user-a",
  workspaceSlug: "north-studio",
  email: "alice@example.com",
  name: "Alice",
  impersonatedBy: null,
} as const;

const personB = {
  userId: "user-b",
  workspaceSlug: "south-brand",
  email: "bob@example.com",
  name: "Bob",
  impersonatedBy: null,
} as const;

describe("peal-web Crisp support loader, privacy guards, and SPA sign-out reset", () => {
  const domWindows: Window[] = [];
  let saved: SavedDomGlobals | null = null;
  let lastAssignedHref: string | null = null;

  const installDom = (crispMetaId: string | null): Window => {
    const win = new Window({
      url: "https://app.peal.social/studio/posts",
      settings: {
        disableJavaScriptFileLoading: true,
        handleDisabledFileLoadingAsSuccess: true,
        disableJavaScriptEvaluation: true,
      },
    });
    domWindows.push(win);
    lastAssignedHref = null;

    if (crispMetaId !== null) {
      const meta = win.document.createElement("meta");
      meta.setAttribute("name", "peal-crisp-website-id");
      meta.setAttribute("content", crispMetaId);
      win.document.head.append(meta);
    }

    const fakeLocation = {
      hostname: "app.peal.social",
      get href() {
        return lastAssignedHref ?? "https://app.peal.social/studio/posts";
      },
      set href(next: string) {
        lastAssignedHref = next;
      },
    };

    if (saved === null) {
      saved = {
        window: globalThis.window,
        document: globalThis.document,
        location: globalThis.location,
      };
    }

    Object.defineProperty(globalThis, "window", { value: win, configurable: true, writable: true });
    Object.defineProperty(globalThis, "document", {
      value: win.document,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "location", {
      value: fakeLocation,
      configurable: true,
      writable: true,
    });
    resetSupportStateForTests();
    return win;
  };

  beforeEach(() => {
    installDom(null);
  });

  afterEach(async () => {
    resetSupportStateForTests();
    if (saved !== null) {
      Object.defineProperty(globalThis, "window", {
        value: saved.window,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, "document", {
        value: saved.document,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, "location", {
        value: saved.location,
        configurable: true,
        writable: true,
      });
      saved = null;
    }
    const windows = domWindows.splice(0, domWindows.length);
    for (const win of windows) {
      await win.happyDOM.abort();
    }
  });

  it("accepts valid UUIDs (case-insensitive, trimmed) and rejects malformed values", () => {
    expect(normalizeCrispWebsiteId("  123E4567-E89B-12D3-A456-426614174000  ")).toBe(
      VALID_CRISP_ID,
    );
    expect(normalizeCrispWebsiteId("")).toBeNull();
    expect(normalizeCrispWebsiteId("not-a-uuid")).toBeNull();
    expect(normalizeCrispWebsiteId(null)).toBeNull();
    expect(normalizeCrispWebsiteId(undefined)).toBeNull();
  });

  it("falls back to mailto without injecting Crisp script when unconfigured or staff-impersonating", () => {
    openSupportChat(personA);
    expect(lastAssignedHref).toBe(HELP_LINKS.supportFallback);
    expect(globalThis.document.querySelectorAll('script[src*="crisp.chat"]').length).toBe(0);

    // Even with a valid Crisp ID, staff impersonation MUST NOT load Crisp or open chat
    installDom(VALID_CRISP_ID);
    openSupportChat({ ...personA, impersonatedBy: "staff-admin-1" });
    expect(lastAssignedHref).toBe(HELP_LINKS.supportFallback);
    expect(globalThis.document.querySelectorAll('script[src*="crisp.chat"]').length).toBe(0);
  });

  it("loads Crisp once on demand, handles ready sign-out close/hide/reset, and blocks loading-race leaks", () => {
    installDom(VALID_CRISP_ID);

    // 1. User A opens Support -> queues identity & injects single l.js script
    openSupportChat(personA);
    const scripts = globalThis.document.querySelectorAll(
      'script[src="https://client.crisp.chat/l.js"]',
    );
    expect(scripts.length).toBe(1);
    const firstScript = scripts[0];
    expect(globalThis.window.CRISP_WEBSITE_ID).toBe(VALID_CRISP_ID);
    expect(lastAssignedHref).toBeNull();

    // Calling openSupportChat again while loading does not duplicate or replace the script
    openSupportChat(personA);
    const secondScripts = globalThis.document.querySelectorAll(
      'script[src="https://client.crisp.chat/l.js"]',
    );
    expect(secondScripts.length).toBe(1);
    expect(secondScripts[0]).toBe(firstScript);

    // 2. User A signs out BEFORE session:loaded fires -> pending identity stripped & reset queued
    forgetCrispConversation();
    const queue = readCrispArray();
    expect(queue.some((cmd) => cmd[0] === "set")).toBe(false);

    // Simulate Crisp finishing load after sign-out -> closes/hides/resets, NEVER opens chat
    const sessionLoadedHook = queue.find((cmd) => cmd[0] === "on" && cmd[1] === "session:loaded");
    expect(sessionLoadedHook).toBeDefined();
    const onLoaded = sessionLoadedHook?.[2] as (() => void) | undefined;
    const beforeLoadedLen = queue.length;
    onLoaded?.();
    const afterLoaded = queue.slice(beforeLoadedLen);
    expect(afterLoaded).toContainEqual(["do", "chat:close"]);
    expect(afterLoaded).toContainEqual(["do", "chat:hide"]);
    expect(afterLoaded).toContainEqual(["do", "session:reset"]);
    expect(afterLoaded).not.toContainEqual(["do", "chat:open"]);

    // 3. User B now clicks Support -> identifies User B cleanly and opens chat
    const beforeBLen = queue.length;
    openSupportChat(personB);
    const bCommands = queue.slice(beforeBLen);
    expect(bCommands).toContainEqual(["set", "user:email", ["bob@example.com"]]);
    expect(bCommands).toContainEqual(["do", "chat:open"]);

    // 4. User B signs out while Crisp is ready -> closes, hides, resets, and expires cookies
    globalThis.document.cookie = "crisp-client%2Fsession%2Fabc=123; path=/";
    const beforeSignOutLen = queue.length;
    forgetCrispConversation();
    const signOutCommands = queue.slice(beforeSignOutLen);
    expect(signOutCommands).toContainEqual(["do", "chat:close"]);
    expect(signOutCommands).toContainEqual(["do", "chat:hide"]);
    expect(signOutCommands).toContainEqual(["do", "session:reset"]);
    expect(globalThis.document.cookie).not.toContain("crisp-client");
  });

  it("falls back to mailto when Crisp script fails to load and does not duplicate listeners on retry", () => {
    const win = installDom(VALID_CRISP_ID);
    openSupportChat(personA);
    const script = win.document.querySelector('script[src="https://client.crisp.chat/l.js"]');
    expect(script).not.toBeNull();
    script?.dispatchEvent(new win.Event("error"));
    expect(lastAssignedHref).toBe(HELP_LINKS.supportFallback);

    // Retry replaces the failed script without registering duplicate session:loaded listeners
    lastAssignedHref = null;
    openSupportChat(personA);
    const queue = readCrispArray();
    const loadedHooks = queue.filter((cmd) => cmd[0] === "on" && cmd[1] === "session:loaded");
    expect(loadedHooks.length).toBe(1);
    expect(
      globalThis.document.querySelectorAll('script[src="https://client.crisp.chat/l.js"]').length,
    ).toBe(1);
  });

  it("defers identity and preserves resetPending across loading-race user switches (Array & live runtime $crisp)", () => {
    // Variant A: live non-Array $crisp runtime queue (after l.js evaluated, before session:loaded)
    installDom(VALID_CRISP_ID);
    const liveCommands: Array<readonly unknown[]> = [];
    let onLoaded: (() => void) | undefined;
    globalThis.window.$crisp = {
      push: (cmd: readonly unknown[]) => {
        liveCommands.push(cmd);
        if (cmd[0] === "on" && cmd[1] === "session:loaded" && Predicate.isFunction(cmd[2])) {
          const callback = cmd[2];
          onLoaded = () => {
            callback();
          };
        }
      },
    };

    // 1. User A clicks Support while loading -> zero PII pushed before session:loaded
    openSupportChat(personA);
    expect(liveCommands.some((cmd) => cmd[0] === "set")).toBe(false);

    // 2. User A signs out, then User B signs in and clicks Support BEFORE session:loaded fires
    forgetCrispConversation();
    openSupportChat(personB);
    expect(liveCommands.some((cmd) => cmd[0] === "set")).toBe(false);
    expect(liveCommands.some((cmd) => cmd[0] === "do" && cmd[1] === "session:reset")).toBe(false);

    // 3. session:loaded fires -> resets previous session FIRST, then identifies User B and opens
    const beforeLoad = liveCommands.length;
    onLoaded?.();
    const onLoadCmds = liveCommands.slice(beforeLoad);
    const resetIdx = onLoadCmds.findIndex((cmd) => cmd[0] === "do" && cmd[1] === "session:reset");
    const bobEmailIdx = onLoadCmds.findIndex(
      (cmd) =>
        cmd[0] === "set" &&
        cmd[1] === "user:email" &&
        Array.isArray(cmd[2]) &&
        cmd[2][0] === "bob@example.com",
    );
    const openIdx = onLoadCmds.findIndex((cmd) => cmd[0] === "do" && cmd[1] === "chat:open");
    expect(resetIdx).toBeGreaterThanOrEqual(0);
    expect(bobEmailIdx).toBeGreaterThan(resetIdx);
    expect(openIdx).toBeGreaterThan(bobEmailIdx);
    // Alice's email NEVER appeared in $crisp at all
    expect(
      liveCommands.some((cmd) => Array.isArray(cmd[2]) && cmd[2][0] === "alice@example.com"),
    ).toBe(false);

    // 4. Subsequent session:loaded (e.g. emitted after async reset) re-asserts Bob without reopening
    const beforeSecondLoad = liveCommands.length;
    onLoaded?.();
    const secondLoadCmds = liveCommands.slice(beforeSecondLoad);
    expect(secondLoadCmds).toContainEqual(["set", "user:email", ["bob@example.com"]]);
    expect(secondLoadCmds).not.toContainEqual(["do", "chat:open"]);
  });

  it("suppresses mailto fallback on script error after sign-out and clears stale resetPending", () => {
    const win = installDom(VALID_CRISP_ID);
    openSupportChat(personA);
    forgetCrispConversation();

    // Script fails AFTER sign-out -> must NOT navigate to mailto:
    const script = win.document.querySelector('script[src="https://client.crisp.chat/l.js"]');
    script?.dispatchEvent(new win.Event("error"));
    expect(lastAssignedHref).toBeNull();

    // Next user clicks Support and script loads -> opens cleanly without spurious session:reset
    openSupportChat(personB);
    const queue = readCrispArray();
    const sessionLoadedHook = queue.find((cmd) => cmd[0] === "on" && cmd[1] === "session:loaded");
    const onLoaded = sessionLoadedHook?.[2] as (() => void) | undefined;
    const beforeLoad = queue.length;
    onLoaded?.();
    const afterLoad = queue.slice(beforeLoad);
    expect(afterLoad).not.toContainEqual(["do", "session:reset"]);
    expect(afterLoad).toContainEqual(["set", "user:email", ["bob@example.com"]]);
    expect(afterLoad).toContainEqual(["do", "chat:open"]);

    // Guarded when location is absent in partial DOM environments
    Object.defineProperty(globalThis, "location", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    expect(() => forgetCrispConversation()).not.toThrow();
  });
});
