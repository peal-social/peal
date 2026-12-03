import type { Permission } from "./Permission.ts";
import type { Role } from "./Role.ts";

/**
 * What one model grants each role: the permissions it names, by role. A
 * model exports its own (`grants`), as data; the server joins every model's
 * into the table the `Session` middleware reads (`joinGrants`), so adding a
 * permission touches only the model that checks it. A role a model does not
 * list holds none of its permissions.
 */
export type Grants = { readonly [R in Role]?: ReadonlyArray<Permission> };

/** Every model's grants as one table: each role's permissions, each once, sorted. */
export const joinGrants = (
  ...all: ReadonlyArray<Grants>
): Record<Role, ReadonlyArray<Permission>> => {
  const of = (role: Role): ReadonlyArray<Permission> =>
    [...new Set(all.flatMap((grants) => grants[role] ?? []))].sort();
  return {
    owner: of("owner"),
    admin: of("admin"),
    editor: of("editor"),
    contributor: of("contributor"),
    viewer: of("viewer"),
  };
};

/** The permissions in `wanted` that `held` does not cover. */
export const notHeld = (
  wanted: ReadonlyArray<string>,
  held: ReadonlyArray<string>,
): ReadonlyArray<string> => wanted.filter((permission) => !held.includes(permission));
