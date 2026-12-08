// The key `createPeal`'s client sends: `apiKey`, else `PEAL_API_KEY` read
// when the client is created. Without one, the client is still made, so a
// module that creates it can be imported where the key is not set, and
// each call fails before anything is sent.

/** An API key, or a function that gives one before each call (an OAuth access token that rotates, say). */
export type ApiKey = string | (() => Promise<string> | string);

/** The variable the client reads the key from when it is given no `apiKey`. */
const variable = "PEAL_API_KEY";

/** The part of a runtime's `process` global the client reads. */
interface ProcessLike {
  readonly env?: { readonly PEAL_API_KEY?: string };
}

const hasProcess = (
  value: unknown
): value is { readonly process: ProcessLike } =>
  typeof value === "object" &&
  value !== null &&
  "process" in value &&
  typeof value.process === "object" &&
  value.process !== null;

/**
 * `PEAL_API_KEY` from the runtime's `process` global, where there is one.
 * A runtime that refuses to read the environment gives `undefined`.
 */
export const environmentKey = (): string | undefined => {
  // Read through a plain value: without Node.js's types, `globalThis`
  // does not narrow.
  const runtime: unknown = globalThis;

  try {
    return hasProcess(runtime) ? runtime.process.env?.PEAL_API_KEY : undefined;
  } catch {
    return undefined;
  }
};

const isKeyFunction = (
  key: ApiKey | undefined
): key is () => Promise<string> | string => typeof key === "function";

/**
 * The client's `auth` callback, called before each call is built: it gives
 * the key, or throws when there is none, so the call fails before anything
 * is sent. An empty `apiKey` is refused, and does not fall back to
 * `PEAL_API_KEY`.
 */
export const keyCallback = (
  apiKey: ApiKey | undefined
): (() => Promise<string>) => {
  const key = apiKey ?? environmentKey();

  return async () => {
    if (isKeyFunction(key)) {
      const given = await key();

      if (given === "") {
        throw new Error("The apiKey function gave an empty key.");
      }

      return given;
    }

    if (key === undefined || key === "") {
      throw new Error(
        `No API key. Pass apiKey to createPeal, or set ${variable}.`
      );
    }

    return key;
  };
};
