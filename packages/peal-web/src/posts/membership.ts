import type { Locale } from "next-intl";

import { viewerOf as workspaceViewerOf } from "#workspaces/membership.ts";
import type { Membership } from "#workspaces/membership.ts";

// The former helpers of the workspace's pages, kept under their names for
// the pages that still call them: each reads the access model's roster
// through `#workspaces/membership.ts`, which new pages call directly.

/** A signed-in user in one of their workspaces. */
export interface Viewer {
  readonly membership: Membership;
  readonly userId: string;
}

/**
 * For the workspace's pages: the signed-in user, and their membership of
 * the workspace the address names. Anyone signed out is sent to sign in,
 * and a workspace they do not belong to is not found. Pages call the
 * models with the membership's `id`, never the address's segment.
 */
export const viewerOf = async (
  locale: Locale,
  workspace: string
): Promise<Viewer> => {
  const { me, membership } = await workspaceViewerOf(locale, workspace);

  return { membership, userId: me.user.id };
};

/** The signed-in user's membership of the workspace (see `viewerOf`). */
export const membershipOf = async (
  locale: Locale,
  workspace: string
): Promise<Membership> => {
  const { membership } = await viewerOf(locale, workspace);

  return membership;
};
