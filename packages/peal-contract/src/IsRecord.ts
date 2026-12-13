import type * as Schema from "effect/Schema";

/** Whether `value` is a non-null, non-array plain object record. */
export const isRecord = (value: unknown): value is Schema.JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);
