import type { JsonValue } from "./webhooks.ts";

/** Whether `value` is a non-null, non-array JSON object record. */
export const isRecord = (
  value: unknown
): value is Readonly<Record<string, JsonValue>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
