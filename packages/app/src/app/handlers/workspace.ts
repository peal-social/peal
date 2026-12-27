import { SingleEmailAddress } from "@peal/shared/EmailAddress";
import type { PlanTier } from "@peal/shared/Pricing";
import { initialsOf } from "@peal/ui/app";
import * as Array from "effect/Array";
import * as Schema from "effect/Schema";
import { Command } from "effect/ui";
import { appUrl, setActiveBackendWorkspaceId } from "../../api/PealBackendClient.ts";
import { makeDefaultComposerDraft } from "../../features/composer/ComposerView.ts";
import {
  clearWorkspacePersistence,
  readDefaultWorkspaceSlug,
  saveDefaultWorkspaceSlug,
  saveOnboardingRole,
  savePersistedSessionScope,
} from "../../persistence/AppPersistence.ts";
import { findWorkspaceByAddress, workspaceAddressOf } from "../../state/WorkspaceAddress.ts";
import type {
  SampleWorkspace,
  WorkspaceHydrationSection,
  WorkspaceSnapshot,
} from "../../state/WorkspaceData.ts";
import { accountLimitOnPlan } from "../../state/WorkspaceData.ts";
import {
  awaitFailedSections,
  failedSectionsOf,
  sectionStatus,
} from "../../state/WorkspaceSections.ts";
import { captureAppEvent, groupAppWorkspace } from "../../telemetry/PostHogClient.ts";
import {
  BootstrapWorkspaceCommand,
  CancelSubscriptionCommand,
  ChangeMemberRoleCommand,
  EraseWorkspaceCommand,
  InviteMemberCommand,
  OpenBillingPortalCommand,
  RemoveMemberCommand,
  RemovePaymentMethodCommand,
  RenameWorkspaceCommand,
  RevokeInvitationCommand,
  SaveKeptAccountsCommand,
  StartBillingCheckoutCommand,
  WithdrawBillingContractCommand,
} from "../AppCommands.ts";
import {
  activeWorkspaceOf,
  appendToast,
  AppNavigation,
  CURRENT_TERMS_VERSION,
  modalClosePatch,
  postToDraft,
  sanitizeSlug,
  updateActiveWorkspace,
  updateWorkspaceById,
} from "../AppHelpers.ts";
import {
  dayOfWeekInZone,
  formatDateTimeInZone,
  parseUtcDateTime,
  utcToLocalDateTimeInput,
} from "../ScheduleTime.ts";
import { loadFailureToastId } from "../WorkspaceToasts.ts";
import type { AppModel, AppMsg, AppUpdate } from "./shared.ts";
import {
  activateWorkspaceSideEffects,
  allocateWorkspaceHydration,
  AppMessage,
  clearModalSubmittingForWorkspace,
  hasWorkspaceId,
  isComposerDraftDirty,
  isLiveMutating,
  isTargetWorkspaceActive,
  makeHydrateWorkspaceCmd,
  maybePrepareTikTokCreatorInfoForDraft,
  mergeHydratedWorkspace,
  needsWorkspaceHydration,
  persistWorkspaceLocalMeta,
  resetListWindowsPatch,
  resetTikTokCreatorInfoPatch,
  samlDraftsOf,
  syncDraftsForWorkspace,
} from "./shared.ts";

const isSingleEmailAddress = Schema.is(SingleEmailAddress);

const CORE_HYDRATION_SECTIONS = new Set(["members", "posts", "connections", "entitlements"]);

const resolveSurvivingDefaultSlug = (
  remaining: readonly SampleWorkspace[],
  fallbackSlug: string,
) => {
  const savedDefaultSlug = readDefaultWorkspaceSlug(undefined, fallbackSlug);
  const surviving = findWorkspaceByAddress(remaining, savedDefaultSlug);
  const nextDefault = surviving ?? remaining[0];
  const resolvedDefaultSlug =
    nextDefault !== undefined ? workspaceAddressOf({ workspaces: remaining }, nextDefault) : "";
  if (surviving === undefined) {
    saveDefaultWorkspaceSlug(resolvedDefaultSlug);
  }

  return resolvedDefaultSlug;
};

const postErasureDraftsFor = (nextWs: SampleWorkspace | undefined) => {
  if (nextWs !== undefined) {
    const nextDraft = makeDefaultComposerDraft(nextWs.connections, nextWs.timezone);

    return {
      composerBaselineDraft: nextDraft,
      composerDraft: nextDraft,
      ...syncDraftsForWorkspace(nextWs),
    };
  }

  const emptyDraft = makeDefaultComposerDraft([]);

  return {
    byoXClientIdDraft: "",
    byoXClientSecretDraft: "",
    composerBaselineDraft: emptyDraft,
    composerDraft: emptyDraft,
    samlCertificateDraft: "",
    samlDomainDraft: "",
    samlEntryPointDraft: "",
    samlIssuerDraft: "",
    samlMetadataUrlDraft: "",
    wsLogoColorDraft: "",
    wsNameDraft: "",
    wsSlugDraft: "",
    wsTimezoneDraft: "",
  };
};

const isUntouchedNewComposerDraft = (
  model: AppUpdate<"WorkspaceHydratedRemote">["model"],
): boolean =>
  model.composerDraft.editingPostId === null &&
  !isComposerDraftDirty(model.composerDraft, model.composerBaselineDraft) &&
  model.composerDraft.text.length === 0 &&
  model.composerDraft.title.length === 0 &&
  model.composerDraft.mediaIds.length === 0;

const resolveDirectLinkHydratedDraft = (
  model: AppUpdate<"WorkspaceHydratedRemote">["model"],
  merged: SampleWorkspace,
  isTargetActive: boolean,
) => {
  const currentRoute = model.route;
  if (
    !isTargetActive ||
    currentRoute._tag !== "PublishPost" ||
    !isUntouchedNewComposerDraft(model)
  ) {
    return undefined;
  }

  const targetPost = merged.posts.find((post) => post.id === currentRoute.params.postId);
  if (targetPost === undefined) {
    return undefined;
  }

  const hydratedDraft = postToDraft(targetPost, merged.timezone, merged.mediaAssets);

  return {
    composerBaselineDraft: hydratedDraft,
    composerDraft: hydratedDraft,
    composerPreviewPlatform: targetPost.platforms[0] ?? null,
  };
};

const buildHydratedWorkspaceDraftPatch = (
  model: AppUpdate<"WorkspaceHydratedRemote">["model"],
  {
    connectionsArrived,
    isTargetActive,
    loadedSections,
    merged,
    syncDrafts,
  }: {
    readonly connectionsArrived: boolean;
    readonly isTargetActive: boolean;
    readonly loadedSections: readonly string[] | undefined;
    readonly merged: SampleWorkspace;
    readonly syncDrafts: boolean;
  },
) => {
  const shouldSyncDrafts =
    syncDrafts &&
    isTargetActive &&
    (loadedSections === undefined || loadedSections.includes("members"));

  const directLinkDraftPatch = resolveDirectLinkHydratedDraft(model, merged, isTargetActive);
  if (directLinkDraftPatch !== undefined) {
    return {
      ...(shouldSyncDrafts ? syncDraftsForWorkspace(merged) : {}),
      ...directLinkDraftPatch,
    };
  }

  const shouldInitPlatforms = shouldInitHydratedComposerPlatforms({
    canInit: syncDrafts || connectionsArrived,
    draft: model.composerDraft,
    isTargetActive,
    merged,
  });
  const initializedDraft = shouldInitPlatforms
    ? makeDefaultComposerDraft(merged.connections, merged.timezone)
    : undefined;

  return {
    ...(shouldSyncDrafts ? syncDraftsForWorkspace(merged) : {}),
    ...(initializedDraft !== undefined
      ? {
          composerBaselineDraft: initializedDraft,
          composerDraft: initializedDraft,
        }
      : {}),
  };
};

const nextStaleWorkspaceIdsAfterHydration = (
  current: readonly string[],
  {
    hasFailure,
    wasRollback,
    workspaceId,
  }: { readonly hasFailure: boolean; readonly wasRollback: boolean; readonly workspaceId: string },
): readonly string[] => {
  if (!hasFailure) {
    return current.filter((id) => id !== workspaceId);
  }

  if (wasRollback && !current.includes(workspaceId)) {
    return [...current, workspaceId];
  }

  return current;
};

// The mail can be held back by the daily limit, so this only promises the invitation.
const INVITATION_CREATED_HINT =
  "If no email arrives, copy the link from the invitations list and send it yourself.";

const hasCoreWorkspaceHydrationFailure = (
  error: string | null | undefined,
  loadedSections: readonly string[] | undefined,
  failedSections: readonly string[] | undefined,
): boolean => {
  if (loadedSections !== undefined && Array.isReadonlyArrayEmpty(loadedSections)) {
    return true;
  }
  if (error !== undefined && error !== null) {
    return true;
  }

  return (
    failedSections !== undefined &&
    failedSections.some((section) => CORE_HYDRATION_SECTIONS.has(section))
  );
};

const shouldInitHydratedComposerPlatforms = ({
  canInit,
  draft,
  isTargetActive,
  merged,
}: {
  readonly canInit: boolean;
  readonly draft: AppUpdate<"WorkspaceHydratedRemote">["model"]["composerDraft"];
  readonly isTargetActive: boolean;
  readonly merged: SampleWorkspace;
}): boolean =>
  canInit &&
  isTargetActive &&
  draft.editingPostId === null &&
  draft.text.length === 0 &&
  draft.title.length === 0 &&
  draft.mediaIds.length === 0 &&
  draft.platforms.length === 0 &&
  merged.connections.length > 0;

const cancelAtPeriodEnd = (workspaceId: string, successMessage: string | null) =>
  CancelSubscriptionCommand.make({ cancelImmediately: false, workspaceId }).pipe(
    Command.map((result) =>
      AppMessage.RemoteActionCompleted({
        error: result.ok ? null : result.error,
        ok: result.ok,
        successMessage: result.ok ? successMessage : null,
      }),
    ),
  );

const isPaidTier = (tier: PlanTier): tier is "pro" | "agency" | "scale" =>
  tier === "pro" || tier === "agency" || tier === "scale";

const needsPreCheckoutConfirmation = (
  model: Pick<AppModel, "isDemoMode" | "serverBillingEnabled" | "snapshot">,
  tier: PlanTier,
): tier is "pro" | "agency" | "scale" =>
  isPaidTier(tier) &&
  model.serverBillingEnabled === true &&
  !model.isDemoMode &&
  activeWorkspaceOf(model.snapshot).planTier === "free";

/** Starts Stripe Checkout or a cancellation. In the demo it switches the plan on the spot. */
const changePlan = <
  Tag extends
    | "ChangedPlanTier"
    | "ConfirmedCheckoutPlan"
    | "ConfirmedKeptAccounts"
    | "KeptAccountsSaved",
>(
  $: AppUpdate<Tag>,
  tier: PlanTier,
  patch: Partial<
    Pick<
      AppModel,
      | "activeModal"
      | "checkoutTermsAccepted"
      | "modalSubmitting"
      | "snapshot"
      | "submittingModalWorkspaceId"
    >
  > = {},
  termsAcceptedVersion?: string,
) => {
  const seq = $.model.nextSeq;
  const workspace = activeWorkspaceOf($.model.snapshot);

  if (isLiveMutating($.model)) {
    if (isPaidTier(tier)) {
      return $.evolve({ ...patch, nextSeq: seq + 1 }).run(
        StartBillingCheckoutCommand.make({
          ...(termsAcceptedVersion !== undefined ? { termsAcceptedVersion } : {}),
          tier,
          workspaceAddress: workspaceAddressOf($.model.snapshot, workspace),
          workspaceId: workspace.id,
        }).pipe(
          Command.map((result) =>
            AppMessage.RemoteActionCompleted({
              error: result.ok ? null : result.error,
              ok: result.ok,
              successMessage: result.ok ? "Opening checkout…" : null,
            }),
          ),
        ),
      );
    }

    if (tier === "free") {
      return $.evolve({ ...patch, nextSeq: seq + 1 }).run(
        cancelAtPeriodEnd(workspace.id, "Your plan ends with this billing period"),
      );
    }
  }

  return $.evolve({
    ...patch,
    nextSeq: seq + 1,
    snapshot: updateActiveWorkspace(patch.snapshot ?? $.model.snapshot, (workspace) => ({
      ...workspace,
      billingCancelled: false,
      planTier: tier,
    })),
    toasts: appendToast(
      $.model.toasts,
      seq,
      `Switched plan to ${tier.charAt(0).toUpperCase()}${tier.slice(1)}`,
      "success",
    ),
  });
};

export const workspaceHandlers = {
  CancelledSubscription: ($: AppUpdate<"CancelledSubscription">) => {
    captureAppEvent("subscription_cancelled");
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    const next = $.evolve({
      activeModal: "none" as const,
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        billingCancelled: true,
      })),
      toasts: appendToast($.model.toasts, seq, "Your plan ends with this billing period", "info"),
    });

    if (isLiveMutating($.model)) {
      return next.run(cancelAtPeriodEnd(workspace.id, null));
    }

    return next;
  },

  ChangedDeleteWorkspaceSlug: (
    $: AppUpdate<"ChangedDeleteWorkspaceSlug">,
    { value }: AppMsg<"ChangedDeleteWorkspaceSlug">,
  ) => $.evolve({ deleteWorkspaceSlugConfirm: value }),

  ChangedWithdrawEmail: (
    $: AppUpdate<"ChangedWithdrawEmail">,
    { value }: AppMsg<"ChangedWithdrawEmail">,
  ) => $.evolve({ withdrawConsumerEmail: value, withdrawError: null }),

  ChangedWithdrawName: (
    $: AppUpdate<"ChangedWithdrawName">,
    { value }: AppMsg<"ChangedWithdrawName">,
  ) => $.evolve({ withdrawConsumerName: value, withdrawError: null }),

  ConfirmedWithdrawContract: ($: AppUpdate<"ConfirmedWithdrawContract">) => {
    const consumerName = $.model.withdrawConsumerName.trim();
    const consumerEmail = $.model.withdrawConsumerEmail.trim();
    if (consumerName.length === 0 || consumerEmail.length === 0) {
      return $.evolve({
        withdrawError: "Enter your full name and email address to confirm withdrawal.",
      });
    }

    const workspace = activeWorkspaceOf($.model.snapshot);

    if (!isLiveMutating($.model)) {
      const seq = $.model.nextSeq;

      return $.evolve({
        ...modalClosePatch,
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
          ...workspace,
          billingCancelled: false,
          planTier: "free" as const,
        })),
        toasts: appendToast(
          $.model.toasts,
          seq,
          `Withdrawal confirmed. We emailed a receipt to ${consumerEmail}.`,
          "success",
        ),
      });
    }

    if ($.model.modalSubmitting) {
      return $.model;
    }

    return $.evolve({
      modalSubmitting: true,
      submittingModalWorkspaceId: workspace.id,
      withdrawError: null,
    }).run(
      WithdrawBillingContractCommand.make({
        consumerEmail,
        consumerName,
        workspaceId: workspace.id,
      }).pipe(
        Command.map((result) =>
          AppMessage.ContractWithdrawnRemote({
            acknowledgedEmail: result.acknowledgedEmail,
            emailDelivered: result.emailDelivered,
            error: result.error,
            ok: result.ok,
            referenceId: result.referenceId,
            refundedAmountFormatted: result.refundedAmountFormatted,
            refundedCents: result.refundedCents,
            workspaceId: workspace.id,
          }),
        ),
      ),
    );
  },

  ContractWithdrawnRemote: (
    $: AppUpdate<"ContractWithdrawnRemote">,
    {
      acknowledgedEmail,
      emailDelivered,
      error,
      ok,
      referenceId,
      refundedAmountFormatted,
      refundedCents,
      workspaceId,
    }: AppMsg<"ContractWithdrawnRemote">,
  ) => {
    const isTargetActive = activeWorkspaceOf($.model.snapshot).id === workspaceId;
    const clearSubmit = clearModalSubmittingForWorkspace($.model, workspaceId, isTargetActive);
    if (!ok) {
      const errorMsg = error ?? "Unable to complete withdrawal request.";
      if (!isTargetActive) {
        const seq = $.model.nextSeq;

        return $.evolve({
          ...clearSubmit,
          nextSeq: seq + 1,
          toasts: appendToast($.model.toasts, seq, errorMsg, "danger"),
        });
      }

      return $.evolve({
        ...clearSubmit,
        withdrawError: errorMsg,
      });
    }

    captureAppEvent("subscription_cancelled");
    const seq = $.model.nextSeq;
    const formattedRefund =
      refundedAmountFormatted !== undefined &&
      refundedAmountFormatted !== null &&
      refundedAmountFormatted.length > 0
        ? refundedAmountFormatted
        : `$${(refundedCents / 100).toFixed(2)} USD`;
    const refundSummary = refundedCents > 0 ? ` · ${formattedRefund} refunded` : "";
    const refPart = referenceId !== null ? ` (${referenceId})` : "";
    let deliveryPart = "";
    if (acknowledgedEmail !== null) {
      deliveryPart = emailDelivered
        ? `. We emailed a receipt to ${acknowledgedEmail}.`
        : `. Save this reference: we couldn't email ${acknowledgedEmail}.`;
    }

    return $.evolve({
      ...clearSubmit,
      ...(isTargetActive ? modalClosePatch : {}),
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) =>
        workspace.id === workspaceId
          ? {
              ...workspace,
              billingCancelled: false,
              planTier: "free" as const,
            }
          : workspace,
      ),
      toasts: appendToast(
        $.model.toasts,
        seq,
        `Withdrawal confirmed${refPart}${refundSummary}${deliveryPart}`,
        emailDelivered ? "success" : "warning",
      ),
    });
  },

  ChangedInviteEmail: (
    $: AppUpdate<"ChangedInviteEmail">,
    { email }: AppMsg<"ChangedInviteEmail">,
  ) => $.evolve({ inviteEmail: email }),

  ChangedInviteRole: ($: AppUpdate<"ChangedInviteRole">, { role }: AppMsg<"ChangedInviteRole">) =>
    $.evolve({ inviteRole: role }),

  ChangedMembersSearch: (
    $: AppUpdate<"ChangedMembersSearch">,
    { query }: AppMsg<"ChangedMembersSearch">,
  ) => $.evolve({ membersSearch: query }),

  ChangedNewWorkspaceName: (
    $: AppUpdate<"ChangedNewWorkspaceName">,
    { name }: AppMsg<"ChangedNewWorkspaceName">,
  ) =>
    $.evolve({
      newWorkspaceName: name,
      newWorkspaceSlug: sanitizeSlug(name),
    }),

  ChangedNewWorkspaceSlug: (
    $: AppUpdate<"ChangedNewWorkspaceSlug">,
    { slug }: AppMsg<"ChangedNewWorkspaceSlug">,
  ) => $.evolve({ newWorkspaceSlug: sanitizeSlug(slug) }),

  ChangedOnboardingWorkspaceName: (
    $: AppUpdate<"ChangedOnboardingWorkspaceName">,
    { name }: AppMsg<"ChangedOnboardingWorkspaceName">,
  ) => $.evolve({ onboardingWorkspaceName: name }),

  ChangedPlanTier: ($: AppUpdate<"ChangedPlanTier">, { tier }: AppMsg<"ChangedPlanTier">) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const { connections } = workspace;
    const limit = accountLimitOnPlan(workspace, tier);

    if (limit === null || connections.length <= limit) {
      if (needsPreCheckoutConfirmation($.model, tier)) {
        return $.evolve({
          activeModal: "confirmCheckout" as const,
          checkoutConfirmTier: tier,
          checkoutTermsAccepted: false,
        });
      }

      if (tier === "free" && workspace.planTier !== "free" && isLiveMutating($.model)) {
        return $.evolve({ activeModal: "cancelPlan" as const });
      }

      return changePlan($, tier);
    }

    // No account can stay, so there is nothing to choose. The cancel screen says so.
    if (limit === 0) {
      return $.evolve({ activeModal: "cancelPlan" as const });
    }

    return $.evolve({
      activeModal: "keepAccounts" as const,
      keepAccountsTier: tier,
      keptAccountIds: connections
        .filter((connection) => connection.paused !== true)
        .slice(0, limit)
        .map((connection) => connection.id),
    });
  },

  ConfirmedCheckoutPlan: ($: AppUpdate<"ConfirmedCheckoutPlan">) => {
    if (
      $.model.activeModal !== "confirmCheckout" ||
      !$.model.checkoutTermsAccepted ||
      $.model.modalSubmitting
    ) {
      return $.model;
    }

    return changePlan(
      $,
      $.model.checkoutConfirmTier,
      {
        activeModal: "none" as const,
        checkoutTermsAccepted: false,
      },
      CURRENT_TERMS_VERSION,
    );
  },

  ConfirmedKeptAccounts: ($: AppUpdate<"ConfirmedKeptAccounts">) => {
    if ($.model.modalSubmitting) {
      return $.model;
    }

    const tier = $.model.keepAccountsTier;

    if (isLiveMutating($.model)) {
      const workspaceId = activeWorkspaceOf($.model.snapshot).id;

      return $.evolve({ modalSubmitting: true, submittingModalWorkspaceId: workspaceId }).run(
        SaveKeptAccountsCommand.make({ accountIds: $.model.keptAccountIds, workspaceId }).pipe(
          Command.map((result) => AppMessage.KeptAccountsSaved({ ...result, tier, workspaceId })),
        ),
      );
    }

    const kept = new Set($.model.keptAccountIds);
    const nextSnapshot = updateActiveWorkspace($.model.snapshot, (workspace) => ({
      ...workspace,
      connections: workspace.connections.map((connection) => ({
        ...connection,
        paused: !kept.has(connection.id),
      })),
    }));

    if (needsPreCheckoutConfirmation($.model, tier)) {
      return $.evolve({
        activeModal: "confirmCheckout" as const,
        checkoutConfirmTier: tier,
        checkoutTermsAccepted: false,
        snapshot: nextSnapshot,
      });
    }

    return changePlan($, tier, {
      activeModal: "none" as const,
      snapshot: nextSnapshot,
    });
  },

  KeptAccountsSaved: (
    $: AppUpdate<"KeptAccountsSaved">,
    { error, ok, tier, workspaceId }: AppMsg<"KeptAccountsSaved">,
  ) => {
    const isTargetActive = isTargetWorkspaceActive($.model, workspaceId);
    const clearSubmit = clearModalSubmittingForWorkspace($.model, workspaceId, isTargetActive);

    if (ok && isTargetActive) {
      if (needsPreCheckoutConfirmation($.model, tier)) {
        return $.evolve({
          ...clearSubmit,
          activeModal: "confirmCheckout" as const,
          checkoutConfirmTier: tier,
          checkoutTermsAccepted: false,
        });
      }

      return changePlan($, tier, { ...clearSubmit, activeModal: "none" as const });
    }

    const seq = $.model.nextSeq;

    if (ok) {
      // The person has moved on, and a plan change can take them to Stripe or end a subscription.
      const target = $.model.snapshot.workspaces.find(({ id }) => id === workspaceId);

      return target === undefined
        ? $.evolve(clearSubmit)
        : $.evolve({
            ...clearSubmit,
            nextSeq: seq + 1,
            toasts: appendToast(
              $.model.toasts,
              seq,
              `The plan of ${target.name} didn't change`,
              "warning",
              "You opened another workspace first. Go back to its billing page and choose the plan again.",
            ),
          });
    }

    return $.evolve({
      ...clearSubmit,
      nextSeq: seq + 1,
      toasts: appendToast(
        $.model.toasts,
        seq,
        error ?? "Couldn't save the accounts to keep. Try again.",
        "danger",
      ),
    });
  },

  ToggledCheckoutTermsAccepted: ($: AppUpdate<"ToggledCheckoutTermsAccepted">) =>
    $.evolve({ checkoutTermsAccepted: !$.model.checkoutTermsAccepted }),

  ToggledKeptAccount: (
    $: AppUpdate<"ToggledKeptAccount">,
    { connectionId }: AppMsg<"ToggledKeptAccount">,
  ) =>
    $.evolve({
      keptAccountIds: $.model.keptAccountIds.includes(connectionId)
        ? $.model.keptAccountIds.filter((id) => id !== connectionId)
        : [...$.model.keptAccountIds, connectionId],
    }),

  ChangedWorkspaceLogoColorDraft: (
    $: AppUpdate<"ChangedWorkspaceLogoColorDraft">,
    { color }: AppMsg<"ChangedWorkspaceLogoColorDraft">,
  ) => $.evolve({ wsLogoColorDraft: color }),

  ChangedWorkspaceNameDraft: (
    $: AppUpdate<"ChangedWorkspaceNameDraft">,
    { name }: AppMsg<"ChangedWorkspaceNameDraft">,
  ) => $.evolve({ wsNameDraft: name }),

  ChangedWorkspaceSlugDraft: (
    $: AppUpdate<"ChangedWorkspaceSlugDraft">,
    { slug }: AppMsg<"ChangedWorkspaceSlugDraft">,
  ) => $.evolve({ wsSlugDraft: slug }),

  ChangedWorkspaceTimezoneDraft: (
    $: AppUpdate<"ChangedWorkspaceTimezoneDraft">,
    { timezone }: AppMsg<"ChangedWorkspaceTimezoneDraft">,
  ) => $.evolve({ wsTimezoneDraft: timezone }),

  ClearedMembersFilters: ($: AppUpdate<"ClearedMembersFilters">) =>
    $.evolve({
      membersSearch: "",
    }),

  CreatedWorkspace: ($: AppUpdate<"CreatedWorkspace">) => {
    const seq = $.model.nextSeq;
    const rawName = $.model.newWorkspaceName.trim();
    const name = rawName.length > 0 ? rawName : `Workspace ${String(seq)}`;
    const slug = sanitizeSlug($.model.newWorkspaceSlug || name) || `workspace-${String(seq)}`;

    if (isLiveMutating($.model)) {
      if ($.model.modalSubmitting) {
        return $.model;
      }

      const account = $.model.snapshot.account;

      return $.evolve({ modalSubmitting: true, submittingModalWorkspaceId: null }).run(
        BootstrapWorkspaceCommand.make({
          name,
          slug,
          userEmail: account.email,
          userId: account.id ?? "",
          userName: account.name,
          userTwoFactorEnabled: account.mfaEnabled,
        }).pipe(
          Command.map((result) =>
            AppMessage.RemoteWorkspaceBootstrapped({
              error: result.error,
              ok: result.ok,
              workspace: result.workspace,
            }),
          ),
        ),
      );
    }

    const template = activeWorkspaceOf($.model.snapshot);
    const newWorkspace: SampleWorkspace = {
      ...template,
      adAccounts: [],
      adCampaigns: [],
      apiKeys: [],
      auditLogs: [
        {
          action: "workspace.created",
          actor: $.model.snapshot.account.name,
          actorKind: "human",
          category: "workspace",
          id: `aud_ws_${String(seq)}`,
          ip: "198.51.100.14",
          target: `${name} (/${slug})`,
          timestamp: "Just now",
        },
      ],
      changeProposals: [],
      clientConnectLink: appUrl(`/connect/tok_${slug}`),
      connections: [],
      developerLogs: [],
      id: `ws_${slug}_${String(seq)}`,
      invitations: [],
      invoices: [],
      logoColor: "bg-emerald-600",
      logoInitials: initialsOf(name),
      mediaAssets: [],
      members: [
        {
          email: $.model.snapshot.account.email,
          id: `mem_owner_${String(seq)}`,
          name: $.model.snapshot.account.name,
          role: "owner",
        },
      ],
      name,
      oauthApps: [],
      organicMetrics: [],
      planTier: "agency",
      posts: [],
      reviewDecisions: [],
      reviewShareLink: appUrl(`/review/wk_${slug}`),
      sampleDataActive: false,
      slug,
      webhooks: [],
      xPostsUsedThisMonth: 0,
    };
    const workspaces = [...$.model.snapshot.workspaces, newWorkspace];

    return $.evolve({
      ...resetListWindowsPatch,
      activeModal: "none" as const,
      newWorkspaceName: "",
      newWorkspaceSlug: "",
      nextSeq: seq + 1,
      snapshot: {
        ...$.model.snapshot,
        activeWorkspaceId: newWorkspace.id,
        workspaces,
      },
      toasts: appendToast($.model.toasts, seq, `Workspace "${name}" created`, "success"),
      workspaceMenuOpen: false,
      ...syncDraftsForWorkspace(newWorkspace),
    }).run(
      AppNavigation.WorkspaceIndex.push({
        params: { workspace: workspaceAddressOf({ workspaces }, newWorkspace) },
      }).pipe(Command.asNoop),
    );
  },

  ErasedWorkspace: ($: AppUpdate<"ErasedWorkspace">) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const seq = $.model.nextSeq;

    if (isLiveMutating($.model)) {
      if ($.model.modalSubmitting) {
        return $.model;
      }

      return $.evolve({ modalSubmitting: true, submittingModalWorkspaceId: workspace.id }).run(
        EraseWorkspaceCommand.make({ workspaceId: workspace.id }).pipe(
          Command.map((result) =>
            AppMessage.WorkspaceErasedRemote({
              error: result.ok ? null : result.error,
              ok: result.ok,
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    }

    const userId = $.model.snapshot.account.id ?? "";
    if (userId.length > 0 && workspace.id.length > 0) {
      clearWorkspacePersistence({ userId, workspaceId: workspace.id });
    }

    return $.evolve({
      activeModal: "none" as const,
      deleteWorkspaceSlugConfirm: "",
      erasureCompleted: true,
      nextSeq: seq + 1,
      toasts: appendToast($.model.toasts, seq, "Workspace deletion started", "warning"),
    });
  },

  InvitedMember: ($: AppUpdate<"InvitedMember">) => {
    const email = $.model.inviteEmail.trim();

    if (email.length === 0) {
      return $.model;
    }

    const seq = $.model.nextSeq;

    if (!isSingleEmailAddress(email)) {
      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Invitation not sent",
          "danger",
          "Enter one email address, such as teammate@company.example.",
        ),
      });
    }

    const workspace = activeWorkspaceOf($.model.snapshot);
    const role = $.model.inviteRole;

    if (isLiveMutating($.model)) {
      if ($.model.modalSubmitting) {
        return $.model;
      }

      return $.evolve({ modalSubmitting: true, submittingModalWorkspaceId: workspace.id }).run(
        InviteMemberCommand.make({ email, role, workspaceId: workspace.id }).pipe(
          Command.map((result) =>
            AppMessage.RemoteActionCompleted({
              closeModal: true,
              error: result.ok ? null : result.error,
              failureTitle: "Invitation not sent",
              ok: result.ok,
              successDescription: INVITATION_CREATED_HINT,
              successMessage: result.ok ? `Invitation created for ${email}` : null,
            }),
          ),
        ),
      );
    }

    return $.evolve({
      activeModal: "none" as const,
      inviteEmail: "",
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        invitations: [
          {
            email,
            id: `inv_${String(seq)}`,
            role,
            validity: "Expires in 14 days",
          },
          ...workspace.invitations,
        ],
      })),
      toasts: appendToast(
        $.model.toasts,
        seq,
        `Invitation created for ${email}`,
        "success",
        INVITATION_CREATED_HINT,
      ),
    });
  },

  OpenedBillingPortal: ($: AppUpdate<"OpenedBillingPortal">) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    if (!isLiveMutating($.model)) {
      const seq = $.model.nextSeq;

      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast($.model.toasts, seq, "The demo has no billing page", "info"),
      });
    }

    return $.evolve({}).run(
      OpenBillingPortalCommand.make({
        workspaceAddress: workspaceAddressOf($.model.snapshot, workspace),
        workspaceId: workspace.id,
      }).pipe(
        Command.map((result) =>
          AppMessage.RemoteActionCompleted({
            error: result.ok ? null : result.error,
            ok: result.ok,
            successMessage: result.ok ? "Opening Stripe…" : null,
          }),
        ),
      ),
    );
  },

  RemoteWorkspaceBootstrapped: (
    $: AppUpdate<"RemoteWorkspaceBootstrapped">,
    { error, ok, workspace }: AppMsg<"RemoteWorkspaceBootstrapped">,
  ) => {
    const seq = $.model.nextSeq;
    if (!ok || workspace === null) {
      return $.evolve({
        modalSubmitting: false,
        nextSeq: seq + 1,
        submittingModalWorkspaceId: null,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Could not create workspace",
          "danger",
          error ?? "Try again in a minute.",
        ),
      });
    }

    setActiveBackendWorkspaceId(workspace.id);
    const workspaces = [...$.model.snapshot.workspaces, workspace];
    const address = workspaceAddressOf({ workspaces }, workspace);
    saveDefaultWorkspaceSlug(address);
    if ($.model.snapshot.account.id) {
      savePersistedSessionScope($.model.snapshot.account.id, workspace.id);
    }
    groupAppWorkspace(workspace.id, { name: workspace.name, planTier: workspace.planTier });

    const createdDraft = makeDefaultComposerDraft(workspace.connections, workspace.timezone);

    return $.evolve({
      ...resetListWindowsPatch,
      acctDefaultWorkspaceDraft: address,
      activeModal: "none" as const,
      composerBaselineDraft: createdDraft,
      composerDraft: createdDraft,
      modalSubmitting: false,
      newWorkspaceName: "",
      newWorkspaceSlug: "",
      nextSeq: seq + 1,
      onboardingWorkspaceName: "",
      snapshot: {
        ...$.model.snapshot,
        account: {
          ...$.model.snapshot.account,
          defaultWorkspaceSlug: address,
        },
        activeWorkspaceId: workspace.id,
        workspaces,
      },
      submittingModalWorkspaceId: null,
      toasts: appendToast($.model.toasts, seq, `Workspace "${workspace.name}" created`, "success"),
      workspaceMenuOpen: false,
      ...syncDraftsForWorkspace(workspace),
    }).run(
      AppNavigation.WorkspaceIndex.replace({ params: { workspace: address } }).pipe(Command.asNoop),
    );
  },

  RemovedMember: ($: AppUpdate<"RemovedMember">, { memberId }: AppMsg<"RemovedMember">) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const target = workspace.members.find((item) => item.id === memberId);
    const ownerCount = workspace.members.filter((item) => item.role === "owner").length;
    const seq = $.model.nextSeq;

    if (target?.role === "owner" && ownerCount <= 1) {
      return $.evolve({
        nextSeq: seq + 1,
        openRowMenuId: null,
        toasts: appendToast($.model.toasts, seq, "A workspace needs at least one owner", "warning"),
      });
    }

    const next = $.evolve({
      nextSeq: seq + 1,
      openRowMenuId: null,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        members: workspace.members.filter((member) => member.id !== memberId),
      })),
      toasts: appendToast($.model.toasts, seq, "Member removed from workspace", "info"),
    });

    if (isLiveMutating($.model)) {
      return next.run(
        RemoveMemberCommand.make({ userId: memberId, workspaceId: workspace.id }).pipe(
          Command.map((result) =>
            AppMessage.RemoteActionCompleted({
              error: result.ok ? null : result.error,
              ok: result.ok,
              successMessage: null,
            }),
          ),
        ),
      );
    }

    return next;
  },

  RemovedPaymentMethod: ($: AppUpdate<"RemovedPaymentMethod">) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    const next = $.evolve({
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        cardOnFile: null,
      })),
      toasts: appendToast($.model.toasts, seq, "Payment method removed", "info"),
    });

    if (isLiveMutating($.model)) {
      return next.run(
        RemovePaymentMethodCommand.make({ workspaceId: workspace.id }).pipe(
          Command.map((result) =>
            AppMessage.RemoteActionCompleted({
              error: result.ok ? null : result.error,
              ok: result.ok,
              successMessage: null,
            }),
          ),
        ),
      );
    }

    return next;
  },

  RevokedInvitation: (
    $: AppUpdate<"RevokedInvitation">,
    { invitationId }: AppMsg<"RevokedInvitation">,
  ) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    const next = $.evolve({
      nextSeq: seq + 1,
      openRowMenuId: null,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        invitations: workspace.invitations.filter((inv) => inv.id !== invitationId),
      })),
      toasts: appendToast($.model.toasts, seq, "Invitation revoked", "info"),
    });

    if (isLiveMutating($.model)) {
      return next.run(
        RevokeInvitationCommand.make({ invitationId, workspaceId: workspace.id }).pipe(
          Command.map((result) =>
            AppMessage.RemoteActionCompleted({
              error: result.ok ? null : result.error,
              ok: result.ok,
              successMessage: null,
            }),
          ),
        ),
      );
    }

    return next;
  },

  SavedWorkspaceIdentity: ($: AppUpdate<"SavedWorkspaceIdentity">) => {
    const current = activeWorkspaceOf($.model.snapshot);
    const liveMutating = isLiveMutating($.model);
    const trimmedName = $.model.wsNameDraft.trim();
    const cleanedSlug = sanitizeSlug($.model.wsSlugDraft);
    const nextName = trimmedName.length > 0 ? trimmedName : current.name;
    let nextSlug = current.slug;
    if (!liveMutating && cleanedSlug.length > 0) {
      nextSlug = cleanedSlug;
    }
    const nextLogoColor = $.model.wsLogoColorDraft;
    const nameChanged = nextName !== current.name;
    const slugChanged = !liveMutating && nextSlug !== current.slug;
    const logoChanged = nextLogoColor !== current.logoColor;

    if (!nameChanged && !slugChanged && !logoChanged) {
      return $.model;
    }

    const seq = $.model.nextSeq;
    let toastMessage = "Workspace settings updated";

    if (nameChanged && !slugChanged && !logoChanged) {
      toastMessage = "Workspace name updated";
    } else if (slugChanged && !nameChanged && !logoChanged) {
      toastMessage = `Workspace URL updated to /${nextSlug}`;
    } else if (logoChanged && !nameChanged && !slugChanged) {
      toastMessage = "Workspace logo updated";
    }

    const nextSnapshot = updateActiveWorkspace($.model.snapshot, (workspace) => ({
      ...workspace,
      logoColor: nextLogoColor,
      logoInitials: nameChanged ? initialsOf(nextName) : workspace.logoInitials,
      name: nextName,
      slug: nextSlug,
    }));
    if (liveMutating) {
      persistWorkspaceLocalMeta(nextSnapshot.account.id ?? "", activeWorkspaceOf(nextSnapshot));
    }

    const nextState = $.evolve({
      nextSeq: seq + 1,
      snapshot: nextSnapshot,
      toasts: appendToast($.model.toasts, seq, toastMessage, "success"),
      wsNameDraft: nextName,
      wsSlugDraft: nextSlug,
    });

    const commands = [];
    if (slugChanged) {
      commands.push(
        AppNavigation.SettingsGeneral.replace({
          params: {
            workspace: workspaceAddressOf(nextSnapshot, { id: current.id, slug: nextSlug }),
          },
        }).pipe(Command.asNoop),
      );
    }

    if (liveMutating && nameChanged) {
      commands.push(
        RenameWorkspaceCommand.make({
          name: nextName,
          timeZone: current.timezone,
          workspaceId: current.id,
        }).pipe(
          Command.map((result) =>
            AppMessage.RemoteActionCompleted({
              error: result.ok ? null : result.error,
              ok: result.ok,
              successMessage: null,
            }),
          ),
        ),
      );
    }

    return Array.isReadonlyArrayNonEmpty(commands) ? nextState.run(...commands) : nextState;
  },

  SavedWorkspaceTimezone: ($: AppUpdate<"SavedWorkspaceTimezone">) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);
    const nextTz = $.model.wsTimezoneDraft;
    const draftUtc = parseUtcDateTime($.model.composerDraft.scheduledAt);
    const nextComposerDraft =
      draftUtc !== null
        ? {
            ...$.model.composerDraft,
            dayOfWeek: dayOfWeekInZone(draftUtc, nextTz),
            scheduledAtLabel: formatDateTimeInZone(draftUtc, nextTz),
            scheduledAtLocal: utcToLocalDateTimeInput(draftUtc, nextTz),
          }
        : $.model.composerDraft;

    const next = $.evolve({
      composerDraft: nextComposerDraft,
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        posts: workspace.posts.map((post) => {
          const postUtc = parseUtcDateTime(post.scheduledAt);
          if (postUtc === null) {
            return post;
          }

          return {
            ...post,
            dayOfWeek: dayOfWeekInZone(postUtc, nextTz),
            scheduledAtLabel: formatDateTimeInZone(postUtc, nextTz),
          };
        }),
        timezone: nextTz,
      })),
      toasts: appendToast($.model.toasts, seq, `Time zone set to ${nextTz}`, "success"),
    });

    if (isLiveMutating($.model)) {
      return next.run(
        RenameWorkspaceCommand.make({
          name: workspace.name,
          timeZone: $.model.wsTimezoneDraft,
          workspaceId: workspace.id,
        }).pipe(
          Command.map((result) =>
            AppMessage.RemoteActionCompleted({
              error: result.ok ? null : result.error,
              ok: result.ok,
              successMessage: null,
            }),
          ),
        ),
      );
    }

    return next;
  },

  SelectedOnboardingRole: (
    $: AppUpdate<"SelectedOnboardingRole">,
    { role }: AppMsg<"SelectedOnboardingRole">,
  ) => {
    saveOnboardingRole(role);

    // In live authenticated mode with 0 workspaces, create the real workspace on the server!
    if (isLiveMutating($.model) && $.model.snapshot.workspaces.length === 0) {
      if ($.model.modalSubmitting) {
        return $.model;
      }

      const account = $.model.snapshot.account;
      const customName = $.model.onboardingWorkspaceName.trim();
      let defaultName: string;
      if (customName.length > 0) {
        defaultName = customName;
      } else if (role === "agency") {
        defaultName = `${account.name || "Agency"} Studio`;
      } else {
        defaultName = `${account.name || "Creator"} Workspace`;
      }
      const slug = sanitizeSlug(defaultName) || `workspace-${String($.model.nextSeq)}`;

      return $.evolve({
        modalSubmitting: true,
        onboardingRole: role,
        submittingModalWorkspaceId: null,
      }).run(
        BootstrapWorkspaceCommand.make({
          name: defaultName,
          slug,
          userEmail: account.email,
          userId: account.id ?? "",
          userName: account.name,
          userTwoFactorEnabled: account.mfaEnabled,
        }).pipe(
          Command.map((result) =>
            AppMessage.RemoteWorkspaceBootstrapped({
              error: result.error,
              ok: result.ok,
              workspace: result.workspace,
            }),
          ),
        ),
      );
    }

    const targetWorkspace =
      role === "creator"
        ? (findWorkspaceByAddress($.model.snapshot.workspaces, "personal") ??
          activeWorkspaceOf($.model.snapshot))
        : (findWorkspaceByAddress($.model.snapshot.workspaces, "northstar") ??
          activeWorkspaceOf($.model.snapshot));
    const targetAddress = workspaceAddressOf($.model.snapshot, targetWorkspace);
    saveDefaultWorkspaceSlug(targetAddress);

    return $.evolve({
      ...resetListWindowsPatch,
      acctDefaultWorkspaceDraft: targetAddress,
      onboardingRole: role,
      snapshot: {
        ...$.model.snapshot,
        account: {
          ...$.model.snapshot.account,
          defaultWorkspaceSlug: targetAddress,
        },
        activeWorkspaceId: targetWorkspace.id,
      },
      ...syncDraftsForWorkspace(targetWorkspace),
    }).run(
      AppNavigation.WorkspaceIndex.push({
        params: { workspace: targetAddress },
      }).pipe(Command.asNoop),
    );
  },

  RetriedWorkspaceLoad: ($: AppUpdate<"RetriedWorkspaceLoad">) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    if (!isLiveMutating($.model) || workspace.id.length === 0) {
      return $.model;
    }

    const { hydrationSeq, workspaceHydrationSeq } = allocateWorkspaceHydration(
      $.model,
      workspace.id,
    );

    // Settings fields start from what comes with the members. Once that's in, people may have typed.
    const syncDrafts = sectionStatus(workspace, "members") !== "loaded";

    return $.evolve({
      snapshot: updateWorkspaceById($.model.snapshot, workspace.id, awaitFailedSections),
      workspaceHydrationSeq,
    }).run(makeHydrateWorkspaceCmd($.model, workspace, hydrationSeq, syncDrafts));
  },

  SelectedWorkspace: (
    $: AppUpdate<"SelectedWorkspace">,
    { workspaceId }: AppMsg<"SelectedWorkspace">,
  ) => {
    captureAppEvent("workspace_switched", { workspaceId });
    const target =
      $.model.snapshot.workspaces.find((workspace) => workspace.id === workspaceId) ??
      activeWorkspaceOf($.model.snapshot);
    const workspaceChanged = target.id !== $.model.snapshot.activeWorkspaceId;
    activateWorkspaceSideEffects($.model.snapshot.account.id, target, $.model.isDemoMode);

    const navCmd = AppNavigation.WorkspaceIndex.push({
      params: { workspace: workspaceAddressOf($.model.snapshot, target) },
    }).pipe(Command.asNoop);
    const hydration =
      isLiveMutating($.model) && workspaceChanged && target.id.length > 0
        ? allocateWorkspaceHydration($.model, target.id)
        : undefined;
    const switchedDraft = workspaceChanged
      ? makeDefaultComposerDraft(target.connections, target.timezone)
      : undefined;
    const switchedDraftPatch =
      switchedDraft !== undefined
        ? {
            composerBaselineDraft: switchedDraft,
            composerDraft: switchedDraft,
            composerPreviewPlatform: null,
          }
        : {};
    const tiktokSwitchLoad = maybePrepareTikTokCreatorInfoForDraft(
      workspaceChanged,
      $.model,
      target,
      switchedDraft ?? $.model.composerDraft,
      { forceReload: true },
    );
    const next = $.evolve({
      ...modalClosePatch,
      ...(workspaceChanged ? resetListWindowsPatch : {}),
      commandPaletteOpen: false,
      commandQuery: "",
      ...switchedDraftPatch,
      ...tiktokSwitchLoad.patch,
      modalSubmitting: false,
      openRowMenuId: null,
      samlVerifyingDomain: false,
      samlVerifyingDomainWorkspaceId: null,
      snapshot: {
        ...(hydration !== undefined
          ? updateWorkspaceById($.model.snapshot, target.id, awaitFailedSections)
          : $.model.snapshot),
        activeWorkspaceId: target.id,
      },
      submittingModalWorkspaceId: null,
      ...(hydration !== undefined
        ? { workspaceHydrationSeq: hydration.workspaceHydrationSeq }
        : {}),
      workspaceMenuOpen: false,
      ...syncDraftsForWorkspace(target),
    });

    const optionalCmds = [
      hydration !== undefined
        ? makeHydrateWorkspaceCmd($.model, target, hydration.hydrationSeq, true)
        : null,
      tiktokSwitchLoad.cmd,
    ].filter((command) => command !== null);

    return next.run(navCmd, ...optionalCmds);
  },

  UpdatedMemberRole: (
    $: AppUpdate<"UpdatedMemberRole">,
    { memberId, role }: AppMsg<"UpdatedMemberRole">,
  ) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);
    const target = workspace.members.find((item) => item.id === memberId);
    const ownerCount = workspace.members.filter((item) => item.role === "owner").length;

    // Guard sole-owner demotion both client-side and server-side!
    if (target?.role === "owner" && ownerCount <= 1 && role !== "owner") {
      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast($.model.toasts, seq, "A workspace needs at least one owner", "warning"),
      });
    }

    const next = $.evolve({
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        members: workspace.members.map((member) =>
          member.id === memberId ? { ...member, role } : member,
        ),
      })),
      toasts: appendToast($.model.toasts, seq, `Role changed to ${role}`, "success"),
    });

    if (isLiveMutating($.model)) {
      return next.run(
        ChangeMemberRoleCommand.make({
          role,
          userId: memberId,
          workspaceId: workspace.id,
        }).pipe(
          Command.map((result) =>
            AppMessage.RemoteActionCompleted({
              error: result.ok ? null : result.error,
              ok: result.ok,
              successMessage: null,
            }),
          ),
        ),
      );
    }

    return next;
  },

  WorkspaceErasedRemote: (
    $: AppUpdate<"WorkspaceErasedRemote">,
    { error, ok, workspaceId }: AppMsg<"WorkspaceErasedRemote">,
  ) => {
    const seq = $.model.nextSeq;
    const wasActive = workspaceId.length > 0 && workspaceId === $.model.snapshot.activeWorkspaceId;
    const clearModal = clearModalSubmittingForWorkspace($.model, workspaceId, wasActive);

    if (!ok) {
      if (!wasActive) {
        return Object.keys(clearModal).length > 0 ? $.evolve(clearModal) : $.model;
      }

      return $.evolve({
        ...clearModal,
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Couldn't delete the workspace",
          "danger",
          error ?? "Try again in a minute.",
        ),
      });
    }

    const userId = $.model.snapshot.account.id ?? "";
    if (userId.length > 0 && workspaceId.length > 0) {
      clearWorkspacePersistence({ userId, workspaceId });
    }

    const remaining = $.model.snapshot.workspaces.filter(
      (workspace) => workspace.id !== workspaceId,
    );
    if (!wasActive) {
      const nextSnap: WorkspaceSnapshot = {
        ...$.model.snapshot,
        workspaces: remaining,
      };

      return $.evolve({
        ...clearModal,
        snapshot: nextSnap,
      });
    }

    const nextWs = remaining[0];
    setActiveBackendWorkspaceId(nextWs?.id ?? "");
    if (userId.length > 0) {
      savePersistedSessionScope(userId, nextWs?.id ?? "");
    }
    const resolvedDefaultSlug = resolveSurvivingDefaultSlug(
      remaining,
      $.model.snapshot.account.defaultWorkspaceSlug,
    );

    const nextSnap: WorkspaceSnapshot = {
      ...$.model.snapshot,
      account: {
        ...$.model.snapshot.account,
        defaultWorkspaceSlug: resolvedDefaultSlug,
      },
      activeWorkspaceId: nextWs?.id ?? "",
      workspaces: remaining,
    };
    const nextDrafts = postErasureDraftsFor(nextWs);

    const shouldHydrateNext =
      isLiveMutating($.model) &&
      nextWs !== undefined &&
      nextWs.id.length > 0 &&
      needsWorkspaceHydration(nextWs, false);
    const hydration =
      shouldHydrateNext && nextWs !== undefined
        ? allocateWorkspaceHydration($.model, nextWs.id)
        : undefined;

    const navCmd = (
      nextWs !== undefined
        ? AppNavigation.WorkspaceIndex.replace({
            params: { workspace: workspaceAddressOf(nextSnap, nextWs) },
          })
        : AppNavigation.OnboardingWelcome.replace()
    ).pipe(Command.asNoop);

    const nextState = $.evolve({
      ...modalClosePatch,
      acctDefaultWorkspaceDraft: resolvedDefaultSlug,
      adDailyCapDrafts: {},
      adMonthlyCeilingDrafts: {},
      composerPreviewPlatform: null,
      ...resetTikTokCreatorInfoPatch,
      erasureCompleted: true,
      modalSubmitting: false,
      nextSeq: seq + 1,
      samlVerifyingDomain: false,
      samlVerifyingDomainWorkspaceId: null,
      snapshot: nextSnap,
      submittingModalWorkspaceId: null,
      toasts: appendToast($.model.toasts, seq, "Workspace erased", "warning"),
      ...(hydration !== undefined
        ? { workspaceHydrationSeq: hydration.workspaceHydrationSeq }
        : {}),
      ...nextDrafts,
    });

    if (hydration !== undefined && nextWs !== undefined) {
      return nextState.run(
        navCmd,
        makeHydrateWorkspaceCmd($.model, nextWs, hydration.hydrationSeq, true),
      );
    }

    return nextState.run(navCmd);
  },

  WorkspaceHydratedRemote: (
    $: AppUpdate<"WorkspaceHydratedRemote">,
    {
      error,
      failedSections,
      hydrationSeq,
      isRollback,
      loadedSections,
      rollbackToastId,
      syncDrafts,
      workspace,
    }: AppMsg<"WorkspaceHydratedRemote">,
  ) => {
    const expectedSeq = $.model.workspaceHydrationSeq[workspace.id] ?? 0;
    if (hydrationSeq !== expectedSeq || !hasWorkspaceId($.model.snapshot, workspace.id)) {
      return $.model;
    }

    const isTargetActive =
      workspace.id === activeWorkspaceOf($.model.snapshot).id && !$.model.isDemoMode;
    const existing = $.model.snapshot.workspaces.find((candidate) => candidate.id === workspace.id);
    const merged = mergeHydratedWorkspace(
      $.model.snapshot.account.id ?? "",
      existing,
      workspace,
      loadedSections,
      failedSections,
    );
    const hasFailure = hasCoreWorkspaceHydrationFailure(error, loadedSections, failedSections);
    const wasRollback = isRollback === true || $.model.staleWorkspaceIds.includes(workspace.id);
    const nextStaleWorkspaceIds = nextStaleWorkspaceIdsAfterHydration($.model.staleWorkspaceIds, {
      hasFailure,
      wasRollback,
      workspaceId: workspace.id,
    });

    const arrived = (section: WorkspaceHydrationSection): boolean =>
      existing !== undefined &&
      sectionStatus(existing, section) !== "loaded" &&
      sectionStatus(merged, section) === "loaded";

    const draftPatch = buildHydratedWorkspaceDraftPatch($.model, {
      connectionsArrived: arrived("connections"),
      isTargetActive,
      loadedSections,
      merged,
      syncDrafts,
    });
    const effectiveDraft = draftPatch.composerDraft ?? $.model.composerDraft;
    const tiktokHydratedLoad = maybePrepareTikTokCreatorInfoForDraft(
      isTargetActive,
      $.model,
      merged,
      effectiveDraft,
    );

    // "Changes may not be saved" takes over from the toast of the change that failed.
    const isTakenOver =
      isTargetActive &&
      hasFailure &&
      failedSectionsOf(merged, $.model.snapshot.account.id).length > 0;

    const nextState = $.evolve({
      ...draftPatch,
      // The security page was hidden until now, so its fields still hold a blank configuration that
      // saving would write over the real one.
      ...(isTargetActive && arrived("enterprise") ? samlDraftsOf(merged) : {}),
      ...tiktokHydratedLoad.patch,
      dismissedToastIds: $.model.dismissedToastIds.filter(
        (id) => id !== loadFailureToastId(workspace.id),
      ),
      snapshot: {
        ...$.model.snapshot,
        workspaces: $.model.snapshot.workspaces.map((workspace) =>
          workspace.id === merged.id ? merged : workspace,
        ),
      },
      staleWorkspaceIds: nextStaleWorkspaceIds,
      ...(isTakenOver ? { toasts: $.model.toasts.filter(({ id }) => id !== rollbackToastId) } : {}),
    });

    return tiktokHydratedLoad.cmd !== null ? nextState.run(tiktokHydratedLoad.cmd) : nextState;
  },
};
