import { Schema } from "effect";

// The server's list (src/workspace/domain/roles.ts) is the source; a test
// keeps them equal.
export const RoleSchema = Schema.Literals([
  "owner",
  "admin",
  "editor",
  "contributor",
  "viewer",
]).annotate({
  description:
    "A member's role in a workspace, from most to least trusted: `owner`, `admin`, `editor`, `contributor`, `viewer`.",
  identifier: "Role",
});

export type Role = typeof RoleSchema.Type;
