import type { SampleWorkspace } from "./WorkspaceData.ts";

/** First path segments that belong to another page, so no workspace can have them as its address. */
const RESERVED_ADDRESSES: ReadonlySet<string> = new Set([
  "account",
  "connect",
  "demo",
  "invite",
  "login",
  "oauth",
  "onboarding",
  "review",
  "signup",
]);

const DEMO_WORKSPACE_ID = "ws_demo";

/**
 * The workspace an address (`/:workspace/...`) names, by its ID or by its slug. Slugs aren't
 * unique, so one that several workspaces share names the one the person joined first.
 */
export const findWorkspaceByAddress = (
  workspaces: readonly SampleWorkspace[],
  address: string,
): SampleWorkspace | undefined =>
  workspaces.find((ws) => ws.id === address) ?? workspaces.find((ws) => ws.slug === address);

/**
 * The address of a workspace in links: its slug, or its ID when the slug names another workspace or
 * page. Joining a workspace later never changes it. `workspaces` are in the order the person joined
 * them, and one that isn't loaded yet has its ID as its slug.
 */
export const workspaceAddressOf = (
  { workspaces }: { readonly workspaces: readonly SampleWorkspace[] },
  { id, slug }: Pick<SampleWorkspace, "id" | "slug">,
): string => {
  const older = workspaces.slice(
    0,
    Math.max(
      0,
      workspaces.findIndex((ws) => ws.id === id),
    ),
  );
  const isTaken =
    (RESERVED_ADDRESSES.has(slug) && id !== DEMO_WORKSPACE_ID) ||
    older.some((ws) => ws.slug === slug || ws.slug === ws.id) ||
    workspaces.some((ws) => ws.id === slug);

  return isTaken ? id : slug;
};
