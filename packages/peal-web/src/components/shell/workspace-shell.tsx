"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { chooseWorkspace } from "#auth/choose-workspace.ts";
import { AgentDock } from "#components/agent/agent-dock.tsx";
import { AgentPanelProvider } from "#components/agent/agent-panel-context.tsx";
import { AppLink } from "#components/shell/app-link.tsx";
import { CommandMenu } from "#components/shell/command-menu.tsx";
import { CommandScopeProvider } from "#components/shell/command-scope.tsx";
import { crumbLinkClass, FrameView } from "#components/shell/frame-view.tsx";
import { ModeSwitch, SidebarView } from "#components/shell/sidebar-view.tsx";
import { usePathname } from "#i18n/navigation.ts";
import { crumbHrefOf, navigationOf } from "#shell/navigation.ts";
import type { Crumb } from "#shell/navigation.ts";

/**
 * The frame of a workspace's pages: its sidebar (PealCreative and PealAPI),
 * the panel's header naming the open page, the bottom bar, and the page's
 * foot. The sidebar's tools are the command menu (Search) and New post.
 * The bottom bar holds the agent's place (`AgentDock`) and its panel.
 */
export const WorkspaceShell = ({
  actions,
  children,
  docsUrl,
  permissions,
  supportChat = null,
  supportUrl,
  userId,
  workspaceId,
  workspaceSlug,
  workspaces,
}: {
  readonly actions: ReactNode;
  readonly children: ReactNode;
  readonly docsUrl: string | null;
  readonly permissions: readonly string[];
  /** The support chat's launcher, where the server names a Crisp website. */
  readonly supportChat?: ReactNode;
  readonly supportUrl: string | null;
  /** The signed-in person, whose agent panel the bottom bar holds. */
  readonly userId: string;
  readonly workspaceId: string;
  /** The first segment of the workspace's addresses. */
  readonly workspaceSlug: string;
  readonly workspaces: readonly {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
  }[];
}) => {
  const t = useTranslations("WorkspaceShell");
  const pathname = usePathname();

  const navigation = navigationOf({
    pathname,
    permissions,
    workspace: workspaceSlug,
  });

  const { page, trail } = navigation.breadcrumb;

  // A section is named as the sidebar's foot and its back link name it;
  // any other step by its page's name. A blog's step names its page, as
  // the blogs' screens are not ported.
  const crumbName = (crumb: Crumb) =>
    crumb === "posts" || crumb === "settings"
      ? t(`sections.${crumb}`)
      : t(`pages.${crumb}`);

  return (
    <CommandScopeProvider>
      <AgentPanelProvider
        allowed={permissions.includes("assistant:use")}
        userId={userId}
        workspaceId={workspaceId}
      >
        <FrameView
          actions={
            <>
              {actions}
              <ModeSwitch
                link={AppLink}
                mode={navigation.mode}
                modes={navigation.modes}
              />
            </>
          }
          breadcrumb={{
            page: page === null ? null : t(`pages.${page}`),
            trail: trail.map((crumb) => ({
              key: crumb,
              link: (
                <AppLink
                  href={crumbHrefOf(workspaceSlug, crumb, navigation.site)}
                  className={crumbLinkClass}
                >
                  {crumbName(crumb)}
                </AppLink>
              ),
            })),
          }}
          agent={<AgentDock />}
          docsUrl={docsUrl}
          label={t("label")}
          split={navigation.split}
          supportChat={supportChat}
          supportUrl={supportUrl}
          sidebar={
            <SidebarView
              link={AppLink}
              navigation={navigation}
              onChooseWorkspace={chooseWorkspace}
              tools={
                <CommandMenu
                  docsUrl={docsUrl}
                  permissions={permissions}
                  supportUrl={supportUrl}
                  workspaceId={workspaceId}
                  workspaceSlug={workspaceSlug}
                  workspaces={workspaces}
                />
              }
              workspaceId={workspaceId}
              workspaces={workspaces}
            />
          }
        >
          {children}
        </FrameView>
      </AgentPanelProvider>
    </CommandScopeProvider>
  );
};
