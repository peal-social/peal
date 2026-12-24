// Preload for `bun test` (bunfig.toml): keeps every test file's `vitest` and
// `@effect/vitest` imports intact under Bun's native test runner, provides Web
// Storage, and bridges the three small runtime
// gaps between `@effect/vitest@4.2.0` and Bun 1.4.5-canary.20261203.1's
// built-in `vitest` module (`assert` export, `it.each` proxy binding, and
// `beforeAll` / anonymous `layer()` wrappers).
import { afterAll } from "bun:test";
import * as nodeAssert from "node:assert";

import { plugin } from "bun";

const isPlainObject = (
  value: unknown
): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const isArrayLike = (value: unknown): value is readonly unknown[] =>
  Array.isArray(value);

const hasLength = (value: unknown): value is { readonly length: number } =>
  value !== null &&
  typeof value === "object" &&
  "length" in value &&
  typeof value.length === "number";

const hasSize = (value: unknown): value is { readonly size: number } =>
  value !== null &&
  typeof value === "object" &&
  "size" in value &&
  typeof value.size === "number";

const sizeOf = (value: unknown): number => {
  if (typeof value === "string") {
    return value.length;
  }

  if (hasLength(value)) {
    return value.length;
  }

  if (hasSize(value)) {
    return value.size;
  }

  if (isPlainObject(value)) {
    return Object.keys(value).length;
  }

  return 0;
};

const deepMatches = (haystack: unknown, subset: unknown): boolean => {
  if (Object.is(haystack, subset)) {
    return true;
  }

  if (isArrayLike(subset)) {
    if (!isArrayLike(haystack) || haystack.length !== subset.length) {
      return false;
    }

    return subset.every((item, index) => deepMatches(haystack[index], item));
  }

  if (isPlainObject(subset) && isPlainObject(haystack)) {
    for (const [key, expected] of Object.entries(subset)) {
      if (!(key in haystack) || !deepMatches(haystack[key], expected)) {
        return false;
      }
    }

    return true;
  }

  return false;
};

const deepEqualBool = (left: unknown, right: unknown): boolean => {
  try {
    nodeAssert.deepStrictEqual(left, right);

    return true;
  } catch {
    return false;
  }
};

const assertOk = (value: unknown, message?: string): void => {
  if (message === undefined) {
    nodeAssert.ok(value);
  } else {
    nodeAssert.ok(value, message);
  }
};

const assertStrictEqual = (
  actual: unknown,
  expected: unknown,
  message?: string
): void => {
  if (message === undefined) {
    nodeAssert.strictEqual(actual, expected);
  } else {
    nodeAssert.strictEqual(actual, expected, message);
  }
};

const assertNotStrictEqual = (
  actual: unknown,
  expected: unknown,
  message?: string
): void => {
  if (message === undefined) {
    nodeAssert.notStrictEqual(actual, expected);
  } else {
    nodeAssert.notStrictEqual(actual, expected, message);
  }
};

const assertDeepStrictEqual = (
  actual: unknown,
  expected: unknown,
  message?: string
): void => {
  if (message === undefined) {
    nodeAssert.deepStrictEqual(actual, expected);
  } else {
    nodeAssert.deepStrictEqual(actual, expected, message);
  }
};

const assertNotDeepStrictEqual = (
  actual: unknown,
  expected: unknown,
  message?: string
): void => {
  if (message === undefined) {
    nodeAssert.notDeepStrictEqual(actual, expected);
  } else {
    nodeAssert.notDeepStrictEqual(actual, expected, message);
  }
};

const assertEqual = (
  actual: unknown,
  expected: unknown,
  message?: string
): void => {
  if (message === undefined) {
    nodeAssert.equal(actual, expected);
  } else {
    nodeAssert.equal(actual, expected, message);
  }
};

const assertNotEqual = (
  actual: unknown,
  expected: unknown,
  message?: string
): void => {
  if (message === undefined) {
    nodeAssert.notEqual(actual, expected);
  } else {
    nodeAssert.notEqual(actual, expected, message);
  }
};

const assertMatch = (
  value: string,
  pattern: RegExp,
  message?: string
): void => {
  if (message === undefined) {
    nodeAssert.match(value, pattern);
  } else {
    nodeAssert.match(value, pattern, message);
  }
};

const assertDoesNotMatch = (
  value: string,
  pattern: RegExp,
  message?: string
): void => {
  if (message === undefined) {
    nodeAssert.doesNotMatch(value, pattern);
  } else {
    nodeAssert.doesNotMatch(value, pattern, message);
  }
};

const assertDoesNotThrow = (fn: () => void, message?: string): void => {
  if (message === undefined) {
    nodeAssert.doesNotThrow(fn);
  } else {
    nodeAssert.doesNotThrow(fn, message);
  }
};

const makeAssert = () =>
  Object.assign(
    (value: unknown, message?: string) => {
      assertOk(value, message);
    },
    nodeAssert,
    {
      deepEqual: assertDeepStrictEqual,
      deepInclude: (haystack: unknown, needle: unknown, message?: string) => {
        if (isArrayLike(haystack)) {
          assertOk(
            haystack.some(
              (item) => deepEqualBool(item, needle) || deepMatches(item, needle)
            ),
            message ?? `expected array to deepInclude ${JSON.stringify(needle)}`
          );

          return;
        }

        if (isPlainObject(haystack)) {
          assertOk(
            deepMatches(haystack, needle),
            message ??
              `expected object to deepInclude ${JSON.stringify(needle)}`
          );

          return;
        }

        nodeAssert.fail(message ?? "cannot deepInclude non-collection");
      },
      deepStrictEqual: assertDeepStrictEqual,
      doesNotThrow: assertDoesNotThrow,
      equal: assertEqual,
      exists: (value: unknown, message?: string) => {
        assertOk(value !== null && value !== undefined, message);
      },
      fail: (actual?: unknown, expected?: unknown, message?: string) => {
        if (typeof actual === "string" && expected === undefined) {
          nodeAssert.fail(actual);
        }

        nodeAssert.fail(message ?? `${String(actual)} vs ${String(expected)}`);
      },
      include: (haystack: unknown, needle: unknown, message?: string) => {
        if (typeof haystack === "string" && typeof needle === "string") {
          assertOk(haystack.includes(needle), message);

          return;
        }

        if (isArrayLike(haystack)) {
          assertOk(haystack.includes(needle), message);

          return;
        }

        if (isPlainObject(haystack) && isPlainObject(needle)) {
          for (const [key, expected] of Object.entries(needle)) {
            assertStrictEqual(haystack[key], expected, message);
          }

          return;
        }

        nodeAssert.fail(message ?? "cannot check include");
      },
      includeMembers: (
        superset: readonly unknown[],
        subset: readonly unknown[],
        message?: string
      ) => {
        for (const item of subset) {
          assertOk(
            superset.includes(item),
            message ??
              `expected array to include member ${JSON.stringify(item)}`
          );
        }
      },
      instanceOf: (
        value: unknown,
        constructor: abstract new (...args: never[]) => object,
        message?: string
      ) => {
        assertOk(value instanceof constructor, message);
      },
      isAbove: (left: number, right: number, message?: string) => {
        assertOk(left > right, message ?? `expected ${left} > ${right}`);
      },
      isArray: (value: unknown, message?: string) => {
        assertOk(Array.isArray(value), message);
      },
      isAtLeast: (left: number, right: number, message?: string) => {
        assertOk(left >= right, message ?? `expected ${left} >= ${right}`);
      },
      isAtMost: (left: number, right: number, message?: string) => {
        assertOk(left <= right, message ?? `expected ${left} <= ${right}`);
      },
      isBelow: (left: number, right: number, message?: string) => {
        assertOk(left < right, message ?? `expected ${left} < ${right}`);
      },
      isBoolean: (value: unknown, message?: string) => {
        assertStrictEqual(typeof value, "boolean", message);
      },
      isDefined: (value: unknown, message?: string) => {
        assertNotStrictEqual(value, undefined, message);
      },
      isEmpty: (value: unknown, message?: string) => {
        assertStrictEqual(sizeOf(value), 0, message);
      },
      isFalse: (value: unknown, message?: string) => {
        assertStrictEqual(value, false, message);
      },
      isFunction: (value: unknown, message?: string) => {
        assertStrictEqual(typeof value, "function", message);
      },
      isNotEmpty: (value: unknown, message?: string) => {
        assertOk(sizeOf(value) > 0, message);
      },
      isNotNull: (value: unknown, message?: string) => {
        assertNotStrictEqual(value, null, message);
      },
      isNotOk: (value: unknown, message?: string) => {
        assertOk(!value, message);
      },
      isNull: (value: unknown, message?: string) => {
        assertStrictEqual(value, null, message);
      },
      isNumber: (value: unknown, message?: string) => {
        assertStrictEqual(typeof value, "number", message);
      },
      isObject: (value: unknown, message?: string) => {
        assertOk(isPlainObject(value), message);
      },
      isOk: (value: unknown, message?: string) => {
        assertOk(value, message);
      },
      isString: (value: unknown, message?: string) => {
        assertStrictEqual(typeof value, "string", message);
      },
      isTrue: (value: unknown, message?: string) => {
        assertStrictEqual(value, true, message);
      },
      isUndefined: (value: unknown, message?: string) => {
        assertStrictEqual(value, undefined, message);
      },
      lengthOf: (value: unknown, expected: number, message?: string) => {
        assertStrictEqual(sizeOf(value), expected, message);
      },
      match: assertMatch,
      notDeepEqual: assertNotDeepStrictEqual,
      notDeepStrictEqual: assertNotDeepStrictEqual,
      notEqual: assertNotEqual,
      notExists: (value: unknown, message?: string) => {
        assertOk(value === null || value === undefined, message);
      },
      notInclude: (haystack: unknown, needle: unknown, message?: string) => {
        if (typeof haystack === "string" && typeof needle === "string") {
          assertOk(!haystack.includes(needle), message);

          return;
        }

        if (isArrayLike(haystack)) {
          assertOk(!haystack.includes(needle), message);
        }
      },
      notMatch: assertDoesNotMatch,
      notProperty: (value: unknown, prop: string, message?: string) => {
        assertOk(
          !isPlainObject(value) || !(prop in value),
          message ?? `expected object not to have property ${prop}`
        );
      },
      notStrictEqual: assertNotStrictEqual,
      property: (value: unknown, prop: string, message?: string) => {
        assertOk(isPlainObject(value) && prop in value, message);
      },
      propertyVal: (
        value: unknown,
        prop: string,
        expected: unknown,
        message?: string
      ) => {
        assertStrictEqual(
          isPlainObject(value) ? value[prop] : undefined,
          expected,
          message
        );
      },
      sameDeepMembers: (
        left: readonly unknown[],
        right: readonly unknown[],
        message?: string
      ) => {
        assertStrictEqual(left.length, right.length, message);
        const used = new Set<number>();

        for (const item of left) {
          const matchIndex = right.findIndex(
            (candidate, index) =>
              !used.has(index) && deepEqualBool(item, candidate)
          );

          assertOk(
            matchIndex !== -1,
            message ?? `missing deep member ${JSON.stringify(item)}`
          );
          used.add(matchIndex);
        }
      },
      strictEqual: assertStrictEqual,
      throws: (fn: () => void, error?: RegExp | Error, message?: string) => {
        if (error === undefined) {
          if (message === undefined) {
            nodeAssert.throws(fn);
          } else {
            nodeAssert.throws(fn, message);
          }
        } else if (message === undefined) {
          nodeAssert.throws(fn, error);
        } else {
          nodeAssert.throws(fn, error, message);
        }
      },
      typeOf: (value: unknown, expected: string, message?: string) => {
        assertStrictEqual(typeof value, expected, message);
      },
    }
  );

// Attach the assert bridge for the @effect/vitest ESM module transform below.
Object.defineProperty(globalThis, "__pealBunAssert", {
  configurable: true,
  value: makeAssert(),
  writable: true,
});

// Provide Web Storage `sessionStorage` for browser-helper unit tests. Bun runs this file, and its
// `afterAll`, once per process, so files only get their own storage and globals with `--isolate`,
// which `packages/app` uses because its tests replace `window` and `document`.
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

const effectVitestIndexPattern = /@effect\/vitest\/dist\/index\.js$/u;

const effectVitestInternalPattern =
  /@effect\/vitest\/dist\/internal\/internal\.js$/u;

plugin({
  name: "peal-effect-vitest-bun-compat",
  setup(build) {
    build.onLoad({ filter: effectVitestIndexPattern }, async (args) => {
      const source = await Bun.file(args.path).text();

      return {
        contents: `export const assert = globalThis.__pealBunAssert;\n${source}`,
        loader: "js",
      };
    });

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
