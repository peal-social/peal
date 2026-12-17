import * as Schema from "effect/Schema";

const between = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

/** A wall-clock time of day to the minute, e.g. `{ hour: 9, minute: 30 }`. */
export const LocalTime = Schema.Struct({
  hour: between(0, 23),
  minute: between(0, 59),
});
export type LocalTime = typeof LocalTime.Type;
