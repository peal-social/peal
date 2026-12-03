import * as Schema from "effect/Schema";

const isPlain = Schema.is(Schema.Union([Schema.String, Schema.Number, Schema.Boolean]));

/**
 * A field a fake server was sent, as text: a string, a number or a boolean
 * as `String` writes it; anything else (absent, null, an object) as
 * `fallback`.
 */
export const textOf = (value: unknown, fallback = ""): string =>
  isPlain(value) ? String(value) : fallback;
