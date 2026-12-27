import type { PealToastItem } from "@peal/ui/app";
import type { SampleWorkspace, WorkspaceHydrationSection } from "../state/WorkspaceData.ts";
import { failedSectionsOf } from "../state/WorkspaceSections.ts";
import type { AppModel } from "./handlers/shared.ts";
import { AppMessage } from "./handlers/shared.ts";

/** What each part of a workspace is called after "Couldn't load". */
const SECTION_SUBJECTS: Readonly<Record<WorkspaceHydrationSection, string>> = {
  ads: "ads",
  analytics: "analytics",
  byoXApp: "your X app",
  connections: "your accounts",
  enterprise: "logs and security settings",
  entitlements: "your plan",
  keys: "API keys",
  media: "media",
  members: "members",
  posts: "posts",
  queueSlots: "your queue",
  reviews: "review links",
  webhooks: "webhooks",
};

const OLD_ENDPOINT_PREFIX = "old-endpoint-";

/** Hidden while its endpoint is being deleted, and back if that fails. */
export const oldEndpointToastId = (webhookId: string): string =>
  `${OLD_ENDPOINT_PREFIX}${webhookId}`;

/** One ID per workspace, so a load that fails again replaces the toast instead of adding one. */
export const loadFailureToastId = (workspaceId: string): string => `load-failure-${workspaceId}`;

const loadFailureCopy = (
  { sections }: Pick<SampleWorkspace, "sections">,
  failed: readonly WorkspaceHydrationSection[],
  isStale: boolean,
): Pick<PealToastItem, "description" | "title"> => {
  if (isStale) {
    return {
      description: "Peal couldn't check your last change. Try again to see what was saved.",
      title: "Changes may not be saved",
    };
  }

  const loaded = sections?.loaded ?? [];
  const missing = failed.filter((section) => !loaded.includes(section));
  const [onlyMissing] = missing;
  if (onlyMissing === undefined) {
    return {
      description: "You're seeing the last version Peal loaded.",
      title: "Couldn't refresh this workspace",
    };
  }

  if (missing.length === 1) {
    return { title: `Couldn't load ${SECTION_SUBJECTS[onlyMissing]}` };
  }

  return {
    title:
      loaded.length === 0 ? "Couldn't load this workspace" : "Couldn't load part of this workspace",
  };
};

/**
 * What the open workspace has to say until it's dealt with or dismissed. These come from the
 * workspace itself, so they go once it has loaded, and no other toast can push them out.
 */
export const workspaceToastsOf = (
  model: Pick<AppModel, "dismissedToastIds" | "isDemoMode" | "snapshot" | "staleWorkspaceIds">,
  workspace: SampleWorkspace,
): readonly PealToastItem[] => {
  const failed = model.isDemoMode ? [] : failedSectionsOf(workspace, model.snapshot.account.id);
  const loadFailure: readonly PealToastItem[] =
    failed.length === 0
      ? []
      : [
          {
            actionLabel: "Try again",
            ...loadFailureCopy(workspace, failed, model.staleWorkspaceIds.includes(workspace.id)),
            id: loadFailureToastId(workspace.id),
            tone: "danger",
          },
        ];
  const oldEndpoints = workspace.webhooks
    .filter((hook) => hook.replaced === true)
    .map((hook): PealToastItem => ({
      actionLabel: "Delete old endpoint",
      description: `Peal couldn't remove it. ${hook.url} still gets events signed with the old secret.`,
      id: oldEndpointToastId(hook.id),
      title: "The old endpoint is still active",
      tone: "warning",
    }));

  return [...loadFailure, ...oldEndpoints].filter(
    ({ id }) => !model.dismissedToastIds.includes(id),
  );
};

/** Whether the toast is up, so the page doesn't say the same thing or offer the same button. */
export const isLoadFailureShown = (
  model: Parameters<typeof workspaceToastsOf>[0],
  workspace: SampleWorkspace,
): boolean =>
  workspaceToastsOf(model, workspace).some(({ id }) => id === loadFailureToastId(workspace.id));

/** What the button of a workspace toast does. */
export const workspaceToastAction = (toastId: string) =>
  toastId.startsWith(OLD_ENDPOINT_PREFIX)
    ? AppMessage.DeletedWebhook({ webhookId: toastId.slice(OLD_ENDPOINT_PREFIX.length) })
    : AppMessage.RetriedWorkspaceLoad();
