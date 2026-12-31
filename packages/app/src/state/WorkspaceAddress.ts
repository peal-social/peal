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

/** Whether the first part of an app address names a page of its own, and not a workspace. */
export const isReservedAddress = (address: string): boolean => RESERVED_ADDRESSES.has(address);

const DEMO_WORKSPACE_ID = "ws_demo";

/**
 * The workspace an address (`/:workspace/...`) names, by its ID or by its slug. Slugs aren't
 * unique, so one that several workspaces share names the one the person joined first.
 */
export const findWorkspaceByAddress = (
  workspaces: readonly SampleWorkspace[],
  address: string,
): SampleWorkspace | undefined =>
  workspaces.find((workspace) => workspace.id === address) ??
  workspaces.find((workspace) => workspace.slug === address);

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
      workspaces.findIndex((workspace) => workspace.id === id),
    ),
  );
  const isTaken =
    (RESERVED_ADDRESSES.has(slug) && id !== DEMO_WORKSPACE_ID) ||
    older.some((workspace) => workspace.slug === slug || workspace.slug === workspace.id) ||
    workspaces.some((workspace) => workspace.id === slug);

  return isTaken ? id : slug;
};

/** The name to show. A workspace that isn't loaded has its ID as its name. */
export const workspaceLabelOf = ({ id, name }: Pick<SampleWorkspace, "id" | "name">): string =>
  name === id ? "Workspace" : name;
