import type { MediaType, SocialPlatform } from "@peal/shared/Platforms";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import type { PlanTier } from "@peal/shared/Pricing";
import { extraSocialAccounts, monthlyPlanUsdCents, planRateCard } from "@peal/shared/Pricing";
import {
  cx,
  formatUsdCents,
  PealBadge,
  PealButton,
  PealCallout,
  PealCopyButton,
  PealInput,
  PealModal,
  PealPlatformAvatar,
  PealSegmented,
  PealSelect,
  socialPlatformMeta,
} from "@peal/ui/app";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { LinkedInLoginKind, OAuthProvidersStatus } from "../../api/PealBackendClient.ts";
import type { ApiKeyScopePreset } from "../../app/AppHelpers.ts";
import { allApiKeyScopes, isMemberRole } from "../../app/AppHelpers.ts";
import type { SampleTeamMember, SampleWorkspace } from "../../state/WorkspaceData.ts";
import { accountLimitOnPlan, activeConnections } from "../../state/WorkspaceData.ts";
import { allWebhookEvents, webhookEventGroups } from "../settings/WebhookEventCatalog.ts";
import { planDisplayName } from "../settings/WorkspaceSettingsViews.ts";
import { KeepAccountsModal } from "./KeepAccountsModal.ts";

export { allWebhookEvents, webhookEventGroups };

type ActiveModalKind =
  | "none"
  | "createWorkspace"
  | "clientConnectLink"
  | "addConnection"
  | "inviteMember"
  | "createApiKey"
  | "tokenReveal"
  | "registerOAuthApp"
  | "createWebhook"
  | "uploadMedia"
  | "deleteWorkspace"
  | "deleteAccount"
  | "cancelPlan"
  | "confirmCheckout"
  | "keepAccounts"
  | "withdrawContract"
  | "recoveryCodes"
  | "twoFactorSetup";

const isMediaTypeOption = (value: string): value is MediaType =>
  value === "video/mp4" ||
  value === "video/quicktime" ||
  value === "image/jpeg" ||
  value === "image/png" ||
  value === "image/webp" ||
  value === "application/pdf";

interface AppModalsOptions<M> {
  readonly accountEmail?: string;
  readonly activeModal: ActiveModalKind;
  readonly apiKeyName: string;
  readonly apiKeyPreset: ApiKeyScopePreset;
  readonly apiKeyScopes: readonly string[];
  readonly blueskyAppPassword?: string;
  readonly blueskyIdentifier?: string;
  readonly checkoutConfirmTier?: "pro" | "agency" | "scale";
  readonly checkoutTermsAccepted?: boolean;
  readonly copiedFieldId: string | null;
  readonly deleteAccountConfirm: string;
  readonly deleteAccountPassword?: string;
  readonly deleteWorkspacePhrase: string;
  readonly deleteWorkspaceSlugConfirm: string;
  readonly hostPrefix?: string;
  readonly inviteEmail: string;
  readonly inviteRole: SampleTeamMember["role"];
  readonly newWorkspaceName: string;
  readonly newWorkspaceSlug: string;
  readonly oauthAppName: string;
  readonly oauthProviders?: OAuthProvidersStatus | null;
  readonly oauthRedirectUri: string;
  readonly onChangeApiKeyName: (value: string) => M;
  readonly onChangeBlueskyAppPassword?: (value: string) => M;
  readonly onChangeBlueskyIdentifier?: (value: string) => M;
  readonly onChangeDeleteAccountConfirm: (value: string) => M;
  readonly onChangeDeleteAccountPassword?: (value: string) => M;
  readonly onChangeDeleteWorkspacePhrase: (value: string) => M;
  readonly onChangeDeleteWorkspaceSlug: (value: string) => M;
  readonly onChangeInviteEmail: (value: string) => M;
  readonly onChangeInviteRole: (role: SampleTeamMember["role"]) => M;
  readonly onChangeNewWorkspaceName: (value: string) => M;
  readonly onChangeNewWorkspaceSlug: (value: string) => M;
  readonly onChangeOAuthAppName: (value: string) => M;
  readonly onChangeOAuthRedirectUri: (value: string) => M;
  readonly onChangeTwoFactorSetupCode?: (value: string) => M;
  readonly onChangeUploadAltText: (value: string) => M;
  readonly onChangeUploadFilename: (value: string) => M;
  readonly onChangeUploadMediaType: (contentType: MediaType) => M;
  readonly onChangeWebhookUrl: (value: string) => M;
  readonly onChangeWithdrawEmail?: (value: string) => M;
  readonly onChangeWithdrawName?: (value: string) => M;
  readonly onClose: M;
  readonly keepAccountsTier?: PlanTier;
  readonly keptAccountIds?: readonly string[];
  readonly onChooseAccountsToKeep?: M;
  readonly onConfirmCancelPlan: M;
  readonly onConfirmCheckoutPlan?: M;
  readonly onConfirmKeptAccounts?: M;
  readonly onToggleCheckoutTermsAccepted?: M;
  readonly onToggleKeptAccount?: (connectionId: string) => M;
  readonly onConfirmDeleteAccount: M;
  readonly onConfirmDeleteWorkspace: M;
  readonly onConfirmTwoFactorSetup?: M;
  readonly onConfirmWithdrawContract?: M;
  readonly onConnectPlatform: (platform: SocialPlatform, loginKind?: LinkedInLoginKind) => M;
  readonly onCopyValue: (fieldId: string, label: string, value: string) => M;
  readonly onOpenClientConnectPreview: M;
  readonly onPickUploadFile?: M;
  readonly onResetClientConnectLink: M;
  readonly onSelectApiKeyPreset: (preset: ApiKeyScopePreset) => M;
  readonly onSubmitConnectBluesky?: M;
  readonly onSubmitCreateApiKey: M;
  readonly onSubmitCreateWebhook: M;
  readonly onSubmitCreateWorkspace: M;
  readonly onSubmitInviteMember: M;
  readonly onSubmitRegisterOAuthApp: M;
  readonly onSubmitUploadMedia: M;
  readonly onToggleApiKeyScope: (scope: string) => M;
  readonly onToggleWebhookEvent: (eventName: string) => M;
  readonly recoveryCodes: readonly string[];
  readonly revealTokenLabel: string;
  readonly revealTokenValue: string;
  readonly submitting?: boolean;
  readonly twoFactorSetupCode?: string;
  readonly twoFactorSetupError?: string | null;
  readonly twoFactorTotpUri?: string;
  readonly uploadAltText: string;
  readonly uploadFilename: string;
  readonly uploadMediaType: MediaType;
  readonly webhookEvents: readonly string[];
  readonly webhookUrl: string;
  readonly withdrawConsumerEmail?: string;
  readonly withdrawConsumerName?: string;
  readonly withdrawError?: string | null;
  readonly workspace: SampleWorkspace;
}

const presetDescriptions: readonly {
  readonly description: string;
  readonly id: ApiKeyScopePreset;
  readonly label: string;
}[] = [
  {
    description: "This API key will have full access to all workspace & ads-propose resources.",
    id: "all",
    label: "All",
  },
  {
    description: "This API key will have read-only access to posts, connections, and analytics.",
    id: "readOnly",
    label: "Read only",
  },
  {
    description: "Select exact workspace and ad scopes for this API key.",
    id: "restricted",
    label: "Restricted",
  },
];

const EMAIL_ADDRESS_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

const isValidHttpsUrl = (raw: string): boolean => {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return false;
  }

  const parsed = URL.parse(trimmed);

  return parsed !== null && parsed.protocol === "https:" && parsed.hostname.length > 0;
};

const isValidOAuthRedirect = (raw: string): boolean => {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return false;
  }

  const parsed = URL.parse(trimmed);
  if (parsed === null) {
    return false;
  }

  if (parsed.protocol === "https:") {
    return parsed.hostname.length > 0;
  }

  if (parsed.protocol === "http:") {
    const host = parsed.hostname.toLowerCase();

    return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  }

  return false;
};

const renderModalForm = <M, C extends View.Children<M, never>>(
  h: Html.H<M>,
  options: {
    readonly canSubmit: boolean;
    readonly children: C;
    readonly onSubmit: M;
  },
) =>
  h.form
    .class("space-y-4")
    .on("submit", () => (options.canSubmit ? options.onSubmit : undefined), {
      preventDefault: true,
    })
    .children(
      ...options.children,
      h.button.attrs({ "aria-hidden": "true", tabindex: "-1", type: "submit" }).class("sr-only"),
    );

const renderWebhookEventOption = <M>(
  h: Html.H<M>,
  options: {
    readonly checked: boolean;
    readonly eventType: string;
    readonly label: string;
    readonly onToggle: M;
  },
) =>
  h.button
    .key(`wh-evt-${options.eventType}`)
    .attrs({
      "aria-checked": options.checked ? "true" : "false",
      role: "checkbox",
      type: "button",
    })
    .class(
      cx(
        "flex w-full items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        options.checked
          ? "border-[#415eee]/60 bg-[#eef1fe]/60 text-foreground dark:border-[#6c83f3]/60 dark:bg-[#415eee]/15"
          : "border-border bg-card/70 text-foreground hover:border-gray-400 dark:hover:border-obsidian-500",
      ),
    )
    .on("click", options.onToggle)
    .children(
      h.span
        .class("min-w-0 flex-1")
        .children(
          h.span
            .class("block truncate text-xs font-medium text-foreground")
            .children(options.label),
          h.span
            .class("mt-0.5 block truncate font-mono text-[11px] text-muted-foreground")
            .children(options.eventType),
        ),
      h.span
        .attr("aria-hidden", "true")
        .class(
          cx(
            "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] font-semibold",
            options.checked
              ? "border-[#415eee] bg-[#415eee] text-white"
              : "border-border bg-background text-transparent",
          ),
        )
        .children("✓"),
    );

const renderCreateWebhookModal = <M>(h: Html.H<M>, options: AppModalsOptions<M>, busy: boolean) => {
  const trimmedUrl = options.webhookUrl.trim();
  const urlValid = isValidHttpsUrl(trimmedUrl);
  const selectedCanonicalCount = allWebhookEvents.filter((eventName) =>
    options.webhookEvents.includes(eventName),
  ).length;
  const canSubmit = !busy && urlValid && options.webhookEvents.length > 0;

  return PealModal(h, {
    children: [
      renderModalForm(h, {
        canSubmit,
        children: [
          PealInput(h, {
            error:
              options.webhookUrl.length > 0 && !urlValid
                ? "Enter a valid https:// endpoint URL."
                : null,
            hint: "Endpoint must use https://.",
            id: "modal-webhook-url",
            label: "Endpoint URL",
            onInput: options.onChangeWebhookUrl,
            placeholder: "https://hooks.company.example/peal-events",
            type: "url",
            value: options.webhookUrl,
          }),
          h.div.class("space-y-3").children(
            h.div
              .class("flex items-center justify-between gap-2")
              .children(
                h.span
                  .class("block text-[13px] font-medium text-gray-700 dark:text-obsidian-200")
                  .children("Events"),
                h.span
                  .class("text-xs tabular-nums text-muted-foreground")
                  .children(
                    `${String(selectedCanonicalCount)} of ${String(allWebhookEvents.length)} selected`,
                  ),
              ),
            options.webhookEvents.length === 0 &&
              h.p
                .attr("role", "alert")
                .class("text-xs text-red-600 dark:text-red-400")
                .children("Select at least one event."),
            h.div.class("space-y-3.5").children(
              webhookEventGroups.map((group) =>
                h.div
                  .key(`wh-group-${group.id}`)
                  .class("space-y-1.5")
                  .children(
                    h.p.class("text-xs font-medium text-muted-foreground").children(group.label),
                    h.div.class("grid grid-cols-1 gap-1.5 sm:grid-cols-2").children(
                      group.events.map(({ eventType, label }) =>
                        renderWebhookEventOption(h, {
                          checked: options.webhookEvents.includes(eventType),
                          eventType,
                          label,
                          onToggle: options.onToggleWebhookEvent(eventType),
                        }),
                      ),
                    ),
                  ),
              ),
            ),
          ),
        ],
        onSubmit: options.onSubmitCreateWebhook,
      }),
    ],
    description: "Receives signed Standard Webhooks payloads verified with HMAC-SHA256.",
    footer: [
      PealButton(h, {
        children: ["Cancel"],
        disabled: busy,
        onPress: options.onClose,
        size: "sm",
        variant: "secondary",
      }),
      PealButton(h, {
        children: [busy ? "Creating…" : "Create webhook"],
        disabled: !canSubmit,
        onPress: options.onSubmitCreateWebhook,
        size: "sm",
        variant: "primary",
      }),
    ],
    onClose: options.onClose,
    open: true,
    size: "lg",
    submitting: busy,
    title: "Create webhook",
  });
};

/** Renders the active centered minimalist modal for creation, sharing, reveals, and destructive guards. */
export const AppModals = <M>(h: Html.H<M>, options: AppModalsOptions<M>) => {
  const { activeModal, workspace } = options;
  const hostPrefix = options.hostPrefix ?? "app.peal.social/";
  const busy = options.submitting === true;

  if (activeModal === "none") {
    return null;
  }

  if (activeModal === "createWorkspace") {
    const nameValid = options.newWorkspaceName.trim().length > 0;
    const canSubmit = !busy && nameValid;

    return PealModal(h, {
      children: [
        renderModalForm(h, {
          canSubmit,
          children: [
            PealInput(h, {
              error:
                options.newWorkspaceName.length > 0 && !nameValid
                  ? "Enter a workspace name."
                  : null,
              id: "modal-ws-name",
              label: "Workspace name",
              onInput: options.onChangeNewWorkspaceName,
              placeholder: "Acme Studio",
              value: options.newWorkspaceName,
            }),
            h.div.class("space-y-1.5").children(
              h.label
                .attr("for", "modal-ws-slug")
                .class("block text-[13px] font-medium text-gray-700 dark:text-obsidian-200")
                .children("Workspace URL"),
              h.div
                .class(
                  "flex min-h-10 overflow-hidden rounded-xl border border-border bg-card shadow-xs focus-within:border-blue-400 focus-within:ring-[3px] focus-within:ring-blue-500/15",
                )
                .children(
                  h.span
                    .class(
                      "inline-flex max-w-[45%] items-center truncate border-r border-border bg-sidebar px-3 font-mono text-xs text-muted-foreground select-none",
                    )
                    .children(hostPrefix),
                  h.input
                    .attrs({ id: "modal-ws-slug", placeholder: "acme-studio", type: "text" })
                    .class(
                      "h-8.5 min-w-0 flex-1 bg-transparent px-3 font-mono text-xs text-foreground focus:outline-none",
                    )
                    .value(options.newWorkspaceSlug)
                    .on("input", ({ value }) => options.onChangeNewWorkspaceSlug(value)),
                ),
            ),
          ],
          onSubmit: options.onSubmitCreateWorkspace,
        }),
      ],
      description:
        "Each workspace has isolated connections, publishing calendar, analytics, and team roles.",
      footer: [
        PealButton(h, {
          children: ["Cancel"],
          disabled: busy,
          onPress: options.onClose,
          size: "sm",
          variant: "secondary",
        }),
        PealButton(h, {
          children: [busy ? "Creating…" : "Create workspace"],
          disabled: !canSubmit,
          onPress: options.onSubmitCreateWorkspace,
          size: "sm",
          variant: "primary",
        }),
      ],
      onClose: options.onClose,
      open: true,
      submitting: busy,
      title: "Create a new workspace",
    });
  }

  if (activeModal === "clientConnectLink") {
    const hasLink = workspace.clientConnectLink.trim().length > 0;

    return PealModal(h, {
      children: [
        h.div.class("space-y-1.5").children(
          h.label
            .attr("for", "modal-connect-link-url")
            .class("block text-[13px] font-medium text-gray-700 dark:text-obsidian-200")
            .children("Client connect URL"),
          h.div
            .class(
              "flex min-h-10 items-center gap-1.5 rounded-xl border border-border bg-gray-50/70 py-1 pr-1 pl-3.5 focus-within:border-blue-400 focus-within:ring-[3px] focus-within:ring-blue-500/15 dark:bg-obsidian-950/60",
            )
            .children(
              h.input
                .attrs({
                  id: "modal-connect-link-url",
                  placeholder: "Select Generate link to create one",
                  readonly: "",
                  type: "text",
                })
                .class(
                  "min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground placeholder:text-muted-foreground focus:outline-none",
                )
                .value(workspace.clientConnectLink),
              hasLink &&
                PealCopyButton(h, {
                  ariaLabel: "Copy client connect URL",
                  copied: options.copiedFieldId === "client-connect-link",
                  label: "Copy",
                  onCopy: options.onCopyValue(
                    "client-connect-link",
                    "Client connect link",
                    workspace.clientConnectLink,
                  ),
                }),
            ),
        ),
        h.p
          .class("text-xs leading-relaxed text-muted-foreground")
          .children(
            "Anyone with this link can authorize official OAuth connections into this workspace without creating a Peal account.",
          ),
      ],
      description: `Clients open this link to connect accounts to ${workspace.name}. They don't need a Peal login.`,
      footer: [
        PealButton(h, {
          children: [hasLink ? "Reset link" : "Generate link"],
          disabled: busy,
          focusableWhenDisabled: true,
          onPress: options.onResetClientConnectLink,
          size: "sm",
          variant: hasLink ? "ghost" : "primary",
        }),
        PealButton(h, {
          children: ["Preview page"],
          disabled: !hasLink,
          onPress: options.onOpenClientConnectPreview,
          size: "sm",
          variant: "secondary",
        }),
        PealButton(h, {
          children: ["Done"],
          onPress: options.onClose,
          size: "sm",
          variant: hasLink ? "primary" : "secondary",
        }),
      ],
      onClose: options.onClose,
      open: true,
      submitting: busy,
      title: "Client connect link",
    });
  }

  if (activeModal === "addConnection") {
    const providers = options.oauthProviders?.social;
    const canConnectBsky =
      (options.blueskyIdentifier ?? "").trim().length > 0 &&
      (options.blueskyAppPassword ?? "").trim().length > 0;

    interface ModalConnectionOption {
      readonly configured: boolean;
      readonly key: string;
      readonly label: string;
      readonly loginKind?: LinkedInLoginKind;
      readonly platform: SocialPlatform;
      readonly subtitle: string;
    }

    const connectionOptions: ModalConnectionOption[] = [];
    for (const platform of allSocialPlatforms) {
      if (platform === "linkedin") {
        const linkedinInfo = providers?.linkedin;
        const profileConfigured =
          linkedinInfo !== undefined
            ? (linkedinInfo.profileConfigured ?? linkedinInfo.configured)
            : true;
        const pagesConfigured =
          linkedinInfo !== undefined
            ? (linkedinInfo.pagesConfigured ?? linkedinInfo.configured)
            : true;

        connectionOptions.push(
          {
            configured: profileConfigured,
            key: "modal-conn-linkedin-profile",
            label: "LinkedIn Profile",
            loginKind: "linkedinProfile",
            platform: "linkedin",
            subtitle: profileConfigured ? "Personal profile · OAuth" : "Not configured on server",
          },
          {
            configured: pagesConfigured,
            key: "modal-conn-linkedin-page",
            label: "LinkedIn Company Page",
            loginKind: "linkedinPage",
            platform: "linkedin",
            subtitle: pagesConfigured ? "Organization page · OAuth" : "Not configured on server",
          },
        );
      } else {
        const meta = socialPlatformMeta[platform];
        const providerInfo = providers?.[platform];
        const configured = providerInfo !== undefined ? providerInfo.configured : true;
        let subtitle = "Official OAuth";
        if (!configured) {
          subtitle = "Not configured on server";
        } else if (platform === "bluesky") {
          subtitle = "App Password / OAuth";
        }

        connectionOptions.push({
          configured,
          key: `modal-conn-${platform}`,
          label: platform === "tiktok" && configured ? "Continue with TikTok" : meta.label,
          platform,
          subtitle,
        });
      }
    }

    const plan = planRateCard[options.workspace.planTier];
    const nextAccountCostsExtra =
      extraSocialAccounts(
        options.workspace.planTier,
        activeConnections(options.workspace).length + 1,
      ) > 0;

    return PealModal(h, {
      children: [
        nextAccountCostsExtra &&
          PealCallout(h, {
            body: `Your plan includes ${String(plan.includedSocialAccounts ?? 0)}. You're only charged for the days a new account is connected.`,
            key: "extra-account-price",
            title: `Each new account adds ${formatUsdCents(plan.extraSocialAccountUsdCents ?? 0)} a month (+ applicable tax)`,
          }),
        h.div.class("grid grid-cols-1 gap-2 sm:grid-cols-2").children(
          connectionOptions.map((option) => {
            const buttonBase = h.button
              .key(option.key)
              .attrs(
                option.configured
                  ? { type: "button" }
                  : { "aria-disabled": "true", disabled: "", type: "button" },
              )
              .class(
                option.configured
                  ? "flex items-center gap-2.5 rounded-xl border border-border bg-card px-3 py-2.5 text-left transition-colors hover:border-gray-400 hover:bg-background dark:hover:border-obsidian-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                  : "flex items-center gap-2.5 rounded-xl border border-border bg-card/60 px-3 py-2.5 text-left opacity-60 cursor-not-allowed",
              );

            const button = option.configured
              ? buttonBase.on("click", options.onConnectPlatform(option.platform, option.loginKind))
              : buttonBase;

            return button.children(
              PealPlatformAvatar(h, { platform: option.platform }),
              h.div
                .class("min-w-0")
                .children(
                  h.p.class("truncate text-xs font-medium text-foreground").children(option.label),
                  h.p.class("truncate text-[11px] text-muted-foreground").children(option.subtitle),
                ),
            );
          }),
        ),
        options.onChangeBlueskyIdentifier !== undefined &&
          options.onChangeBlueskyAppPassword !== undefined &&
          options.onSubmitConnectBluesky !== undefined &&
          renderModalForm(h, {
            canSubmit: !busy && canConnectBsky,
            children: [
              h.div.class("space-y-3 border-t border-border pt-4").children(
                h.div.class("space-y-1").children(
                  h.p
                    .class("text-xs font-medium text-foreground")
                    .children("Connect Bluesky with an App Password"),
                  h.p.class("text-[11px] text-muted-foreground").children(
                    "Create a dedicated App Password in ",
                    h.a
                      .attrs({
                        "aria-describedby": "modal-add-conn-new-tab",
                        href: "https://bsky.app/settings/app-passwords",
                        rel: "noopener noreferrer",
                        target: "_blank",
                      })
                      .class("underline hover:text-foreground")
                      .children("Bluesky Settings"),
                    ". Never enter your main Bluesky account password.",
                  ),
                ),
                h.div.class("grid grid-cols-1 gap-2 sm:grid-cols-2").children(
                  PealInput(h, {
                    id: "modal-bsky-handle",
                    label: "Handle or DID",
                    onInput: options.onChangeBlueskyIdentifier,
                    placeholder: "studio.bsky.social",
                    value: options.blueskyIdentifier ?? "",
                  }),
                  PealInput(h, {
                    autocomplete: "off",
                    id: "modal-bsky-password",
                    label: "App Password",
                    onInput: options.onChangeBlueskyAppPassword,
                    placeholder: "xxxx-xxxx-xxxx-xxxx",
                    type: "password",
                    value: options.blueskyAppPassword ?? "",
                  }),
                ),
                h.div.class("flex justify-end").children(
                  PealButton(h, {
                    children: [busy ? "Connecting…" : "Connect Bluesky"],
                    disabled: busy || !canConnectBsky,
                    onPress: options.onSubmitConnectBluesky,
                    size: "sm",
                    variant: "primary",
                  }),
                ),
              ),
            ],
            onSubmit: options.onSubmitConnectBluesky,
          }),
        h.p.class("text-xs text-muted-foreground").children(
          "Peal uses official OAuth 2.0 / PKCE flows (and ATProto App Passwords for Bluesky) and never stores social account passwords. Connecting YouTube is subject to the ",
          h.a
            .attrs({
              "aria-describedby": "modal-add-conn-new-tab",
              href: "https://www.youtube.com/t/terms",
              rel: "noopener noreferrer",
              target: "_blank",
            })
            .class("underline hover:text-foreground")
            .children("YouTube Terms of Service"),
          " and ",
          h.a
            .attrs({
              "aria-describedby": "modal-add-conn-new-tab",
              href: "https://policies.google.com/privacy",
              rel: "noopener noreferrer",
              target: "_blank",
            })
            .class("underline hover:text-foreground")
            .children("Google Privacy Policy"),
          "; revoke Google access anytime in ",
          h.a
            .attrs({
              "aria-describedby": "modal-add-conn-new-tab",
              href: "https://myaccount.google.com/permissions",
              rel: "noopener noreferrer",
              target: "_blank",
            })
            .class("underline hover:text-foreground")
            .children("Google Account Security Settings"),
          ".",
          h.span
            .attr("id", "modal-add-conn-new-tab")
            .class("sr-only")
            .children(" (opens in new tab)"),
        ),
      ],
      description: "Choose a platform to authorize for this workspace.",
      footer: [
        PealButton(h, {
          children: ["Cancel"],
          disabled: busy,
          onPress: options.onClose,
          size: "sm",
          variant: "secondary",
        }),
      ],
      onClose: options.onClose,
      open: true,
      size: "md",
      submitting: busy,
      title: "Add connection",
    });
  }

  if (activeModal === "inviteMember") {
    const emailValid = EMAIL_ADDRESS_RE.test(options.inviteEmail.trim());
    const canSubmit = !busy && emailValid;

    return PealModal(h, {
      children: [
        renderModalForm(h, {
          canSubmit,
          children: [
            PealInput(h, {
              error:
                options.inviteEmail.length > 0 && !emailValid
                  ? "Enter a valid email address."
                  : null,
              id: "modal-invite-email",
              label: "Email address",
              onInput: options.onChangeInviteEmail,
              placeholder: "teammate@company.example",
              type: "email",
              value: options.inviteEmail,
            }),
            PealSelect(h, {
              id: "modal-invite-role",
              label: "Role",
              onChange: (value) =>
                options.onChangeInviteRole(isMemberRole(value) ? value : "editor"),
              options: [
                { label: "Editor: draft, schedule, and publish", value: "editor" },
                { label: "Approver: review and approve posts", value: "approver" },
                { label: "Owner: full access and ad approvals", value: "owner" },
              ],
              value: options.inviteRole,
            }),
            h.p
              .class("text-xs text-muted-foreground")
              .children("Every plan includes unlimited seats. Invitations expire after 14 days."),
          ],
          onSubmit: options.onSubmitInviteMember,
        }),
      ],
      description: `Invite teammates to ${workspace.name}.`,
      footer: [
        PealButton(h, {
          children: ["Cancel"],
          disabled: busy,
          onPress: options.onClose,
          size: "sm",
          variant: "secondary",
        }),
        PealButton(h, {
          children: [busy ? "Sending…" : "Send invitation"],
          disabled: !canSubmit,
          onPress: options.onSubmitInviteMember,
          size: "sm",
          variant: "primary",
        }),
      ],
      onClose: options.onClose,
      open: true,
      submitting: busy,
      title: "Invite member",
    });
  }

  if (activeModal === "createApiKey") {
    const nameValid = options.apiKeyName.trim().length >= 2;
    const hasScope = options.apiKeyScopes.length > 0;
    const canSubmit = !busy && nameValid && hasScope;

    return PealModal(h, {
      children: [
        renderModalForm(h, {
          canSubmit,
          children: [
            PealInput(h, {
              error:
                options.apiKeyName.length > 0 && !nameValid ? "Enter at least 2 characters." : null,
              id: "modal-api-key-name",
              label: "Name",
              onInput: options.onChangeApiKeyName,
              placeholder: "Production CI Publisher",
              value: options.apiKeyName,
            }),
            h.div.class("space-y-2").children(
              h.span
                .class("block text-[13px] font-medium text-gray-700 dark:text-obsidian-200")
                .children("Permissions"),
              h.div.children(
                PealSegmented(h, {
                  ariaLabel: "API key permission preset",
                  items: presetDescriptions.map((preset) => ({
                    children: [preset.label],
                    id: preset.id,
                  })),
                  onSelect: options.onSelectApiKeyPreset,
                  size: "md",
                  value: options.apiKeyPreset,
                }),
              ),
              h.p
                .class("text-xs text-muted-foreground")
                .children(
                  presetDescriptions.find((p) => p.id === options.apiKeyPreset)?.description ?? "",
                ),
            ),
            options.apiKeyPreset === "restricted" &&
              h.div.class("space-y-1.5").children(
                h.span
                  .class("block text-[13px] font-medium text-gray-700 dark:text-obsidian-200")
                  .children("Scopes"),
                h.div.class("flex flex-wrap gap-1.5").children(
                  allApiKeyScopes.map((scope) => {
                    const selected = options.apiKeyScopes.includes(scope);

                    return h.button
                      .key(`scope-toggle-${scope}`)
                      .attrs({ "aria-pressed": selected ? "true" : "false", type: "button" })
                      .class(
                        cx(
                          "cursor-pointer rounded-full border px-3 py-1 font-mono text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          selected
                            ? "border-blue-500 bg-blue-50 text-blue-600 dark:border-blue-400 dark:bg-blue-500/20 dark:text-blue-200"
                            : "border-border bg-card text-muted-foreground hover:text-foreground",
                        ),
                      )
                      .on("click", options.onToggleApiKeyScope(scope))
                      .children(scope);
                  }),
                ),
                !hasScope &&
                  h.p
                    .attr("role", "alert")
                    .class("text-xs text-red-600 dark:text-red-400")
                    .children("Select at least one scope."),
              ),
            h.p
              .class("text-xs text-muted-foreground")
              .children("Ad approvals always require an authenticated human owner session."),
          ],
          onSubmit: options.onSubmitCreateApiKey,
        }),
      ],
      description: "Create a scoped PEAL_API_KEY for the SDK, CLI, or MCP server.",
      footer: [
        PealButton(h, {
          children: ["Cancel"],
          disabled: busy,
          onPress: options.onClose,
          size: "sm",
          variant: "secondary",
        }),
        PealButton(h, {
          children: [busy ? "Creating…" : "Create API key"],
          disabled: !canSubmit,
          onPress: options.onSubmitCreateApiKey,
          size: "sm",
          variant: "primary",
        }),
      ],
      onClose: options.onClose,
      open: true,
      size: "md",
      submitting: busy,
      title: "Create API key",
    });
  }

  if (activeModal === "tokenReveal") {
    return PealModal(h, {
      children: [
        h.div.class("space-y-1.5").children(
          h.label
            .attr("for", "modal-reveal-secret")
            .class("block text-[13px] font-medium text-gray-700 dark:text-obsidian-200")
            .children(options.revealTokenLabel),
          h.div
            .class(
              "flex min-h-10 items-center gap-1.5 rounded-xl border border-border bg-gray-50/70 py-1 pr-1 pl-3.5 focus-within:border-blue-400 focus-within:ring-[3px] focus-within:ring-blue-500/15 dark:bg-obsidian-950/60",
            )
            .children(
              h.input
                .attrs({ id: "modal-reveal-secret", readonly: "", type: "text" })
                .class(
                  "min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground focus:outline-none",
                )
                .value(options.revealTokenValue),
              PealCopyButton(h, {
                ariaLabel: `Copy ${options.revealTokenLabel}`,
                copied: options.copiedFieldId === "reveal-secret",
                label: "Copy",
                onCopy: options.onCopyValue(
                  "reveal-secret",
                  options.revealTokenLabel,
                  options.revealTokenValue,
                ),
              }),
            ),
        ),
        h.p
          .class("text-xs leading-relaxed text-amber-700 dark:text-amber-400")
          .children("Copy this secret now. For your security, it will not be shown again."),
      ],
      description: "Store this token securely in your environment or secrets manager.",
      footer: [
        PealButton(h, {
          children: ["Done"],
          onPress: options.onClose,
          size: "sm",
          variant: "primary",
        }),
      ],
      dismissOnEscape: false,
      dismissOnOutsidePress: false,
      onClose: options.onClose,
      open: true,
      title: `${options.revealTokenLabel} created`,
    });
  }

  if (activeModal === "registerOAuthApp") {
    const nameValid = options.oauthAppName.trim().length >= 2;
    const redirectValid = isValidOAuthRedirect(options.oauthRedirectUri);
    const canSubmit = !busy && nameValid && redirectValid;

    return PealModal(h, {
      children: [
        renderModalForm(h, {
          canSubmit,
          children: [
            PealInput(h, {
              error:
                options.oauthAppName.length > 0 && !nameValid
                  ? "Enter at least 2 characters."
                  : null,
              id: "modal-oauth-name",
              label: "Application name",
              onInput: options.onChangeOAuthAppName,
              placeholder: "Internal Editorial Bot",
              value: options.oauthAppName,
            }),
            PealInput(h, {
              error:
                options.oauthRedirectUri.length > 0 && !redirectValid
                  ? "Use an https:// URL (or http://localhost for local development)."
                  : null,
              hint: "Must use https:// (or http://localhost for development).",
              id: "modal-oauth-redirect",
              label: "Redirect URI",
              onInput: options.onChangeOAuthRedirectUri,
              placeholder: "https://cms.company.example/oauth/callback",
              type: "url",
              value: options.oauthRedirectUri,
            }),
            h.p
              .class("text-xs text-muted-foreground")
              .children("PKCE S256 is enforced on all OAuth 2.1 authorization code exchanges."),
          ],
          onSubmit: options.onSubmitRegisterOAuthApp,
        }),
      ],
      description: "Register an OAuth 2.1 PKCE application for delegated workspace access.",
      footer: [
        PealButton(h, {
          children: ["Cancel"],
          disabled: busy,
          onPress: options.onClose,
          size: "sm",
          variant: "secondary",
        }),
        PealButton(h, {
          children: [busy ? "Registering…" : "Register app"],
          disabled: !canSubmit,
          onPress: options.onSubmitRegisterOAuthApp,
          size: "sm",
          variant: "primary",
        }),
      ],
      onClose: options.onClose,
      open: true,
      submitting: busy,
      title: "Register OAuth application",
    });
  }

  if (activeModal === "createWebhook") {
    return renderCreateWebhookModal(h, options, busy);
  }

  if (activeModal === "uploadMedia") {
    const filenameValid = options.uploadFilename.trim().length > 0;
    const canSubmit = !busy && filenameValid;

    return PealModal(h, {
      children: [
        renderModalForm(h, {
          canSubmit,
          children: [
            h.div.class("space-y-1.5").children(
              h.label
                .attr("for", "modal-upload-file")
                .class("block text-[13px] font-medium text-gray-700 dark:text-obsidian-200")
                .children("Choose a file"),
              h.input
                .attr("id", "modal-upload-file")
                .attr("type", "file")
                .attr("accept", "image/*,video/mp4,video/quicktime,application/pdf")
                .class(
                  "block w-full cursor-pointer rounded-xl border border-dashed border-gray-300 bg-gray-50 p-3 text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-obsidian-600 dark:bg-obsidian-800 file:mr-3 file:rounded-full file:border-0 file:bg-gray-900 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-white dark:file:bg-obsidian-50 dark:file:text-obsidian-800",
                )
                .on("change", () => options.onPickUploadFile ?? options.onSubmitUploadMedia),
            ),
            PealInput(h, {
              error:
                options.uploadFilename.length > 0 && !filenameValid ? "Enter a filename." : null,
              id: "modal-upload-filename",
              label: "Filename",
              onInput: options.onChangeUploadFilename,
              placeholder: "q1-launch-teaser.mp4",
              value: options.uploadFilename,
            }),
            PealSelect(h, {
              id: "modal-upload-type",
              label: "Media type",
              onChange: (value) =>
                options.onChangeUploadMediaType(isMediaTypeOption(value) ? value : "image/jpeg"),
              options: [
                { label: "MP4 video", value: "video/mp4" },
                { label: "QuickTime video (.mov)", value: "video/quicktime" },
                { label: "JPEG image", value: "image/jpeg" },
                { label: "PNG image", value: "image/png" },
                { label: "WebP image", value: "image/webp" },
                { label: "PDF document", value: "application/pdf" },
              ],
              value: options.uploadMediaType,
            }),
            PealInput(h, {
              id: "modal-upload-alt",
              label: "Alt text",
              onInput: options.onChangeUploadAltText,
              placeholder: "Describe the asset for accessibility…",
              value: options.uploadAltText,
            }),
          ],
          onSubmit: options.onSubmitUploadMedia,
        }),
      ],
      description: "Peal keeps the original file and never re-compresses it.",
      footer: [
        PealButton(h, {
          children: ["Cancel"],
          disabled: busy,
          onPress: options.onClose,
          size: "sm",
          variant: "secondary",
        }),
        PealButton(h, {
          children: [busy ? "Uploading…" : "Upload media"],
          disabled: !canSubmit,
          onPress: options.onSubmitUploadMedia,
          size: "sm",
          variant: "primary",
        }),
      ],
      onClose: options.onClose,
      open: true,
      submitting: busy,
      title: "Upload media",
    });
  }

  if (activeModal === "deleteWorkspace") {
    const slugMatches = options.deleteWorkspaceSlugConfirm.trim() === workspace.slug;
    const phraseMatches =
      options.deleteWorkspacePhrase.trim().toLowerCase() === "confirm delete workspace";
    const canConfirm = !busy && slugMatches && phraseMatches;
    const hasPaidPlan = workspace.planTier !== "free" && workspace.planTier !== "selfHosted";
    const activePlanName = planDisplayName[workspace.planTier];

    return PealModal(h, {
      children: [
        renderModalForm(h, {
          canSubmit: canConfirm,
          children: [
            hasPaidPlan &&
              PealCallout(h, {
                body: `Deleting this workspace immediately cancels its ${activePlanName} subscription without waiting for the end of the billing period and without a refund for unused time. To withdraw within 14 days for a full refund, use Settings > Billing first.`,
                key: "delete-workspace-paid-plan-warning",
                title: `Active ${activePlanName} subscription ends immediately without refund`,
              }),
            h.div
              .class("flex items-center gap-3 rounded-xl border border-border bg-card p-3")
              .children(
                h.span
                  .class(
                    cx(
                      "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-semibold text-white",
                      workspace.logoColor,
                    ),
                  )
                  .children(workspace.logoInitials),
                h.div
                  .class("min-w-0")
                  .children(
                    h.p
                      .class("truncate text-[13px] font-semibold text-foreground")
                      .children(workspace.name),
                    h.p
                      .class("truncate font-mono text-xs text-muted-foreground")
                      .children(`/${workspace.slug}`),
                  ),
              ),
            PealInput(h, {
              error:
                options.deleteWorkspaceSlugConfirm.length > 0 && !slugMatches
                  ? `Type "${workspace.slug}" exactly to match.`
                  : null,
              id: "modal-delete-ws-slug",
              label: `Enter workspace slug "${workspace.slug}" to continue`,
              onInput: options.onChangeDeleteWorkspaceSlug,
              placeholder: workspace.slug,
              value: options.deleteWorkspaceSlugConfirm,
            }),
            PealInput(h, {
              error:
                options.deleteWorkspacePhrase.length > 0 && !phraseMatches
                  ? 'Type "confirm delete workspace" to verify.'
                  : null,
              id: "modal-delete-ws-phrase",
              label: 'Type "confirm delete workspace" to verify',
              onInput: options.onChangeDeleteWorkspacePhrase,
              placeholder: "confirm delete workspace",
              value: options.deleteWorkspacePhrase,
            }),
          ],
          onSubmit: options.onConfirmDeleteWorkspace,
        }),
      ],
      description:
        "Permanently deletes scheduled posts, OAuth tokens, analytics, ad audit history, and local cache. This cannot be undone.",
      footer: [
        PealButton(h, {
          children: ["Cancel"],
          disabled: busy,
          onPress: options.onClose,
          size: "sm",
          variant: "secondary",
        }),
        PealButton(h, {
          children: [busy ? "Deleting…" : "Delete"],
          disabled: !canConfirm,
          onPress: options.onConfirmDeleteWorkspace,
          size: "sm",
          variant: "dangerSolid",
        }),
      ],
      onClose: options.onClose,
      open: true,
      submitting: busy,
      title: "Delete workspace",
    });
  }

  if (activeModal === "deleteAccount") {
    const phraseMatches = options.deleteAccountConfirm.trim().toLowerCase() === "delete my account";
    const canConfirm = !busy && phraseMatches;

    return PealModal(h, {
      children: [
        renderModalForm(h, {
          canSubmit: canConfirm,
          children: [
            PealInput(h, {
              error:
                options.deleteAccountConfirm.length > 0 && !phraseMatches
                  ? 'Type "delete my account" to confirm.'
                  : null,
              id: "modal-delete-acct-phrase",
              label: 'Type "delete my account" to confirm',
              onInput: options.onChangeDeleteAccountConfirm,
              placeholder: "delete my account",
              value: options.deleteAccountConfirm,
            }),
            options.onChangeDeleteAccountPassword !== undefined &&
              h.div.class("space-y-1.5").children(
                h.label
                  .attr("for", "modal-delete-acct-password")
                  .class("block text-[13px] font-medium text-gray-700 dark:text-obsidian-200")
                  .children("Current password (required for password-based accounts)"),
                h.input
                  .attrs({
                    autocomplete: "current-password",
                    id: "modal-delete-acct-password",
                    placeholder: "••••••••••••",
                    type: "password",
                  })
                  .class(
                    "h-10 w-full rounded-xl border border-gray-200 bg-white px-3.5 text-sm text-gray-950 shadow-xs transition-[border-color,box-shadow] duration-150 placeholder:text-gray-500 focus:border-blue-400 focus:outline-none focus:ring-[3px] focus:ring-blue-500/15 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-white dark:placeholder:text-obsidian-400",
                  )
                  .value(options.deleteAccountPassword ?? "")
                  .on("input", ({ value }) => options.onChangeDeleteAccountPassword?.(value)),
              ),
          ],
          onSubmit: options.onConfirmDeleteAccount,
        }),
      ],
      description:
        "Permanently removes your profile, sign-in methods and sessions. If you are the only owner of a workspace, delete that workspace or make another member an owner first.",
      footer: [
        PealButton(h, {
          children: ["Cancel"],
          disabled: busy,
          onPress: options.onClose,
          size: "sm",
          variant: "secondary",
        }),
        PealButton(h, {
          children: [busy ? "Deleting…" : "Delete"],
          disabled: !canConfirm,
          onPress: options.onConfirmDeleteAccount,
          size: "sm",
          variant: "dangerSolid",
        }),
      ],
      onClose: options.onClose,
      open: true,
      submitting: busy,
      title: "Delete account",
    });
  }

  if (
    activeModal === "keepAccounts" &&
    options.onConfirmKeptAccounts !== undefined &&
    options.onToggleKeptAccount !== undefined
  ) {
    const tier = options.keepAccountsTier ?? "free";

    return KeepAccountsModal(h, {
      keptAccountIds: options.keptAccountIds ?? [],
      onClose: options.onClose,
      onConfirm: options.onConfirmKeptAccounts,
      onToggle: options.onToggleKeptAccount,
      planName: planDisplayName[tier],
      submitting: busy,
      tier,
      workspace,
    });
  }

  if (activeModal === "confirmCheckout") {
    const tier = options.checkoutConfirmTier ?? "pro";
    const planName = planDisplayName[tier];
    const ent = planRateCard[tier];
    const connectedCount = activeConnections(workspace).length;
    const extraCount = extraSocialAccounts(tier, connectedCount);
    const totalMonthlyCents = monthlyPlanUsdCents(tier, connectedCount);
    const accepted = options.checkoutTermsAccepted === true;
    const canContinue = !busy && accepted;
    const checkboxButton = h.button
      .attrs({
        "aria-checked": accepted ? "true" : "false",
        "aria-label": "I accept Peal's Terms of Service and acknowledge the Privacy Policy",
        "data-slot": "checkbox",
        id: "modal-checkout-terms",
        role: "checkbox",
        type: "button",
      })
      .class(
        cx(
          "mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
          accepted
            ? "border-[#415eee] bg-[#415eee] text-white"
            : "border-border bg-background text-transparent",
        ),
      );

    return PealModal(h, {
      children: [
        h.div
          .class(
            "space-y-2 rounded-xl border border-border bg-gray-50/70 px-4 py-3 text-xs leading-relaxed text-muted-foreground dark:bg-obsidian-800/80",
          )
          .children(
            h.div
              .class("flex items-baseline justify-between gap-3")
              .children(
                h.span
                  .class("text-[13px] font-semibold text-foreground")
                  .children(`${planName} plan`),
                h.span
                  .class("font-mono text-[13px] font-semibold tabular-nums text-foreground")
                  .children(`${formatUsdCents(totalMonthlyCents)}/month USD`),
              ),
            extraCount > 0 &&
              ent.extraSocialAccountUsdCents !== null &&
              h.p.children(
                `Includes ${String(ent.includedSocialAccounts ?? 0)} social accounts (${formatUsdCents(ent.monthlyPriceUsdCents)}/mo) plus ${String(extraCount)} extra at ${formatUsdCents(ent.extraSocialAccountUsdCents)}/mo each.`,
              ),
            h.p.children(
              "Plus applicable tax. Sold through Link, LLC (a Stripe company) as merchant of record — checkout shows the final total including tax before you pay.",
            ),
            h.p.children(
              "Monthly auto-renewal with no fixed term. Cancel anytime online in Settings → Billing (stops renewal at period end).",
            ),
            h.p.children(
              "14-day consumer right of withdrawal: consumers can withdraw within 14 days of subscribing for an immediate end and full refund with no fee (French Consumer Code, Art. L221-18). Using Peal during those 14 days does not waive this right.",
            ),
          ),
        h.div
          .class(
            "flex items-start gap-2.5 rounded-xl border border-border bg-card p-3 text-xs leading-relaxed text-foreground",
          )
          .children(
            (options.onToggleCheckoutTermsAccepted !== undefined
              ? checkboxButton.on("click", options.onToggleCheckoutTermsAccepted)
              : checkboxButton
            ).children("✓"),
            h.div.class("min-w-0").children(
              h.label
                .attr("for", "modal-checkout-terms")
                .class("cursor-pointer select-none")
                .children("I accept Peal's "),
              h.a
                .attrs({
                  "aria-describedby": "modal-checkout-new-tab",
                  href: "https://peal.social/legal/terms-of-service",
                  rel: "noopener noreferrer",
                  target: "_blank",
                })
                .class(
                  "font-medium underline underline-offset-2 transition-colors hover:text-[#415eee] dark:hover:text-blue-300",
                )
                .children("Terms of Service"),
              h.label
                .attr("for", "modal-checkout-terms")
                .class("cursor-pointer select-none")
                .children(" and acknowledge the "),
              h.a
                .attrs({
                  "aria-describedby": "modal-checkout-new-tab",
                  href: "https://peal.social/legal/privacy-policy",
                  rel: "noopener noreferrer",
                  target: "_blank",
                })
                .class(
                  "font-medium underline underline-offset-2 transition-colors hover:text-[#415eee] dark:hover:text-blue-300",
                )
                .children("Privacy Policy"),
              h.label
                .attr("for", "modal-checkout-terms")
                .class("cursor-pointer select-none")
                .children("."),
              h.span
                .attr("id", "modal-checkout-new-tab")
                .class("sr-only")
                .children(" (opens in new tab)"),
            ),
          ),
      ],
      description: `Review your ${planName} subscription terms for ${workspace.name} before continuing to Stripe Checkout.`,
      footer: [
        PealButton(h, {
          children: ["Cancel"],
          disabled: busy,
          onPress: options.onClose,
          size: "sm",
          variant: "secondary",
        }),
        PealButton(h, {
          ariaBusy: busy,
          children: ["Continue to payment"],
          disabled: !canContinue,
          ...(options.onConfirmCheckoutPlan !== undefined
            ? { onPress: options.onConfirmCheckoutPlan }
            : {}),
          size: "sm",
          variant: "primary",
        }),
      ],
      onClose: options.onClose,
      open: true,
      submitting: busy,
      title: `Subscribe to ${planName}`,
    });
  }

  if (activeModal === "cancelPlan") {
    const freeAccounts = accountLimitOnPlan(workspace, "free") ?? 0;
    const pausedOnFree = workspace.connections.length - freeAccounts;
    const planName = planDisplayName[workspace.planTier];
    const upcomingInvoiceDate = workspace.invoices.find(
      (invoice) => invoice.status === "upcoming",
    )?.date;
    const effectiveEndLabel =
      workspace.billingPeriodEnd !== undefined &&
      workspace.billingPeriodEnd !== null &&
      workspace.billingPeriodEnd.length > 0
        ? workspace.billingPeriodEnd
        : (upcomingInvoiceDate ?? null);
    const trimmedAccountEmail = options.accountEmail?.trim() ?? "";
    const ownerEmail =
      workspace.members.find((member) => member.role === "owner")?.email.trim() ?? "";
    const resolvedEmail = trimmedAccountEmail || ownerEmail;
    const confirmationEmail = resolvedEmail.length > 0 ? resolvedEmail : null;

    return PealModal(h, {
      children: [
        h.div
          .class(
            "space-y-1.5 rounded-xl bg-gray-50 px-4 py-3 text-xs leading-relaxed text-muted-foreground dark:bg-obsidian-800",
          )
          .children(
            h.p
              .class("font-medium text-foreground")
              .children(`Plan: ${workspace.name} — Peal Cloud ${planName} plan`),
            h.p.children(
              effectiveEndLabel !== null
                ? `Effective termination: end of current billing period (${effectiveEndLabel}). No further renewals will be billed.`
                : "Effective termination: end of the current billing period. No further renewals will be billed.",
            ),
            confirmationEmail !== null &&
              h.p.children(`A cancellation confirmation will be emailed to ${confirmationEmail}.`),
          ),
        pausedOnFree > 0 &&
          PealCallout(h, {
            ...(options.onChooseAccountsToKeep !== undefined && freeAccounts > 0
              ? {
                  action: [
                    PealButton(h, {
                      children: ["Choose accounts"],
                      onPress: options.onChooseAccountsToKeep,
                      size: "sm",
                      variant: "secondary",
                    }),
                  ],
                }
              : {}),
            body:
              freeAccounts > 0
                ? "They stay connected and keep their history, but stop publishing. Peal keeps your busiest accounts unless you choose."
                : "Only one of your Free workspaces can use social accounts. These stay connected and keep their history, but stop publishing.",
            key: "cancel-paused-accounts",
            title:
              freeAccounts > 0
                ? `Free covers ${String(freeAccounts)} accounts, so ${String(pausedOnFree)} will be paused`
                : `You already have a Free workspace, so ${pausedOnFree === 1 ? "the account here" : `all ${String(pausedOnFree)} accounts here`} will be paused`,
          }),
        h.p
          .class("text-[13px] leading-relaxed text-muted-foreground")
          .children(
            "Your workspace remains active through the end of the current billing period. All scheduled posts, drafts, and analytics exports stay accessible.",
          ),
      ],
      description: `Cancel ${workspace.name}'s paid subscription with zero retention steps.`,
      footer: [
        PealButton(h, {
          children: ["Keep plan"],
          disabled: busy,
          onPress: options.onClose,
          size: "sm",
          variant: "secondary",
        }),
        PealButton(h, {
          ariaBusy: busy,
          children: ["Confirm cancellation"],
          disabled: busy,
          onPress: options.onConfirmCancelPlan,
          size: "sm",
          variant: "danger",
        }),
      ],
      onClose: options.onClose,
      open: true,
      submitting: busy,
      title: "Cancel subscription",
    });
  }

  if (activeModal === "withdrawContract") {
    const consumerName = options.withdrawConsumerName ?? "";
    const consumerEmail = options.withdrawConsumerEmail ?? "";
    const nameValid = consumerName.trim().length > 0;
    const emailValid = EMAIL_ADDRESS_RE.test(consumerEmail.trim());
    const canConfirm = !busy && nameValid && emailValid;
    const withdrawPlanName = planDisplayName[workspace.planTier];
    const withdrawBody = [
      options.withdrawError !== undefined &&
        options.withdrawError !== null &&
        PealCallout(h, {
          body: options.withdrawError,
          key: "withdraw-error",
          title: "Withdrawal failed",
          tone: "danger",
        }),
      h.div
        .class(
          "space-y-1.5 rounded-xl bg-gray-50 px-4 py-3 text-xs leading-relaxed text-muted-foreground dark:bg-obsidian-800",
        )
        .children(
          h.p
            .class("font-medium text-foreground")
            .children(`Contract: ${workspace.name} — Peal Cloud ${withdrawPlanName} plan`),
          h.p.children(
            "Confirming ends the paid plan immediately, moves the workspace to Free (keeping all posts and drafts), refunds everything you paid for this subscription to your original payment method with no fee, and emails you a timestamped acknowledgment right away.",
          ),
        ),
      options.onChangeWithdrawName !== undefined &&
        PealInput(h, {
          autocomplete: "name",
          error: consumerName.length > 0 && !nameValid ? "Enter your full name." : null,
          id: "modal-withdraw-name",
          label: "Full name",
          onInput: options.onChangeWithdrawName,
          placeholder: "Your full name",
          type: "text",
          value: consumerName,
        }),
      options.onChangeWithdrawEmail !== undefined &&
        PealInput(h, {
          autocomplete: "email",
          error: consumerEmail.length > 0 && !emailValid ? "Enter a valid email address." : null,
          id: "modal-withdraw-email",
          label: "Email for timestamped acknowledgment",
          onInput: options.onChangeWithdrawEmail,
          placeholder: "you@example.com",
          type: "email",
          value: consumerEmail,
        }),
    ];

    return PealModal(h, {
      children: [
        options.onConfirmWithdrawContract !== undefined
          ? renderModalForm(h, {
              canSubmit: canConfirm,
              children: withdrawBody,
              onSubmit: options.onConfirmWithdrawContract,
            })
          : h.div.class("space-y-4").children(...withdrawBody),
      ],
      description:
        "Exercise your 14-day statutory right of withdrawal (French Consumer Code, Articles L221-18 and L221-21).",
      footer: [
        PealButton(h, {
          children: ["Keep plan"],
          disabled: busy,
          onPress: options.onClose,
          size: "sm",
          variant: "secondary",
        }),
        PealButton(h, {
          ariaBusy: busy,
          children: ["Confirm withdrawal"],
          disabled: !canConfirm,
          ...(options.onConfirmWithdrawContract !== undefined
            ? { onPress: options.onConfirmWithdrawContract }
            : {}),
          size: "sm",
          variant: "dangerSolid",
        }),
      ],
      onClose: options.onClose,
      open: true,
      submitting: busy,
      title: "Withdraw from contract",
    });
  }

  if (activeModal === "twoFactorSetup") {
    const totpUri = options.twoFactorTotpUri ?? "";
    const parsedSecret = (() => {
      try {
        return new URL(totpUri).searchParams.get("secret") ?? "";
      } catch {
        return "";
      }
    })();
    const setupCode = options.twoFactorSetupCode ?? "";
    const trimmedSetupCode = setupCode.trim();
    const canVerify = !busy && trimmedSetupCode.length >= 6;
    const showCodeError = setupCode.length > 0 && trimmedSetupCode.length < 6;
    const twoFactorBody = [
      options.twoFactorSetupError !== undefined &&
        options.twoFactorSetupError !== null &&
        PealCallout(h, {
          body: options.twoFactorSetupError,
          key: "two-factor-setup-error",
          title: "Verification failed",
          tone: "danger",
        }),
      parsedSecret.length > 0 &&
        h.div.class("space-y-1.5").children(
          h.label
            .attr("for", "modal-totp-secret")
            .class("block text-[13px] font-medium text-gray-700 dark:text-obsidian-200")
            .children("Authenticator setup key"),
          h.div
            .class(
              "flex min-h-10 items-center gap-1.5 rounded-xl border border-border bg-gray-50/70 py-1 pr-1 pl-3.5 focus-within:border-blue-400 focus-within:ring-[3px] focus-within:ring-blue-500/15 dark:bg-obsidian-950/60",
            )
            .children(
              h.input
                .attrs({ id: "modal-totp-secret", readonly: "", type: "text" })
                .class(
                  "min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground focus:outline-none",
                )
                .value(parsedSecret),
              PealCopyButton(h, {
                ariaLabel: "Copy authenticator setup key",
                copied: options.copiedFieldId === "totp-secret",
                label: "Copy",
                onCopy: options.onCopyValue("totp-secret", "Authenticator key", parsedSecret),
              }),
            ),
        ),
      totpUri.length > 0 &&
        h.div.class("space-y-1.5").children(
          h.label
            .attr("for", "modal-totp-uri")
            .class("block text-[13px] font-medium text-gray-700 dark:text-obsidian-200")
            .children("TOTP URI (otpauth://)"),
          h.div
            .class(
              "flex min-h-10 items-center gap-1.5 rounded-xl border border-border bg-gray-50/70 py-1 pr-1 pl-3.5 focus-within:border-blue-400 focus-within:ring-[3px] focus-within:ring-blue-500/15 dark:bg-obsidian-950/60",
            )
            .children(
              h.input
                .attrs({ id: "modal-totp-uri", readonly: "", type: "text" })
                .class(
                  "min-w-0 flex-1 bg-transparent font-mono text-[11px] text-muted-foreground focus:outline-none",
                )
                .value(totpUri),
              PealCopyButton(h, {
                ariaLabel: "Copy TOTP URI",
                copied: options.copiedFieldId === "totp-uri",
                label: "Copy",
                onCopy: options.onCopyValue("totp-uri", "TOTP URI", totpUri),
              }),
            ),
        ),
      h.div.class("space-y-1.5").children(
        h.label
          .attr("for", "modal-totp-verify-code")
          .class("block text-[13px] font-medium text-gray-700 dark:text-obsidian-200")
          .children("Enter 6-digit code from your authenticator app"),
        h.input
          .attrs({
            "aria-describedby": showCodeError
              ? "modal-totp-verify-code-error"
              : "modal-totp-verify-code-hint",
            "aria-invalid": showCodeError ? "true" : undefined,
            autocomplete: "one-time-code",
            id: "modal-totp-verify-code",
            inputmode: "numeric",
            maxlength: "6",
            pattern: "[0-9]{6}",
            placeholder: "123456",
            type: "text",
          })
          .class(
            cx(
              "h-10 w-full rounded-xl border bg-white px-3.5 text-sm text-gray-950 shadow-xs transition-[border-color,box-shadow] duration-150 placeholder:text-gray-500 focus:outline-none focus:ring-[3px] dark:bg-obsidian-800 dark:text-white dark:placeholder:text-obsidian-400 font-mono tracking-wider",
              showCodeError
                ? "border-red-400 focus:border-red-500 focus:ring-red-500/20"
                : "border-gray-200 focus:border-blue-400 focus:ring-blue-500/15 dark:border-obsidian-700",
            ),
          )
          .value(setupCode)
          .on("input", ({ value }) => options.onChangeTwoFactorSetupCode?.(value)),
        showCodeError
          ? h.p
              .attrs({ id: "modal-totp-verify-code-error", role: "alert" })
              .class("text-xs text-red-600 dark:text-red-400")
              .children("Enter all 6 digits from your authenticator app.")
          : h.p
              .attr("id", "modal-totp-verify-code-hint")
              .class("text-xs text-muted-foreground")
              .children("Enter the 6-digit code shown in your authenticator app."),
      ),
      h.p
        .class("text-xs text-muted-foreground")
        .children(
          "MFA stays inactive until you verify your first code. Recovery codes are shown immediately after verification.",
        ),
    ];

    return PealModal(h, {
      children: [
        options.onConfirmTwoFactorSetup !== undefined
          ? renderModalForm(h, {
              canSubmit: canVerify,
              children: twoFactorBody,
              onSubmit: options.onConfirmTwoFactorSetup,
            })
          : h.div.class("space-y-4").children(...twoFactorBody),
      ],
      description:
        "Add this key to 1Password, Apple Passwords, Authy, or Google Authenticator, then confirm a 6-digit code.",
      footer: [
        PealButton(h, {
          children: ["Cancel"],
          disabled: busy,
          onPress: options.onClose,
          size: "sm",
          variant: "secondary",
        }),
        PealButton(h, {
          children: [busy ? "Verifying…" : "Verify & enable MFA"],
          disabled: !canVerify,
          ...(options.onConfirmTwoFactorSetup !== undefined
            ? { onPress: options.onConfirmTwoFactorSetup }
            : {}),
          size: "sm",
          variant: "primary",
        }),
      ],
      dismissOnEscape: false,
      dismissOnOutsidePress: false,
      onClose: options.onClose,
      open: true,
      submitting: busy,
      title: "Set up authenticator app",
    });
  }

  // recoveryCodes modal
  const joinedCodes = options.recoveryCodes.join("\n");

  return PealModal(h, {
    children: [
      h.div
        .class("grid grid-cols-2 gap-2")
        .children(
          options.recoveryCodes.map((code) =>
            h.div
              .key(code)
              .class(
                "rounded-xl bg-gray-50 px-3 py-2 text-center font-mono dark:bg-obsidian-800 text-xs font-medium text-foreground",
              )
              .children(code),
          ),
        ),
      h.div.class("flex items-center justify-between gap-2").children(
        PealBadge(h, { label: "10 single-use codes", tone: "neutral" }),
        PealCopyButton(h, {
          ariaLabel: "Copy all recovery codes",
          copied: options.copiedFieldId === "recovery-codes",
          label: "Copy all codes",
          onCopy: options.onCopyValue("recovery-codes", "Recovery codes", joinedCodes),
        }),
      ),
    ],
    description:
      "Save these single-use recovery codes in a password manager. Previous codes are invalidated.",
    footer: [
      PealButton(h, {
        children: ["Done"],
        onPress: options.onClose,
        size: "sm",
        variant: "primary",
      }),
    ],
    dismissOnEscape: false,
    dismissOnOutsidePress: false,
    onClose: options.onClose,
    open: true,
    title: "New recovery codes",
  });
};
