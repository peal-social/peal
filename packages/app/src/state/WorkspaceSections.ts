import type { WorkspaceRole } from "@peal/shared/Roles";
import { roleHasCapability } from "@peal/shared/Roles";
import type { SampleWorkspace, WorkspaceHydrationSection } from "./WorkspaceData.ts";

/** Whether what a page shows came from the server, and if not, why. */
export type SectionStatus = "failed" | "forbidden" | "loaded" | "loading";

type WithSections = Pick<SampleWorkspace, "sections">;

/** The status of data that needs every one of `needed`. Sample workspaces have nothing to load. */
export const sectionStatus = (
  { sections }: WithSections,
  ...needed: readonly WorkspaceHydrationSection[]
): SectionStatus => {
  if (sections === undefined || needed.every((section) => sections.loaded.includes(section))) {
    return "loaded";
  }

  return needed.some((section) => sections.failed.includes(section)) ? "failed" : "loading";
};

/** Whether `planTier` is the real plan. A self-hosted server has none to load. */
export const isPlanKnown = (workspace: Pick<SampleWorkspace, "planTier" | "sections">): boolean =>
  workspace.planTier === "selfHosted" || sectionStatus(workspace, "entitlements") === "loaded";

/** The person's role here, or `undefined` until the members have loaded. */
const roleInWorkspace = (
  { members }: Pick<SampleWorkspace, "members">,
  userId: string | undefined,
): WorkspaceRole | undefined => members.find((member) => member.id === userId)?.role;

/**
 * `sectionStatus` for data that only some roles may read. The server can answer the others with an
 * empty list, so their role decides before what came back does.
 */
export const restrictedSectionStatus = (
  workspace: Pick<SampleWorkspace, "members" | "sections">,
  {
    capability,
    section,
    userId,
  }: {
    readonly capability: string;
    readonly section: WorkspaceHydrationSection;
    readonly userId: string | undefined;
  },
): SectionStatus => {
  if (workspace.sections === undefined) {
    return "loaded";
  }

  const role = roleInWorkspace(workspace, userId);
  if (role === undefined) {
    return sectionStatus(workspace, "members", section);
  }

  return roleHasCapability(role, capability) ? sectionStatus(workspace, section) : "forbidden";
};

/** What the server keeps from some roles, and so refuses them on every load. */
const sectionCapability: Partial<Readonly<Record<WorkspaceHydrationSection, string>>> = {
  byoXApp: "billing:manage",
  enterprise: "workspace:write",
  webhooks: "webhooks:manage",
};

/** What didn't load the last time, without what this person's role can't see. */
export const failedSectionsOf = (
  workspace: Pick<SampleWorkspace, "members" | "sections">,
  userId: string | undefined,
): readonly WorkspaceHydrationSection[] => {
  const role = roleInWorkspace(workspace, userId);

  return (workspace.sections?.failed ?? []).filter((section) => {
    const capability = sectionCapability[section];

    return role === undefined || capability === undefined || roleHasCapability(role, capability);
  });
};

/** Records one load. What loaded before stays loaded, because the app still shows it. */
export const recordSections = (
  { sections }: WithSections,
  loaded: readonly WorkspaceHydrationSection[],
  failed: readonly WorkspaceHydrationSection[],
): WithSections => {
  if (sections === undefined) {
    return {};
  }

  return {
    sections: { failed, loaded: [...new Set([...sections.loaded, ...loaded])] },
  };
};

/** Puts what failed back to loading, for a workspace that is about to load again. */
export const awaitFailedSections = (workspace: SampleWorkspace): SampleWorkspace => ({
  ...workspace,
  ...recordSections(workspace, [], []),
});
