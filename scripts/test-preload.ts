import { afterAll } from "bun:test";

// Bun test preload for `@effect/vitest` 4.2.0 compatibility on Bun 1.4.x.
//
// `bun test` omits Vitest's `TestRunner.getCurrentSuite` / `ctx.signal` / `Proxy` receiver
// hooks that `@effect/vitest`'s internal layer/effect runner expects. This preload patches
// `@effect/vitest/dist/internal/internal.js` on load and provides an isolated `sessionStorage`
// stub for browser-helper unit tests.
import { plugin } from "bun";

// Provide Web Storage `sessionStorage` for browser-helper unit tests and reset
// it after every file so isolated test files can never leak storage state.
const storageEntries = new Map<string, string>();

if (globalThis.sessionStorage === undefined) {
  const memoryStorage: Storage = {
    clear: () => {
      storageEntries.clear();
    },
    getItem: (key: string) => storageEntries.get(key) ?? null,
    key: (index: number) => [...storageEntries.keys()][index] ?? null,
    get length() {
      return storageEntries.size;
    },
    removeItem: (key: string) => {
      storageEntries.delete(key);
    },
    setItem: (key: string, value: string) => {
      storageEntries.set(key, value);
    },
  };

  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: memoryStorage,
    writable: true,
  });
}

afterAll(() => {
  storageEntries.clear();
});

const effectVitestInternalPattern =
  /@effect\/vitest\/dist\/internal\/internal\.js$/u;

plugin({
  name: "peal-effect-vitest-bun-compat",
  setup(build) {
    build.onLoad({ filter: effectVitestInternalPattern }, async (args) => {
      const raw = await Bun.file(args.path).text();

      const patched = raw
        .replace(
          "const getCurrentSuite = V.TestRunner.getCurrentSuite;",
          "const getCurrentSuite = V.TestRunner?.getCurrentSuite;"
        )
        .replace(
          "const settleOnAbort = (ctx, promise) => {",
          "const settleOnAbort = (ctx, promise) => { if (!ctx?.signal) return promise;"
        )
        .replace(
          "return Reflect.get(target, property, receiver);",
          "const val = Reflect.get(target, property, target); return typeof val === 'function' ? val.bind(target) : val;"
        )
        .replace(
          'const withFixturesOf = (source, f) => Object.defineProperty(f, "toString", {\n  value: () => source.toString()\n});',
          "const withFixturesOf = (_source, f) => f;"
        )
        .replace(
          "const runHook = (fn, run) => withFixturesOf(fn, (...args) => {",
          "const runHook = (fn, run) => withFixturesOf(fn, () => { const args = [];"
        )
        .replace(
          "withFixturesOf(self, ctx => run(ctx, [ctx], self))",
          "withFixturesOf(self, () => run(undefined, [undefined], self))"
        )
        .replace(
          `  return Object.assign(register(it), {\n    skip: register(it.skip),\n    skipIf: condition => register(it.skipIf(condition)),\n    runIf: condition => register(it.runIf(condition)),\n    only: register(it.only),\n    each,\n    fails: register(it.fails),\n    prop\n  });`,
          `  return Object.defineProperty(Object.assign(register(it), { skip: register(it.skip), skipIf: condition => register(it.skipIf(condition)), runIf: condition => register(it.runIf(condition)), each, fails: register(it.fails), prop }), "only", { get() { return register(it.only); } });`
        )
        .replace(
          "const currentSuite = getCurrentSuite();",
          "if (typeof getCurrentSuite !== 'function') { return V.describe('', suiteOptions, () => { V.beforeAll(() => runPromise(Effect.asVoid(contextEffect)), timeout); V.afterAll(() => closeScope(), timeout); return args[0](makeBlockMethods(provide, parentPerTest)); }); }\n    const currentSuite = getCurrentSuite();"
        );

      return { contents: patched, loader: "js" };
    });
  },
});
