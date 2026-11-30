"use client";

import type { ReactElement } from "react";

import { WorkspacePicker } from "#components/oauth/workspace-picker.tsx";
import { useKnownWorkspaces } from "#components/shell/known-workspaces.tsx";
import { useMounted } from "#posts/use-mounted.ts";

/**
 * The OAuth workspace picker over the workspaces this browser knows the
 * person in (`useKnownWorkspaces`), the session's active one first, each
 * with their role: `empty` where it knows none.
 */
export const KnownWorkspacePicker = ({
  activeWorkspaceId,
  empty,
  userId,
}: {
  readonly activeWorkspaceId: string | null;
  readonly empty: ReactElement;
  readonly userId: string;
}) => {
  const known = useKnownWorkspaces(
    userId,
    activeWorkspaceId === null ? [] : [activeWorkspaceId]
  );

  const mounted = useMounted();

  const workspaces = known.flatMap(({ id, members, name }) => {
    const role = members[userId];

    return role === undefined ? [] : [{ id, name, role }];
  });

  if (!mounted) {
    return null;
  }

  return workspaces.length === 0 ? (
    empty
  ) : (
    <WorkspacePicker workspaces={workspaces} />
  );
};
