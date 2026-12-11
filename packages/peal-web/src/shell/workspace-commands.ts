import {
  Activity,
  ArrowRightLeft,
  BarChart3,
  Bell,
  BookOpen,
  Bot,
  Calendar,
  FileText,
  Film,
  Filter,
  FolderOpen,
  HelpCircle,
  Home,
  Inbox,
  Keyboard,
  KeyRound,
  LifeBuoy,
  Megaphone,
  Palette,
  PenSquare,
  Plus,
  Radio,
  Settings,
  Sparkles,
  Users,
  Webhook,
} from "lucide";
import type { IconNode } from "lucide";
import type { KeyBindingSpec } from "peal-ui/effect/keyboard/keymap-provider";
import type { ShortcutGroupItem } from "peal-ui/effect/keyboard/shortcut-sheet";
import type { CommandItem } from "peal-ui/effect/overlays/command";
import type { Translator } from "#i18n/translator.ts";
import {
  agentPanelKey,
  commandMenuKey,
  goKeys,
  goViewKeys,
  newPostKey,
  helpPageKey,
  shortcutSheetKey,
  shortcutSheetShiftedKey,
} from "#shell/keys.ts";
import { pageLinksOf } from "#shell/navigation.ts";
import type { Page } from "#shell/navigation.ts";
import { postFilterCommands, postFilterHref, postFilterKey } from "#shell/post-filter-commands.ts";
import { shortcutGroupsOf } from "#shell/shortcut-sheet.ts";
import type { ShortcutRow } from "#shell/shortcut-sheet.ts";

export type WorkspaceCommandSubpageId = "help" | "post-filters" | "theme" | "workspaces";

export interface WorkspaceSummary {
  readonly workspaceId: string;
  readonly name: string;
}

const pageIconMap: Partial<Record<Page, IconNode>> = {
  ads: Megaphone,
  agent: Bot,
  analytics: BarChart3,
  apiKeys: KeyRound,
  blogs: BookOpen,
  calendar: Calendar,
  channels: Radio,
  editor: Film,
  general: Settings,
  home: Home,
  inbox: Inbox,
  media: FolderOpen,
  notifications: Bell,
  partner: Users,
  platforms: Sparkles,
  posts: FileText,
  webhooks: Webhook,
};

export const pageLabelOf = (tr: Translator, page: string): string =>
  tr.has(`WorkspaceShell.pages.${page}`)
    ? tr.t(`WorkspaceShell.pages.${page}`)
    : tr.t(`WorkspaceShell.sections.${page}`);

const formatKeyToken = (token: string): string => {
  const lower = token.toLowerCase();

  if (lower === "mod") {
    return "⌘";
  }

  if (lower === "shift") {
    return "⇧";
  }

  if (lower === "escape") {
    return "Esc";
  }

  if (lower === "enter") {
    return "↵";
  }

  if (lower === "backspace") {
    return "⌫";
  }

  if (lower === "arrowdown") {
    return "↓";
  }

  if (lower === "arrowup") {
    return "↑";
  }

  return token.length === 1 ? token.toUpperCase() : token;
};

/**
 * The keycaps of one key or chord of `#shell/keys.ts`, such as `["⌘", "K"]`
 * for `mod+k`: what a tooltip or a menu shows for it.
 */
export const shortcutKeysOf = (combo: string): readonly string[] =>
  combo.split("+").map((part) => formatKeyToken(part));

const formatShortcutRowKeys = (row: ShortcutRow): readonly string[] => {
  if (row.keys.length === 2) {
    return [formatKeyToken(row.keys[0]), formatKeyToken(row.keys[1])];
  }

  return shortcutKeysOf(row.keys[0]);
};

const parseCombo = (
  combo: string,
): {
  readonly keys: readonly [string, ...string[]];
  readonly mod?: boolean;
  readonly shift?: boolean;
  readonly alt?: boolean;
  readonly ctrl?: boolean;
  readonly meta?: boolean;
} => {
  const parts = combo.split("+");
  const rawKey = parts[parts.length - 1] ?? combo;
  const mods = new Set(parts.slice(0, -1).map((m) => m.toLowerCase()));
  const key =
    mods.has("shift") && rawKey.length === 1 && rawKey >= "a" && rawKey <= "z"
      ? rawKey.toUpperCase()
      : rawKey;

  return {
    ...(mods.has("alt") ? { alt: true } : {}),
    ...(mods.has("ctrl") ? { ctrl: true } : {}),
    keys: [key],
    ...(mods.has("meta") ? { meta: true } : {}),
    ...(mods.has("mod") ? { mod: true } : {}),
    ...(mods.has("shift") ? { shift: true } : {}),
  };
};

/**
 * Where the command menu's Help page and the account menu send a member
 * outside the app: the docs, the changelog in their language, and the
 * status page.
 */
export const helpLinkOf = (link: "changelog" | "docs" | "status", locale: "en" | "fr"): string => {
  if (link === "docs") {
    return "https://peal.social/docs";
  }

  if (link === "status") {
    return "https://status.peal.social";
  }

  return locale === "fr" ? "https://peal.social/fr/changelog" : "https://peal.social/changelog";
};

/**
 * Builds the canonical `KeymapProvider` bindings for a workspace directly from
 * `#shell/keys.ts` and permission-filtered `#shell/navigation.ts`. While the
 * shortcut sheet is open, ⌘/ also runs from inside it, its search field
 * included, so the keys that opened it close it.
 */
export const workspaceKeymapBindings = ({
  canAskAgent,
  canCreate,
  permissions,
  shortcutsOpen = false,
  workspaceId,
}: {
  readonly workspaceId: string;
  readonly permissions: readonly string[];
  readonly canCreate: boolean;
  readonly canAskAgent: boolean;
  readonly shortcutsOpen?: boolean;
}): readonly KeyBindingSpec[] => {
  const allowedPages = pageLinksOf({ permissions, workspace: workspaceId });
  const insideSheet = shortcutsOpen ? { whileModal: true, whileTyping: true } : {};
  const bindings: KeyBindingSpec[] = [
    {
      ...parseCombo(commandMenuKey),
      id: "palette",
      scope: "global",
      whileModal: true,
      whileTyping: true,
    },
    {
      ...parseCombo(shortcutSheetShiftedKey),
      ...insideSheet,
      id: "shortcuts",
      scope: "global",
    },
    {
      ...parseCombo(shortcutSheetKey),
      ...insideSheet,
      id: "shortcuts",
      scope: "global",
    },
    {
      id: "help",
      keys: [helpPageKey],
      scope: "global",
    },
    {
      ...parseCombo("mod+\\"),
      id: "sidebar",
      scope: "global",
    },
  ];

  if (canCreate) {
    bindings.push({
      id: "new-post",
      keys: [newPostKey],
      scope: "global",
    });
  }

  if (canAskAgent) {
    bindings.push({
      ...parseCombo(agentPanelKey),
      id: "agent",
      scope: "global",
      whileTyping: true,
    });
  }

  for (const link of allowedPages) {
    const secondKey = goKeys[link.page];

    if (secondKey !== undefined) {
      bindings.push({
        id: `nav:${link.href}`,
        keys: ["g", secondKey],
        scope: "global",
      });
    }

    if (link.page === "posts") {
      if (goViewKeys.draft !== undefined) {
        bindings.push({
          id: `nav:/${workspaceId}/drafts`,
          keys: ["g", goViewKeys.draft],
          scope: "global",
        });
      }

      if (goViewKeys.awaitingApproval !== undefined) {
        bindings.push({
          id: `nav:/${workspaceId}/approvals`,
          keys: ["g", goViewKeys.awaitingApproval],
          scope: "global",
        });
      }
    }
  }

  return bindings;
};

/**
 * Builds localized `uiCommand` items for either the root palette or a nested
 * sub-page (`help`, `workspaces`, `post-filters`, `theme`).
 */
export const workspaceCommandItems = ({
  canContactSupport = false,
  canCreate,
  permissions,
  subpage,
  tr,
  workspaceId,
  workspaces,
}: {
  readonly workspaceId: string;
  readonly permissions: readonly string[];
  readonly workspaces: readonly WorkspaceSummary[];
  readonly subpage: WorkspaceCommandSubpageId | null;
  readonly canCreate: boolean;
  /** Support chat is offered (a chat is set up, and no one is impersonating). */
  readonly canContactSupport?: boolean;
  readonly tr: Translator;
}): readonly CommandItem[] => {
  if (subpage === "help") {
    const group = tr.t("CommandMenu.groups.help");

    return [
      {
        group,
        icon: Keyboard,
        id: "action:shortcuts",
        keywords: "keys hotkeys keyboard shortcuts",
        label: tr.t("CommandMenu.shortcuts"),
        shortcut: shortcutKeysOf(shortcutSheetKey),
      },
      {
        group,
        icon: BookOpen,
        id: "external:docs",
        keywords: "documentation guide api",
        label: tr.t("CommandMenu.help.docs"),
      },
      ...(canContactSupport
        ? [
            {
              group,
              icon: LifeBuoy,
              id: "action:support",
              keywords: "support chat contact help",
              label: tr.t("CommandMenu.help.support"),
            },
          ]
        : []),
      {
        group,
        icon: Sparkles,
        id: "external:changelog",
        keywords: "changelog release new updates",
        label: tr.t("CommandMenu.help.changelog"),
      },
      {
        group,
        icon: Activity,
        id: "external:status",
        keywords: "status uptime incident outage",
        label: tr.t("CommandMenu.help.status"),
      },
    ];
  }

  if (subpage === "theme") {
    const group = tr.t("CommandMenu.groups.appearance");

    return [
      {
        group,
        icon: Palette,
        id: "theme:system",
        keywords: "theme auto os system",
        label: tr.t("CommandMenu.theme.system"),
      },
      {
        group,
        icon: Palette,
        id: "theme:light",
        keywords: "theme day light",
        label: tr.t("CommandMenu.theme.light"),
      },
      {
        group,
        icon: Palette,
        id: "theme:dark",
        keywords: "theme night dark",
        label: tr.t("CommandMenu.theme.dark"),
      },
    ];
  }

  if (subpage === "workspaces") {
    const group = tr.t("CommandMenu.groups.workspaces");

    return [
      ...workspaces.map((ws) => ({
        group,
        icon: ArrowRightLeft,
        id: `nav:/${ws.workspaceId}`,
        keywords: ws.workspaceId,
        label: tr.t("CommandMenu.switchTo", { workspace: ws.name }),
      })),
      {
        group: tr.t("CommandMenu.groups.create"),
        icon: Plus,
        id: "nav:/create",
        label: tr.t("WorkspaceShell.workspaces.create"),
      },
    ];
  }

  if (subpage === "post-filters") {
    const group = tr.t("WorkspaceShell.pages.posts");

    return postFilterCommands.map((cmd) => {
      const stateKey = cmd.kind === "status" ? cmd.status : cmd.outcome;
      const chordKey = postFilterKey(cmd);

      return {
        group,
        icon: Filter,
        id: `nav:${postFilterHref(workspaceId, cmd)}`,
        keywords: `${stateKey} posts filter`,
        label: tr.t("CommandMenu.postsWith", {
          state: tr.t(`CommandMenu.postStates.${stateKey}`),
        }),
        ...(chordKey !== null ? { shortcut: ["G", chordKey.toUpperCase()] } : {}),
      };
    });
  }

  const allowedPages = pageLinksOf({ permissions, workspace: workspaceId });
  const canReadPosts = allowedPages.some((link) => link.page === "posts");
  const createGroup = tr.t("CommandMenu.groups.create");
  const goToGroup = tr.t("CommandMenu.groups.goTo");
  const workspacesGroup = tr.t("CommandMenu.groups.workspaces");
  const appearanceGroup = tr.t("CommandMenu.groups.appearance");
  const helpGroup = tr.t("CommandMenu.groups.help");

  const items: CommandItem[] = [];

  if (canCreate) {
    items.push({
      group: createGroup,
      icon: PenSquare,
      id: `nav:/${workspaceId}/posts/new`,
      keywords: "compose write create post",
      label: tr.t("CommandMenu.newPost"),
      shortcut: [newPostKey.toUpperCase()],
    });
  }

  for (const link of allowedPages) {
    const secondKey = goKeys[link.page];
    const pageIcon = pageIconMap[link.page];
    const label = pageLabelOf(tr, link.page);

    items.push({
      group: goToGroup,
      ...(pageIcon !== undefined ? { icon: pageIcon } : {}),
      id: `nav:${link.href}`,
      keywords: `${link.page} ${link.mode}`,
      label: tr.t("CommandMenu.goTo", { page: label }),
      ...(secondKey !== undefined ? { shortcut: ["G", secondKey.toUpperCase()] } : {}),
    });
  }

  if (canReadPosts) {
    items.push({
      group: goToGroup,
      hasSubpage: true,
      icon: Filter,
      id: "sub:post-filters",
      keywords: "drafts scheduled approval failed filter posts",
      label: tr.t("CommandMenu.filterPosts"),
    });
  }

  items.push({
    group: workspacesGroup,
    hasSubpage: true,
    icon: ArrowRightLeft,
    id: "sub:workspaces",
    keywords: "switch workspace organization",
    label: tr.t("CommandMenu.switchWorkspace"),
  });

  items.push({
    group: appearanceGroup,
    hasSubpage: true,
    icon: Palette,
    id: "sub:theme",
    keywords: "theme dark light system appearance",
    label: tr.t("CommandMenu.switchTheme"),
  });

  items.push({
    group: helpGroup,
    hasSubpage: true,
    icon: HelpCircle,
    id: "sub:help",
    keywords: "help docs support changelog status",
    label: tr.t("CommandMenu.help.open"),
    shortcut: [helpPageKey],
  });

  items.push({
    group: helpGroup,
    icon: Keyboard,
    id: "action:shortcuts",
    keywords: "keys hotkeys keyboard shortcuts",
    label: tr.t("CommandMenu.shortcuts"),
    shortcut: shortcutKeysOf(shortcutSheetKey),
  });

  return items;
};

/**
 * Builds localized `uiShortcutSheet` groups directly from `#shell/shortcut-sheet.ts`
 * so the cheatsheet stays 100% synchronized with `KeymapProvider`.
 */
export const workspaceShortcutGroups = ({
  canAskAgent,
  canCreate,
  permissions,
  tr,
  workspaceId,
}: {
  readonly workspaceId: string;
  readonly permissions: readonly string[];
  readonly canCreate: boolean;
  readonly canAskAgent: boolean;
  readonly tr: Translator;
}): readonly ShortcutGroupItem[] => {
  const pages = pageLinksOf({ permissions, workspace: workspaceId }).map((link) => link.page);
  const rawGroups = shortcutGroupsOf({ canAskAgent, canCreate, pages });

  return rawGroups.map((group) => ({
    id: group.name,
    rows: group.rows.map((row) => {
      const label =
        row.action === "goTo"
          ? row.page !== undefined
            ? tr.t("Shortcuts.rows.goTo", { page: pageLabelOf(tr, row.page) })
            : row.status !== undefined
              ? tr.t("Shortcuts.rows.goTo", {
                  page: tr.t(`CommandMenu.postStates.${row.status}`),
                })
              : tr.t("Shortcuts.rows.goTo", { page: "" })
          : tr.t(`Shortcuts.rows.${row.action}`);

      return {
        keys: formatShortcutRowKeys(row),
        label,
      };
    }),
    title: tr.t(`Shortcuts.groups.${group.name}`),
  }));
};
