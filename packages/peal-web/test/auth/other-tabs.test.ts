import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { FetchHttpClient } from "effect/http";
import { Component, Query, Router } from "effect/ui";
import { HtmlPlay } from "effect/ui/html/testing";
import { Toaster } from "effect/ui/kit";
import { TestHost } from "effect/ui/testing";
import { ServerDomainLayer } from "#api/domain-ui.ts";
import { StaffHttpQueriesLayer } from "#api/staff-queries.ts";
import {
  CurrentCalendarDayQuery,
  CurrentSessionQuery,
  fetchSignedInUserId,
  ShowToastCommand,
  SignOutCommand,
} from "#app-context.ts";
import { App } from "#App.ts";
import { AuthCommandsLayer } from "#auth/commands.ts";
import {
  browserTabSide,
  heardOtherTab,
  keepsItsPlace,
  mountOtherTabsSync,
  reconcileTabSession,
  restoredPage,
  tabAnswer,
} from "#auth/other-tabs.ts";
import type { BrowserLocationLike, OtherTabsEventTarget, TabSide } from "#auth/other-tabs.ts";
import { forgetPersonKeysEffect, personKeyOf } from "#auth/person-storage.ts";
import { AuthService } from "#auth/service.ts";
import { sessionNewsKey, tellOtherTabs } from "#auth/session-news.ts";
import { isLeaving, resetTabPerson, showPerson, tabPerson } from "#auth/tab-person.ts";
import { ReadRouterHashCommand } from "#browser/router-commands.ts";
import { BrowserStorageCommandsLayer } from "#browser/storage-commands.ts";
import { BrowserStorage } from "#browser/storage.ts";
import { AppRoute } from "#routes.ts";

const ada = "user_synthetic_ada";
const bob = "user_synthetic_bob";

// A tab whose pages showed `shown` at `pathname`, which writes down what
// it does.
const tabAt = (pathname: string, shown: Option.Option<string>) => {
  const did: string[] = [];

  const side: TabSide = {
    markLeaving: () => {
      did.push("markLeaving");
    },
    openHome: () => {
      did.push("openHome");
    },
    pathname: () => pathname,
    reloadHere: () => {
      did.push("reloadHere");
    },
    shown: () => shown,
  };

  return { did, side };
};

// A browser of tabs sharing one `localStorage`: each change one tab makes
// reaches every other tab as a storage event, never the tab that made it.
const browserOf = (...tabs: readonly ReturnType<typeof tabAt>[]) =>
  tabs.map((writer) => ({
    ...writer,
    storage: Option.some({
      removeItem: (key: string) => {
        for (const other of tabs.filter((tab) => tab !== writer)) {
          heardOtherTab(other.side, { key, newValue: null });
        }
      },
      setItem: (key: string, value: string) => {
        for (const other of tabs.filter((tab) => tab !== writer)) {
          heardOtherTab(other.side, { key, newValue: value });
        }
      },
    }),
  }));

describe("what a tab does once the person signed in changes", () => {
  it("leaves a page nobody was signed in to as it is", () => {
    for (const now of [Option.some(ada), Option.none()]) {
      expect(tabAnswer({ keepsPlace: false, now, shown: Option.none() })).toBe("stay");
    }
  });

  it("keeps the same person's page, their unsaved work with it", () => {
    for (const keepsPlace of [false, true]) {
      expect(
        tabAnswer({
          keepsPlace,
          now: Option.some(ada),
          shown: Option.some(ada),
        }),
      ).toBe("stay");
    }
  });

  it("opens the app's home for someone else", () => {
    expect(
      tabAnswer({
        keepsPlace: false,
        now: Option.some(bob),
        shown: Option.some(ada),
      }),
    ).toBe("openHome");
  });

  it("loads the page again, there, once signed out", () => {
    expect(
      tabAnswer({
        keepsPlace: false,
        now: Option.none(),
        shown: Option.some(ada),
      }),
    ).toBe("reloadHere");
  });

  it("loads a page that keeps its place again, there, for someone else", () => {
    expect(
      tabAnswer({
        keepsPlace: true,
        now: Option.some(bob),
        shown: Option.some(ada),
      }),
    ).toBe("reloadHere");
    expect(
      tabAnswer({
        keepsPlace: true,
        now: Option.none(),
        shown: Option.some(ada),
      }),
    ).toBe("reloadHere");
  });

  it("knows the pages that keep their place", () => {
    for (const path of [
      "/login",
      "/login?next=%2Fdevice",
      "/signup",
      "/oauth/consent",
      "/oauth/workspace",
      "/device",
    ]) {
      expect(keepsItsPlace(path)).toBeTruthy();
    }

    for (const path of ["/", "/studio/posts", "/devices", "/login-help"]) {
      expect(keepsItsPlace(path)).toBeFalsy();
    }
  });
});

describe("a tab hearing another tab's news", () => {
  it("does nothing for another key", () => {
    const tab = tabAt("/studio/posts", Option.some(ada));

    expect(
      heardOtherTab(tab.side, {
        key: "peal.measurement-news",
        newValue: JSON.stringify({ kind: "signedOut" }),
      }),
    ).toBe("stay");
    expect(tab.did).toStrictEqual([]);
  });

  it("marks itself as leaving before it loads anew", () => {
    const tab = tabAt("/studio/posts", Option.some(ada));

    heardOtherTab(tab.side, {
      key: sessionNewsKey,
      newValue: JSON.stringify({ kind: "signedOut" }),
    });

    expect(tab.did).toStrictEqual(["markLeaving", "reloadHere"]);
  });
});

describe("two tabs of one browser", () => {
  it("keeps a post being written when its person signs in again elsewhere", () => {
    // Ada writes in tab A; her session ended, and she signs in in tab B.
    const [writing, signingIn] = browserOf(
      tabAt("/studio/posts", Option.some(ada)),
      tabAt("/login", Option.some(ada)),
    );

    tellOtherTabs({ kind: "signedIn", userId: ada }, signingIn?.storage);

    expect(writing?.did).toStrictEqual([]);
  });

  it("opens the app's home anew for someone else signed in elsewhere", () => {
    const [adas, bobs] = browserOf(
      tabAt("/studio/posts", Option.some(ada)),
      tabAt("/login", Option.none()),
    );

    tellOtherTabs({ kind: "signedIn", userId: bob }, bobs?.storage);

    expect(adas?.did).toStrictEqual(["markLeaving", "openHome"]);
  });

  it("loads the page again once its person signed out elsewhere", () => {
    const [left, signingOut] = browserOf(
      tabAt("/studio/posts", Option.some(ada)),
      tabAt("/settings/account", Option.some(ada)),
    );

    tellOtherTabs({ kind: "signedOut" }, signingOut?.storage);

    expect(left?.did).toStrictEqual(["markLeaving", "reloadHere"]);
    // The tab that signed out hears nothing of its own news.
    expect(signingOut?.did).toStrictEqual([]);
  });

  it("keeps an authorization's page where it is", () => {
    const [consent, bobs] = browserOf(
      tabAt("/oauth/consent", Option.some(ada)),
      tabAt("/login", Option.none()),
    );

    tellOtherTabs({ kind: "signedIn", userId: bob }, bobs?.storage);

    expect(consent?.did).toStrictEqual(["markLeaving", "reloadHere"]);
  });

  it("leaves a page nobody was signed in to as it is", () => {
    const [review, signingIn] = browserOf(
      tabAt("/review/synthetic-link", Option.none()),
      tabAt("/login", Option.none()),
    );

    tellOtherTabs({ kind: "signedIn", userId: ada }, signingIn?.storage);

    expect(review?.did).toStrictEqual([]);
  });
});

// The server's answer to who is signed in now, a moment later.
const answering = (now: Option.Option<string>) => async () => {
  await Promise.resolve();

  return now;
};

describe("a page the back-forward cache restores", () => {
  it("reads nothing for a page nobody was signed in to", async () => {
    const tab = tabAt("/review/synthetic-link", Option.none());
    let read = false;

    const answered = await restoredPage(tab.side, async () => {
      read = true;

      return await answering(Option.some(ada))();
    });

    expect(answered).toBe("stay");
    expect(read).toBeFalsy();
  });

  it("keeps the same person's page", async () => {
    const tab = tabAt("/studio/posts", Option.some(ada));

    await expect(restoredPage(tab.side, answering(Option.some(ada)))).resolves.toBe("stay");
    expect(tab.did).toStrictEqual([]);
  });

  it("opens the app's home for someone else", async () => {
    const tab = tabAt("/studio/posts", Option.some(ada));

    await expect(restoredPage(tab.side, answering(Option.some(bob)))).resolves.toBe("openHome");
    expect(tab.did).toStrictEqual(["markLeaving", "openHome"]);
  });

  it("loads the page again once signed out", async () => {
    const tab = tabAt("/studio/posts", Option.some(ada));

    await expect(restoredPage(tab.side, answering(Option.none()))).resolves.toBe("reloadHere");
    expect(tab.did).toStrictEqual(["markLeaving", "reloadHere"]);
  });

  it("stays as it is when the session cannot be read", async () => {
    const tab = tabAt("/studio/posts", Option.some(ada));

    await expect(
      restoredPage(tab.side, async () => {
        await Promise.resolve();

        throw new Error("synthetic unreachable server");
      }),
    ).resolves.toBe("stay");
    expect(tab.did).toStrictEqual([]);
  });
});

interface FakeWindowListeners {
  readonly pageshow: Set<(event: Pick<PageTransitionEvent, "persisted">) => void>;
  readonly storage: Set<(event: Pick<StorageEvent, "key" | "newValue">) => void>;
}

const fakeTarget = () => {
  const listeners: FakeWindowListeners = {
    pageshow: new Set(),
    storage: new Set(),
  };

  type StorageListener = (event: Pick<StorageEvent, "key" | "newValue">) => void;
  type PageShowListener = (event: Pick<PageTransitionEvent, "persisted">) => void;

  function addEventListener(type: "storage", listener: StorageListener): void;
  function addEventListener(type: "pageshow", listener: PageShowListener): void;
  function addEventListener(
    type: "pageshow" | "storage",
    listener: StorageListener | PageShowListener,
  ): void {
    if (type === "storage") {
      listeners.storage.add(listener as StorageListener);
    } else {
      listeners.pageshow.add(listener as PageShowListener);
    }
  }

  function removeEventListener(type: "storage", listener: StorageListener): void;
  function removeEventListener(type: "pageshow", listener: PageShowListener): void;
  function removeEventListener(
    type: "pageshow" | "storage",
    listener: StorageListener | PageShowListener,
  ): void {
    if (type === "storage") {
      listeners.storage.delete(listener as StorageListener);
    } else {
      listeners.pageshow.delete(listener as PageShowListener);
    }
  }

  const target: OtherTabsEventTarget = {
    addEventListener,
    removeEventListener,
  };

  const dispatchStorage = (key: string | null, newValue: string | null) => {
    for (const listener of listeners.storage) {
      listener({ key, newValue });
    }
  };

  const dispatchPageShow = (persisted: boolean) => {
    for (const listener of listeners.pageshow) {
      listener({ persisted });
    }
  };

  return { dispatchPageShow, dispatchStorage, listeners, target };
};

describe("mounting multi-tab storage and pageshow listeners", () => {
  it("syncs on storage events, bfcache pageshow, and removes listeners on cleanup", async () => {
    const { dispatchPageShow, dispatchStorage, listeners, target } = fakeTarget();
    const tab = tabAt("/ws_1/posts", Option.some(ada));
    let currentSession: Option.Option<string> = Option.some(bob);

    const stop = mountOtherTabsSync({
      signedIn: async () => {
        await Promise.resolve();

        return currentSession;
      },
      tab: tab.side,
      target,
    });

    expect(listeners.storage.size).toBe(1);
    expect(listeners.pageshow.size).toBe(1);

    // Non-persisted pageshow is ignored.
    dispatchPageShow(false);
    await Promise.resolve();
    expect(tab.did).toStrictEqual([]);

    // Persisted bfcache restore checks current session and opens home for Bob.
    dispatchPageShow(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(tab.did).toStrictEqual(["markLeaving", "openHome"]);

    // Storage event for other-tab sign-out triggers reloadHere.
    dispatchStorage(sessionNewsKey, JSON.stringify({ kind: "signedOut" }));
    expect(tab.did).toStrictEqual(["markLeaving", "openHome", "markLeaving", "reloadHere"]);

    // Cleanup removes both listeners so later events have no effect.
    stop();
    expect(listeners.storage.size).toBe(0);
    expect(listeners.pageshow.size).toBe(0);

    currentSession = Option.none();
    dispatchStorage(sessionNewsKey, JSON.stringify({ kind: "signedOut" }));
    dispatchPageShow(true);
    await Promise.resolve();
    expect(tab.did).toStrictEqual(["markLeaving", "openHome", "markLeaving", "reloadHere"]);
  });

  it("browserTabSide uses tabPerson, strips locale prefix, and reconciles session drift", () => {
    resetTabPerson();
    const actions: string[] = [];
    const location: BrowserLocationLike = {
      assign: (url) => {
        actions.push(`assign:${url}`);
      },
      pathname: "/fr/ws_1/posts",
      reload: () => {
        actions.push("reload");
      },
    };

    showPerson(ada);
    const side = browserTabSide(location);

    expect(side.shown()).toStrictEqual(Option.some(ada));
    expect(side.pathname()).toBe("/ws_1/posts");

    expect(reconcileTabSession(side, Option.some(bob))).toBe("openHome");
    expect(isLeaving()).toBeTruthy();
    expect(actions).toStrictEqual(["assign:/fr"]);

    resetTabPerson();
    showPerson(ada);
    const oauthLocation: BrowserLocationLike = {
      ...location,
      pathname: "/fr/oauth/consent",
    };

    expect(reconcileTabSession(browserTabSide(oauthLocation), Option.some(bob))).toBe("reloadHere");
    expect(actions).toStrictEqual(["assign:/fr", "reload"]);

    resetTabPerson();
  });

  it("fetchSignedInUserId returns Some on signed-in 200, None on null user, and throws on 5xx", async () => {
    const okFetch = async () =>
      await Promise.resolve(Response.json({ session: null, user: { id: ada } }, { status: 200 }));

    await expect(fetchSignedInUserId(okFetch)).resolves.toStrictEqual(Option.some(ada));

    const signedOutFetch = async () => await Promise.resolve(Response.json(null, { status: 200 }));

    await expect(fetchSignedInUserId(signedOutFetch)).resolves.toStrictEqual(Option.none());

    const outageFetch = async () => await Promise.resolve(new Response("down", { status: 503 }));

    await expect(fetchSignedInUserId(outageFetch)).rejects.toThrow("503");
  });

  it("App wires multi-tab listeners and tabPerson in the browser and cleans up on unmount", async () => {
    resetTabPerson();

    const { dispatchStorage, listeners, target } = fakeTarget();
    const storageMap = new Map<string, string>();
    const storageWrites: string[] = [];
    const reloads: string[] = [];

    const fakeLocalStorage = {
      getItem: (key: string) => storageMap.get(key) ?? null,
      key: (index: number) => [...storageMap.keys()][index] ?? null,
      get length() {
        return storageMap.size;
      },
      removeItem: (key: string) => {
        storageMap.delete(key);
      },
      setItem: (key: string, value: string) => {
        storageWrites.push(`${key}=${value}`);
        storageMap.set(key, value);
      },
    };

    const previousWindow = globalThis.window;
    const previousStorage = globalThis.localStorage;

    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: fakeLocalStorage,
    });
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        addEventListener: target.addEventListener,
        localStorage: fakeLocalStorage,
        location: {
          assign: (url: string) => {
            reloads.push(`assign:${url}`);
          },
          origin: "http://127.0.0.1:3001",
          pathname: "/login",
          reload: () => {
            reloads.push("reload");
          },
        },
        removeEventListener: target.removeEventListener,
      },
    });

    const signedInSession = CurrentSessionQuery.toLayer(
      Effect.succeed(() =>
        Effect.succeed({
          hasPassword: true,
          origin: "http://127.0.0.1:3001",
          user: {
            activeWorkspaceId: null,
            email: "ada@example.test",
            emailVerified: true,
            id: ada,
            impersonatedBy: null,
            language: "en",
            name: "Ada",
            role: null,
            twoFactorEnabled: false,
          },
        }),
      ),
    );

    const Root = Component.provide(
      App,
      Layer.mergeAll(
        ReadRouterHashCommand.layer,
        Layer.provideMerge(ShowToastCommand.layer, Toaster.layer),
      ),
    );
    const appLayer = Layer.mergeAll(
      Router.static({ routes: AppRoute, url: "/login" }),
      ServerDomainLayer,
      CurrentCalendarDayQuery.layer,
      StaffHttpQueriesLayer,
      signedInSession,
      SignOutCommand.toLayer(Effect.succeed(() => Effect.void)),
      Layer.mergeAll(AuthCommandsLayer, BrowserStorageCommandsLayer).pipe(
        Layer.provide(
          Layer.mergeAll(AuthService.ssrLayer, BrowserStorage.memoryLayer, FetchHttpClient.layer),
        ),
      ),
    ).pipe(Layer.provideMerge(Query.layer()));

    try {
      await Effect.gen(function* () {
        yield* HtmlPlay.make(Component.provide(Root, appLayer), {
          route: AppRoute.Login({ search: {} }),
        });

        expect(listeners.storage.size).toBe(1);
        expect(listeners.pageshow.size).toBe(1);
        expect(tabPerson()).toStrictEqual(Option.some(ada));
        expect(
          storageWrites.some(
            (entry) =>
              entry === `${sessionNewsKey}=${JSON.stringify({ kind: "signedIn", userId: ada })}`,
          ),
        ).toBeTruthy();

        // Seed per-person storage and confirm forgetPersonKeysEffect clears only Ada's keys.
        const adaKey = personKeyOf("studio-draft", { userId: ada, workspaceId: "ws_1" });
        const bobKey = personKeyOf("studio-draft", { userId: bob, workspaceId: "ws_1" });

        fakeLocalStorage.setItem(adaKey, "ada-draft");
        fakeLocalStorage.setItem(bobKey, "bob-draft");
        yield* forgetPersonKeysEffect(ada).pipe(Effect.provide(BrowserStorage.liveLayer));
        expect(storageMap.has(adaKey)).toBeFalsy();
        expect(storageMap.has(bobKey)).toBeTruthy();

        // Another tab signs out -> this tab marks itself leaving and reloads.
        dispatchStorage(sessionNewsKey, JSON.stringify({ kind: "signedOut" }));
        expect(isLeaving()).toBeTruthy();
        expect(reloads).toStrictEqual(["reload"]);
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);

      // After App scope closes, both listeners and tabPerson are cleaned up.
      expect(listeners.storage.size).toBe(0);
      expect(listeners.pageshow.size).toBe(0);
      expect(tabPerson()).toStrictEqual(Option.none());
    } finally {
      resetTabPerson();
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: previousWindow,
      });
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: previousStorage,
      });
    }
  });
});
