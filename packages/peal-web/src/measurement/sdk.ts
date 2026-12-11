import { Effect, Option } from "effect";
import { browserLocalStorage, browserSessionStorage, BrowserStorage } from "#browser/storage.ts";
import type { ExceptionProperties } from "./exceptions.ts";
import type { anonymousConfig, identifiedConfigOf, initOptionsOf } from "./options.ts";

/** The SDK's options, as `initOptionsOf` writes them. */
export type SdkOptions = ReturnType<typeof initOptionsOf>;

/** What changes in place between the two measured modes. */
export type SdkSwitch = ReturnType<typeof identifiedConfigOf> | typeof anonymousConfig;

/** The part of the SDK the web app uses, which tests record. */
export interface MeasurementSdk {
  readonly init: (token: string, options: SdkOptions) => void;
  readonly identify: (distinctId: string) => void;
  /** Forgets the person; with `newDevice`, the browser's id too. */
  readonly reset: (newDevice: boolean) => void;
  readonly group: (type: string, key: string) => void;
  readonly resetGroups: () => void;
  readonly register: (properties: Record<string, boolean | string>) => void;
  readonly unregister: (property: string) => void;
  readonly set_config: (config: SdkSwitch) => void;
  readonly startSessionRecording: () => void;
  readonly stopSessionRecording: () => void;
  readonly captureException: (error: Error, properties: ExceptionProperties) => void;
  readonly get_session_id: () => string;
  /** Who the SDK says events are about now. */
  readonly get_distinct_id: () => string;
  /**
   * Removes what the SDK keeps in the browser's storage (its `ph_` keys),
   * once the person withdrew or signed out.
   */
  readonly clearStorage: () => void;
}

// What the SDK writes to the browser's storage: `ph_<token>_…` keys.
const isTheSdks = (key: string) => key.startsWith("ph_") || key.startsWith("__ph");

const clearStorage = () => {
  for (const maybeStorage of [browserLocalStorage(), browserSessionStorage()]) {
    for (const storage of Option.toArray(maybeStorage)) {
      try {
        const keys = Array.from({ length: storage.length }, (_, index) =>
          storage.key(index),
        ).filter((key): key is string => key !== null && isTheSdks(key));

        for (const key of keys) {
          storage.removeItem(key);
        }
      } catch {
        // Storage refused in private mode: nothing to clear.
      }
    }
  }
};

/** Effect-native PostHog storage cleanup backed by `BrowserStorage`. */
export const clearMeasurementStorageEffect: Effect.Effect<void, never, BrowserStorage> = Effect.gen(
  function* clear() {
    const { local, session } = yield* BrowserStorage;

    for (const store of [local, session]) {
      const keys = yield* store.keys.pipe(Effect.orElseSucceed(() => [] as readonly string[]));

      yield* Effect.forEach(
        keys.filter(isTheSdks),
        (key) => store.remove(key).pipe(Effect.ignore),
        { concurrency: 1, discard: true },
      );
    }
  },
);

/**
 * Loads the SDK, pinned and bundled with the app (session replay and
 * tracing headers inlined, no script loader): nothing is fetched from
 * PostHog at run time, and its code is downloaded only once a page is
 * measured. The only place that imports it.
 */
export const loadSdk = async (): Promise<MeasurementSdk> => {
  const { default: posthog } = await import("posthog-js/full/no-external");

  return {
    captureException: (error, properties) => {
      posthog.captureException(error, properties);
    },
    clearStorage,
    get_distinct_id: () => posthog.get_distinct_id(),
    get_session_id: () => posthog.get_session_id(),
    group: (type, key) => {
      posthog.group(type, key);
    },
    identify: (distinctId) => {
      posthog.identify(distinctId);
    },
    init: (token, options) => {
      posthog.init(token, options);
    },
    register: (properties) => {
      posthog.register(properties);
    },
    reset: (newDevice) => {
      posthog.reset(newDevice);
    },
    resetGroups: () => {
      posthog.resetGroups();
    },
    set_config: (config) => {
      posthog.set_config(config);
    },
    startSessionRecording: () => {
      posthog.startSessionRecording();
    },
    stopSessionRecording: () => {
      posthog.stopSessionRecording();
    },
    unregister: (property) => {
      posthog.unregister(property);
    },
  };
};
