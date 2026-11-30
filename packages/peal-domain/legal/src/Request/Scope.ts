import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * What an authority's request asks about: the closed accounts with an email
 * address, an account by its id (closed or not), or a workspace by its id,
 * whose connections it reaches.
 */
export const Subject = Schema.Union([
  Schema.Struct({ email: Schema.NonEmptyString }),
  Schema.Struct({ userId: UserId }),
  Schema.Struct({ workspaceId: WorkspaceId }),
]);
export type Subject = typeof Subject.Type;

/**
 * What a request may ask for, by the décret's categories (n° 2021-1362):
 * `identity`, who held a closed account (art. 2); `identifiers`, the
 * identifiers it signed in with (art. 3); `payments`, the references of its
 * payments (art. 4); `connections`, the connections that created, changed
 * or deleted content (art. 5). Persisted names: add, never rename.
 */
export const Cover = Schema.Literals(["identity", "identifiers", "payments", "connections"]);
export type Cover = typeof Cover.Type;

/** What a request covers: each category once, at least one. The answer holds nothing else. */
export const Covers = Schema.NonEmptyArray(Cover).check(Schema.isUnique());
export type Covers = typeof Covers.Type;
