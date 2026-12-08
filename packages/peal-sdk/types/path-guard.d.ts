import type { JsonValue } from "./webhooks.ts";
/** Options that carry path values, as the generated client resolves them. */
export declare const hasPathValues: (options: unknown) => options is {
    readonly path: Readonly<Record<string, JsonValue>>;
};
/** Throws a `TypeError` naming the first path value that is empty, `.` or `..`. */
export declare const refuseDotSegments: (path: Readonly<Record<string, JsonValue>>) => void;
