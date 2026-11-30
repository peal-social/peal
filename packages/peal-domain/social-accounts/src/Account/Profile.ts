import * as Schema from "effect/Schema";

/**
 * What the platform shows of an account, read at each sign-in: the name
 * people mention it by (`@peal_example`, a site's home page, a Slack
 * `#channel`), its display name and its picture. Personal data: it lives
 * on the account only, never in the events other models read, and goes
 * with the account (`ForgetAccount`).
 */
export const Profile = {
  handle: Schema.NonEmptyString,
  displayName: Schema.NullOr(Schema.NonEmptyString),
  avatarUrl: Schema.NullOr(Schema.String),
};
export const ProfileSchema = Schema.Struct(Profile);
export type Profile = typeof ProfileSchema.Type;

/** The longest name a workspace gives one of its accounts. */
export const maxLabelLength = 60;

/**
 * The name a workspace gives an account, to tell its accounts apart: one
 * line, shown in Peal beside the platform's handle and never instead of it,
 * and never sent to a platform.
 */
export const Label = Schema.String.check(
  Schema.isBetweenLength(1, maxLabelLength),
  Schema.makeFilter((label: string) => label === label.trim(), {
    expected: "a name without spaces around it",
  }),
  Schema.makeFilter((label: string) => !/\p{Cc}/u.test(label), {
    expected: "a name on one line, without control characters",
  }),
);
export type Label = typeof Label.Type;
