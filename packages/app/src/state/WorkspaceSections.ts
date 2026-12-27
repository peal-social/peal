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
  userId: string | undefined,
  capability: string,
  section: WorkspaceHydrationSection,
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

/** Records one load. What loaded before stays loaded, because the app still shows it. */
export const recordSections = (
  { sections }: WithSections,
  loaded: readonly WorkspaceHydrationSection[],
  failed: readonly WorkspaceHydrationSection[],
): WithSections => {
  if (sections === undefined) {
    return {};
  }

  const nextLoaded = [...new Set([...sections.loaded, ...loaded])];

  return {
    sections: {
      failed: failed.filter((section) => !nextLoaded.includes(section)),
      loaded: nextLoaded,
    },
  };
};

/** Puts what failed back to loading, for a workspace that is about to load again. */
export const awaitFailedSections = (workspace: SampleWorkspace): SampleWorkspace => ({
  ...workspace,
  ...recordSections(workspace, [], []),
});
