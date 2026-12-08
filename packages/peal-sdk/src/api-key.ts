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

const missing = `No API key. Pass apiKey to createPeal, or set ${variable}.`;

/** Whether the text holds a control character, which no header value may hold. */
const hasControlCharacter = (text: string): boolean => {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.codePointAt(index) ?? 0;

    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }

  return false;
};

/** Text that is not empty: plain JavaScript can give a key that is not. */
const isKeyText = (key: unknown): key is string =>
  typeof key === "string" && key !== "";

/**
 * The client's `auth` callback, called before each call is built: it gives
 * the key, or throws when there is none, so the call fails before anything
 * is sent. An empty `apiKey` is refused, and does not fall back to
 * `PEAL_API_KEY`. A key holding a line break is refused with a message
 * that does not repeat it.
 */
export const keyCallback = (
  apiKey: ApiKey | undefined
): (() => Promise<string>) => {
  const key = apiKey ?? environmentKey();

  return async () => {
    const given: unknown = isKeyFunction(key) ? await key() : key;

    if (!isKeyText(given)) {
      throw new Error(
        isKeyFunction(key) ? "The apiKey function gave no key." : missing
      );
    }

    if (hasControlCharacter(given.trim())) {
      throw new Error(
        "The API key holds a line break or another control character."
      );
    }

    return given;
  };
};

/** Resolved options carrying their headers, as the generated client builds them. */
export const hasHeaders = (
  options: unknown
): options is { readonly headers: Headers } =>
  typeof options === "object" &&
  options !== null &&
  "headers" in options &&
  options.headers instanceof Headers;

/**
 * Refuses a call whose resolved headers carry no `authorization`: a call's
 * own `auth` option can replace the client's key, `undefined` included.
 */
export const refuseMissingKey = (headers: Headers | undefined): void => {
  if (headers?.has("authorization") !== true) {
    throw new Error(missing);
  }
};
