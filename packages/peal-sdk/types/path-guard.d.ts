import type { JsonValue } from "./webhooks.ts";
/** Options that carry path values, as the generated client resolves them. */
export declare const hasPathValues: (options: unknown) => options is {
    readonly path: Readonly<Record<string, JsonValue | undefined>>;
};
/**
 * Throws a `TypeError` naming the first path value that is empty, `.` or
 * `..`, or that is not text or a number: every path value of the API is
 * text, and the URL builder joins an array, so `[".."]` would pass as `..`.
 */
export declare const refuseDotSegments: (path: Readonly<Record<string, JsonValue | undefined>>) => void;
