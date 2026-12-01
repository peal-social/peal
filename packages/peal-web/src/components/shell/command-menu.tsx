"use client";

import { useShortcut, useShortcutHint } from "@ui-sdk/react/shortcuts";
import { SquarePenIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "peal-ui/components/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "peal-ui/components/tooltip";
import { useKeyMap } from "peal-ui/hooks/use-key-map";
import type { KeyBinding } from "peal-ui/hooks/use-key-map";
import { useState } from "react";

import { chooseWorkspace } from "#auth/choose-workspace.ts";
import { CommandMenuView } from "#components/shell/command-menu-view.tsx";
import type { MenuLink } from "#components/shell/command-menu-view.tsx";
import {
  useCommandScope,
  useMenuRequest,
  useShortcutSheet,
} from "#components/shell/command-scope.tsx";
import { ShortcutSheet } from "#components/shell/shortcut-sheet.tsx";
import { Link, useRouter } from "#i18n/navigation.ts";
import {
  goKeys,
  goViewKeys,
  newPostKey,
  shortcutSheetKey,
  shortcutSheetShiftedKey,
} from "#shell/keys.ts";
import type { PostStatus } from "#shell/keys.ts";
import { pageLinksOf } from "#shell/navigation.ts";
import {
  postFilterCommands,
  postFilterHref,
  postFilterKey,
  postFilterView,
} from "#shell/post-filter-commands.ts";
import type { PostFilterCommand } from "#shell/post-filter-commands.ts";
import { shortcutGroupsOf } from "#shell/shortcut-sheet.ts";
import { workspacePath } from "#shell/workspace-path.ts";

// The posts list's tabs a status opens, by the list's own names.
const viewNames: Readonly<Partial<Record<PostStatus, string>>> = {
  awaitingApproval: "approval",
  draft: "drafts",
};

const tabStatuses: readonly PostStatus[] = ["draft", "awaitingApproval"];

const AppLink: MenuLink = ({ children, href, ...props }) => (
  <Link href={href} {...props}>
    {children}
  </Link>
);

/**
 * The workspace's command menu, and the keys that work on every one of its
 * pages: C for a new post, G then a letter for the pages people open most.
 * The posts list's states (its Drafts and Needs approval tabs, a status,
 * an outcome) open the list filtered (`postFilterCommands`).
 */
export const CommandMenu = ({
  docsUrl,
  permissions,
  supportUrl,
  workspaceId,
  workspaceSlug,
  workspaces,
}: {
  readonly docsUrl: string | null;
  readonly permissions: readonly string[];
  readonly supportUrl: string | null;
  readonly workspaceId: string;
  /** The workspace's slug, which its addresses hold. */
  readonly workspaceSlug: string;
  readonly workspaces: readonly {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
  }[];
}) => {
  const t = useTranslations("CommandMenu");
  const shell = useTranslations("WorkspaceShell");
  const posts = useTranslations("Posts");
  const router = useRouter();
  const scope = useCommandScope();
  const newPostHint = useShortcutHint(newPostKey);
  const [open, setOpen] = useState(false);
  const request = useMenuRequest();
  // The request already answered: a new one opens the menu.
  const [answered, setAnswered] = useState(request.count);

  if (request.count !== answered) {
    setAnswered(request.count);
    setOpen(true);
  }

  // The sheet of every shortcut, which ⌘/ and Help open.
  const { open: sheetOpen, setOpen: setSheetOpen } = useShortcutSheet();

  const toggleSheet = () => {
    setSheetOpen((shown) => !shown);
  };

  useShortcut(shortcutSheetKey, toggleSheet, { description: t("shortcuts") });

  // Where / is typed with Shift, as on a French keyboard, ⌘/ is ⌘⇧/.
  useShortcut(shortcutSheetShiftedKey, toggleSheet, {
    description: t("shortcuts"),
  });

  const pages = pageLinksOf({
    permissions,
    workspace: workspaceSlug,
  });

  const newPostHref = permissions.includes("post:create")
    ? workspacePath(workspaceSlug, "/posts/new")
    : null;

  // The posts list's tabs G then a letter opens, where the member may open
  // the list: its status in the query, as the list's own tabs write it.
  const tabs = pages.some(({ page }) => page === "posts")
    ? tabStatuses.flatMap((status) => {
        const key = goViewKeys[status];
        const view = viewNames[status];

        return key === undefined || view === undefined
          ? []
          : [
              {
                href: workspacePath(workspaceSlug, `/posts?status=${status}`),
                key,
                label: t("postsWith", {
                  state: posts("List.view", { view }),
                }),
              },
            ];
      })
    : [];

  // What a state of the posts list is called: a tab by its own name
  // ("Drafts"), any other state as the list's filter names it.
  const stateOf = (command: PostFilterCommand): string => {
    const view = postFilterView(command);

    if (view !== null) {
      return posts("List.view", { view });
    }

    return command.kind === "status"
      ? posts("status", { status: command.status })
      : posts("outcome", { outcome: command.outcome });
  };

  // The posts list's states, where the member may open the list, with the
  // keys of a tab that has some.
  const postFilters = pages.some(({ page }) => page === "posts")
    ? postFilterCommands.map((command) => ({
        href: postFilterHref(workspaceSlug, command),
        key: postFilterKey(command),
        label: t("postsWith", { state: stateOf(command) }),
      }))
    : [];

  const bindings: KeyBinding[] = [
    ...(newPostHref === null
      ? []
      : [
          {
            description: t("newPost"),
            keys: [newPostKey] as const,
            run: () => {
              router.push(newPostHref);
            },
          },
        ]),
    ...pages.flatMap(({ href, page }) => {
      const key = goKeys[page];

      return key === undefined
        ? []
        : [
            {
              description: t("goTo", { page: shell(`pages.${page}`) }),
              keys: ["g", key] as const,
              run: () => {
                router.push(href);
              },
            },
          ];
    }),
    ...tabs.map(({ href, key, label }) => ({
      description: t("goTo", { page: label }),
      keys: ["g", key] as const,
      run: () => {
        router.push(href);
      },
    })),
  ];

  useKeyMap(bindings);

  return (
    <>
      <CommandMenuView
        docsUrl={docsUrl}
        link={AppLink}
        newPostHref={newPostHref}
        onChooseWorkspace={chooseWorkspace}
        onOpenChange={setOpen}
        onShortcuts={() => {
          setSheetOpen(true);
        }}
        open={open}
        pages={pages}
        postFilters={postFilters}
        request={request}
        scope={scope}
        supportUrl={supportUrl}
        workspaces={workspaces
          .filter(({ id }) => id !== workspaceId)
          .map(({ id, name, slug }) => ({
            href: workspacePath(slug),
            id,
            name,
          }))}
      />
      {newPostHref === null ? null : (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("newPost")}
                aria-keyshortcuts={newPostHint.ariaKeyshortcuts}
                render={<Link href={newPostHref} />}
              />
            }
          >
            <SquarePenIcon aria-hidden />
          </TooltipTrigger>
          <TooltipContent>
            {t("newPost")} {newPostHint.text}
          </TooltipContent>
        </Tooltip>
      )}
      <ShortcutSheet
        groups={shortcutGroupsOf({
          canAskAgent: permissions.includes("assistant:use"),
          canCreate: newPostHref !== null,
          pages: pages.map(({ page }) => page),
        })}
        open={sheetOpen}
        pageName={(page) => shell(`pages.${page}`)}
        viewName={(status) =>
          t("postsWith", {
            state: posts("List.view", { view: viewNames[status] ?? "all" }),
          })
        }
        onOpenChange={setSheetOpen}
      />
    </>
  );
};
