import { describe, expect, it } from "@effect/vitest";
import * as HtmlSubscription from "effect/ui/html/HtmlSubscription";
import { buildKeySequences } from "peal-ui/effect/keyboard/keymap-provider";
import { createTranslator } from "#i18n/translator.ts";
import {
  workspaceCommandItems,
  workspaceKeymapBindings,
  workspaceShortcutGroups,
} from "#shell/workspace-commands.ts";
import { permissionsFor } from "#workspaces/permissions.ts";

describe("workspace-commands (KeymapProvider + uiCommand + uiShortcutSheet parity)", () => {
  const ownerPerms = permissionsFor("owner", false);
  const viewerPerms = permissionsFor("viewer", false);

  it("derives canonical chords from #shell/keys.ts and respects role permissions", () => {
    const ownerBindings = workspaceKeymapBindings({
      canAskAgent: true,
      canCreate: true,
      permissions: ownerPerms,
      workspaceId: "ws-studio",
    });

    expect(
      ownerBindings.some(
        (b) => b.id === "palette" && b.mod === true && b.keys[0] === "k" && b.whileModal === true,
      ),
    ).toBe(true);
    expect(ownerBindings.some((b) => b.id === "new-post" && b.keys.join(" ") === "c")).toBe(true);
    expect(ownerBindings.some((b) => b.id === "agent" && b.mod === true && b.keys[0] === "j")).toBe(
      true,
    );
    expect(
      ownerBindings.some((b) => b.id === "sidebar" && b.mod === true && b.keys[0] === "\\"),
    ).toBe(true);
    expect(
      ownerBindings.some((b) => b.id === "nav:/ws-studio/analytics" && b.keys.join(" ") === "g y"),
    ).toBe(true);
    expect(
      ownerBindings.some(
        (b) => b.id === "nav:/ws-studio/posts?layout=calendar" && b.keys.join(" ") === "g c",
      ),
    ).toBe(true);
    expect(
      ownerBindings.some((b) => b.id === "nav:/ws-studio/drafts" && b.keys.join(" ") === "g d"),
    ).toBe(true);
    expect(
      ownerBindings.some((b) => b.id === "nav:/ws-studio/approvals" && b.keys.join(" ") === "g a"),
    ).toBe(true);

    const viewerBindings = workspaceKeymapBindings({
      canAskAgent: false,
      canCreate: false,
      permissions: viewerPerms,
      workspaceId: "ws-studio",
    });

    // `?` opens the command menu's Help page; ⌘/ (and ⌘⇧/ on a keyboard
    // where / is shifted) the shortcut sheet.
    expect(ownerBindings.some((b) => b.id === "help" && b.keys.join(" ") === "?")).toBe(true);
    expect(ownerBindings.filter((b) => b.id === "shortcuts").every((b) => b.mod === true)).toBe(
      true,
    );
    // Typing in a field doesn't run ⌘/, except in the open sheet's search, where it closes it.
    expect(ownerBindings.some((b) => b.id === "shortcuts" && b.whileTyping === true)).toBe(false);
    const sheetOpenBindings = workspaceKeymapBindings({
      canAskAgent: false,
      canCreate: true,
      permissions: ownerPerms,
      shortcutsOpen: true,
      workspaceId: "ws-studio",
    });
    expect(
      sheetOpenBindings
        .filter((b) => b.id === "shortcuts")
        .every((b) => b.whileTyping === true && b.whileModal === true),
    ).toBe(true);

    expect(viewerBindings.some((b) => b.id === "new-post")).toBe(false);
    expect(viewerBindings.some((b) => b.id === "agent")).toBe(false);

    // Must never contain shadowed/unreachable rows when passed to HtmlSubscription.keySequences.
    expect(() => HtmlSubscription.keySequences(buildKeySequences(ownerBindings))).not.toThrow();
  });

  it("builds localized EN & FR command items including nested sub-pages", () => {
    for (const locale of ["en", "fr"] as const) {
      const tr = createTranslator(locale);
      const root = workspaceCommandItems({
        canCreate: true,
        permissions: ownerPerms,
        subpage: null,
        tr,
        workspaceId: "ws-studio",
        workspaces: [
          { name: "Studio", workspaceId: "ws-studio" },
          { name: "Atelier", workspaceId: "ws-atelier" },
        ],
      });

      expect(root.some((i) => i.id === "sub:theme" && i.hasSubpage === true)).toBe(true);
      expect(root.some((i) => i.id === "sub:workspaces" && i.hasSubpage === true)).toBe(true);
      expect(root.some((i) => i.id === "sub:post-filters" && i.hasSubpage === true)).toBe(true);

      for (const item of root) {
        expect(item.label).not.toContain("CommandMenu.");
        expect(item.group).not.toContain("CommandMenu.");
      }

      const theme = workspaceCommandItems({
        canCreate: true,
        permissions: ownerPerms,
        subpage: "theme",
        tr,
        workspaceId: "ws-studio",
        workspaces: [],
      });
      expect(theme.map((i) => i.id)).toEqual(["theme:system", "theme:light", "theme:dark"]);

      const postFilters = workspaceCommandItems({
        canCreate: true,
        permissions: ownerPerms,
        subpage: "post-filters",
        tr,
        workspaceId: "ws-studio",
        workspaces: [],
      });
      const help = workspaceCommandItems({
        canContactSupport: true,
        canCreate: true,
        permissions: viewerPerms,
        subpage: "help",
        tr,
        workspaceId: "ws-studio",
        workspaces: [],
      });
      expect(help.map((i) => i.id)).toEqual([
        "action:shortcuts",
        "external:docs",
        "action:support",
        "external:changelog",
        "external:status",
      ]);
      expect(help[0]?.shortcut).toEqual(["⌘", "/"]);
      expect(root.some((i) => i.id === "sub:help" && i.shortcut?.join("") === "?")).toBe(true);

      // No support chat to open (none set up, or someone is impersonating): no Contact support.
      const helpWithoutSupport = workspaceCommandItems({
        canCreate: false,
        permissions: viewerPerms,
        subpage: "help",
        tr,
        workspaceId: "ws-studio",
        workspaces: [],
      });
      expect(helpWithoutSupport.some((i) => i.id === "action:support")).toBe(false);

      expect(postFilters).toHaveLength(6);
      expect(postFilters.every((i) => i.id.startsWith("nav:/ws-studio/posts?"))).toBe(true);
    }
  });

  it("builds fully localized shortcut groups in EN and FR", () => {
    const fr = createTranslator("fr");
    const groups = workspaceShortcutGroups({
      canAskAgent: true,
      canCreate: true,
      permissions: ownerPerms,
      tr: fr,
      workspaceId: "ws-studio",
    });

    expect(groups.length).toBeGreaterThanOrEqual(4);

    for (const group of groups) {
      expect(group.title).not.toContain("Shortcuts.");

      for (const row of group.rows) {
        expect(row.label).not.toContain("Shortcuts.");
        expect(row.keys.length).toBeGreaterThan(0);
      }
    }
  });
});
