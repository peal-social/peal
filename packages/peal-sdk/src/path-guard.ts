// The client's `requestValidator`: it refuses a path value that would send
// the call to another endpoint. The URL keeps an empty value as an empty
// segment, and `new Request` resolves `.` and `..` before the server sees
// them, so `media.get` with `..` would read `/api/v1/` and `tags.remove`
// with `.` would delete at `/api/v1/tags/`. It runs before the request is
// built, so nothing is sent.
import type { JsonValue } from "./webhooks.ts";

/** Empty, `.` or `..`, with each dot spelt as it is or as `%2e`. */
const dotSegment = /^(?:\.|%2e){0,2}$/iu;

const isText = (value: JsonValue): value is string => typeof value === "string";

/** Text or a finite number: what the URL builder writes as one segment. */
const isSegment = (value: JsonValue): value is number | string =>
  typeof value === "string" ||
  (typeof value === "number" && Number.isFinite(value));

/** Options that carry path values, as the generated client resolves them. */
export const hasPathValues = (
  options: unknown
): options is {
  readonly path: Readonly<Record<string, JsonValue | undefined>>;
} =>
  typeof options === "object" &&
  options !== null &&
  "path" in options &&
  typeof options.path === "object" &&
  options.path !== null;

/**
 * Throws a `TypeError` naming the first path value that is empty, `.` or
 * `..`, or that is not text or a number: every path value of the API is
 * text, and the URL builder joins an array, so `[".."]` would pass as `..`.
 */
export const refuseDotSegments = (
  path: Readonly<Record<string, JsonValue | undefined>>
): void => {
  for (const [name, value] of Object.entries(path)) {
    if (value === undefined || !isSegment(value)) {
      throw new TypeError(`The path value "${name}" must be text.`);
    }

    if (isText(value) && dotSegment.test(value)) {
      throw new TypeError(
        `The path value "${name}" cannot be empty, "." or "..".`
      );
    }
  }
};
