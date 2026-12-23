import * as Schema from "effect/Schema";

const singleAddressPattern =
  /^(?!\.)(?!.*\.\.)[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}(?<!\.)@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])$/u;

/** Exactly one plain address: no display name, no list, no whitespace. */
export const SingleEmailAddress = Schema.String.check(
  Schema.isMaxLength(254),
  Schema.isPattern(singleAddressPattern, {
    description: "One email address, such as `dana@client.example`",
  }),
);
export type SingleEmailAddress = typeof SingleEmailAddress.Type;
