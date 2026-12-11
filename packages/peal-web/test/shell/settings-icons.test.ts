import { describe, expect, it } from "@effect/vitest";
import { navigationOf } from "#shell/navigation.ts";
import { settingsPageIcons } from "#shell/settings-icons.ts";
import { permissionsOf } from "#workspaces/permissions.ts";

// Every settings page an owner may open (an owner opens them all), from the
// sidebar's own groups.
const settingsPages = navigationOf({
  pathname: "/synthetic-studio/settings",
  permissions: permissionsOf("owner"),
  workspace: "synthetic-studio",
}).sectionGroups.flatMap(({ links }) => links.map(({ page }) => page));

describe("the settings sidebar's icons", () => {
  it("gives every settings page an icon of its own", () => {
    expect(settingsPages.length).toBeGreaterThan(0);

    const icons = settingsPages.map((page) => settingsPageIcons[page]);

    expect(icons.every((node) => node !== undefined)).toBe(true);
    // One per page: no two settings pages share an icon.
    expect(new Set(icons).size).toBe(settingsPages.length);
  });
});
