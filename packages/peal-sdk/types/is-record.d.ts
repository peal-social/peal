import type { JsonValue } from "./webhooks.ts";
/** Whether `value` is a non-null, non-array JSON object record. */
export declare const isRecord: (value: unknown) => value is Readonly<Record<string, JsonValue>>;
