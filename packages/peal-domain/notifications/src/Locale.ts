import * as Schema from "effect/Schema";

/** The languages Peal writes to people in. */
export const Locale = Schema.Literals(["en", "fr"]);
export type Locale = typeof Locale.Type;
