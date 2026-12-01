import { describe, expect, it } from "@effect/vitest";

import { permissionsFor, permissionsOf } from "#workspaces/permissions.ts";

// Staff acting as a member read the workspace's numbers but no comment and
// no message, and publish nothing: the server's session strips those
// permissions, so the pages offer none of them (the end-to-end run found
// the sidebar's Inbox offered to staff acting as an owner).
describe("the permissions the pages read", () => {
  it("are the role's in the person's own session", () => {
    expect(permissionsFor("owner", false)).toStrictEqual(
      permissionsOf("owner")
    );
  });

  it("leave out what the server withholds while staff act as the person", () => {
    const actingAs = permissionsFor("owner", true);

    expect(
      [
        "inbox:read",
        "messages:read",
        "post:publish",
        "apiKey:read",
        "organization:delete",
      ].filter((permission) => actingAs.includes(permission))
    ).toStrictEqual([]);
    expect(
      ["analytics:read", "post:read"].filter(
        (permission) => !actingAs.includes(permission)
      )
    ).toStrictEqual([]);
  });
});
