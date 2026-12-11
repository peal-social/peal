import { describe, expect, it } from "@effect/vitest";
import { Bell, Tag, Users } from "lucide";
import { filterSettingsSidebarGroups } from "../src/effect/workspace/sidebar";
import type { SettingsSidebarGroup } from "../src/effect/workspace/sidebar";

// Synthetic groups, as peal-web builds them from its pages.
const groups: readonly SettingsSidebarGroup[] = [
  {
    items: [
      { active: true, href: "/w/notifications", icon: Bell, label: "Notifications" },
      { active: false, href: "/w/settings/replies", icon: Tag, label: "Réponses aux commentaires" },
    ],
    key: "personal",
    title: "Personnel",
  },
  {
    items: [{ active: false, href: "/w/settings/members", icon: Users, label: "Members" }],
    key: "administration",
    title: "Administration",
  },
];

const labelsOf = (filtered: readonly SettingsSidebarGroup[]) =>
  filtered.map((group) => [group.key, group.items.map(({ label }) => label)]);

describe("filterSettingsSidebarGroups", () => {
  it("keeps every page for an empty or blank query", () => {
    expect(filterSettingsSidebarGroups(groups, "")).toEqual(groups);
    expect(filterSettingsSidebarGroups(groups, "   ")).toEqual(groups);
  });

  it("finds a page by part of its label, case and accents aside", () => {
    expect(labelsOf(filterSettingsSidebarGroups(groups, "REPONSES"))).toEqual([
      ["personal", ["Réponses aux commentaires"]],
    ]);
    expect(labelsOf(filterSettingsSidebarGroups(groups, " mem "))).toEqual([
      ["administration", ["Members"]],
    ]);
  });

  it("drops a group left without a page, and every group when nothing matches", () => {
    expect(labelsOf(filterSettingsSidebarGroups(groups, "notif"))).toEqual([
      ["personal", ["Notifications"]],
    ]);
    expect(filterSettingsSidebarGroups(groups, "invoices 2019")).toEqual([]);
  });

  it("matches labels only, not group headings", () => {
    expect(filterSettingsSidebarGroups(groups, "administration")).toEqual([]);
  });
});
