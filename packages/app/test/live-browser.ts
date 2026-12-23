import * as Effect from "effect/Effect";

export const makeMemoryStorage = (map: Map<string, string>): Storage => ({
  clear: () => {
    map.clear();
  },
  getItem: (key) => map.get(key) ?? null,
  key: (index) => [...map.keys()][index] ?? null,
  get length() {
    return map.size;
  },
  removeItem: (key) => {
    map.delete(key);
  },
  setItem: (key, value) => {
    map.set(key, value);
  },
});

interface PatchedBrowser {
  readonly restore: () => void;
}

const patchBrowser = (pathname: string, local: Map<string, string>): PatchedBrowser => {
  const localStorage = makeMemoryStorage(local);
  const sessionStorage = makeMemoryStorage(new Map());
  const names = ["window", "localStorage", "sessionStorage", "location"] as const;
  const original = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
  const location = {
    assign: () => undefined,
    href: `https://app.peal.example${pathname}`,
    origin: "https://app.peal.example",
    pathname,
    protocol: "https:",
    search: "",
  };
  const values = [
    { localStorage, location, sessionStorage },
    localStorage,
    sessionStorage,
    location,
  ];
  for (const [index, name] of names.entries()) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      value: values[index],
      writable: true,
    });
  }

  return {
    restore: () => {
      for (const [index, name] of names.entries()) {
        Object.defineProperty(
          globalThis,
          name,
          original[index] ?? { configurable: true, value: undefined, writable: true },
        );
      }
    },
  };
};

/** Runs `use` as if the app were open in a browser at `pathname`, never in demo mode. */
export const withLiveBrowser = <A>(
  pathname: string,
  use: (local: Map<string, string>) => A,
  local = new Map<string, string>(),
): A => {
  const browser = patchBrowser(pathname, local);
  try {
    return use(local);
  } finally {
    browser.restore();
  }
};

/** `withLiveBrowser` for the rest of the current scope. */
export const liveBrowser = (pathname: string) =>
  Effect.acquireRelease(
    Effect.sync(() => patchBrowser(pathname, new Map())),
    (browser) => Effect.sync(browser.restore),
  );
