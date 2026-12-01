"use client";

import type { ReactNode } from "react";

import { useKnownWorkspaces } from "#components/shell/known-workspaces.tsx";
import { WorkspaceShell } from "#components/shell/workspace-shell.tsx";
import type { WorkspaceCard } from "#workspaces/atoms.ts";

/**
 * A workspace's frame, its switcher offering the workspaces this browser
 * knows the person in (`useKnownWorkspaces`), the open one first. A
 * workspace's addresses name its id.
 */
export const KnownWorkspaceShell = ({
  actions,
  children,
  current,
  docsUrl,
  permissions,
  supportChat,
  supportUrl,
  userId,
}: {
  readonly actions: ReactNode;
  readonly children: ReactNode;
  readonly current: WorkspaceCard;
  readonly docsUrl: string | null;
  readonly permissions: readonly string[];
  readonly supportChat: ReactNode;
  readonly supportUrl: string | null;
  readonly userId: string;
}) => {
  const known = useKnownWorkspaces(userId, [current.id], [current]);

  return (
    <WorkspaceShell
      actions={actions}
      docsUrl={docsUrl}
      permissions={permissions}
      supportChat={supportChat}
      supportUrl={supportUrl}
      userId={userId}
      workspaceId={current.id}
      workspaceSlug={current.id}
      workspaces={known.map(({ id, name }) => ({ id, name, slug: id }))}
    >
      {children}
    </WorkspaceShell>
  );
};
