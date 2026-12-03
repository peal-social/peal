import * as Schema from "effect/Schema";

/**
 * A workspace's slug: the name its pages take in the web app's addresses
 * (`/w/north-studio`). Lower-case letters, digits and single hyphens between
 * them, 2 to 48 characters. Unique across the server.
 */
export const Slug = Schema.String.check(
  Schema.isPattern(/^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){1,47}$/u),
).pipe(Schema.brand("WorkspaceSlug"));
export type Slug = typeof Slug.Type;

/** A workspace's name, as people read it: one line, 1 to 80 characters. */
export const WorkspaceName = Schema.Trim.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(80),
  Schema.isPattern(/^[^\p{Cc}]*$/u),
);
