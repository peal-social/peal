import * as Schema from "effect/Schema";

/**
 * Something that will go out with a file and keeps it from being deleted
 * meanwhile: a post scheduled or publishing, or an article on its way. The
 * model that owns it holds the file when it is scheduled and releases it
 * when it is done or no longer going out. Drafts never hold a file.
 */
export const Holder = Schema.Struct({
  type: Schema.Literals(["post", "article"]),
  id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
});
export type Holder = typeof Holder.Type;

export const sameHolder = (a: Holder, b: Holder): boolean => a.type === b.type && a.id === b.id;
