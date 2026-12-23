import type { MediaType, SocialPlatform } from "@peal/shared/Platforms";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import { entitlementsFor } from "@peal/shared/Pricing";
import {
  cx,
  PealBadge,
  PealButton,
  PealCallout,
  PealCopyButton,
  PealInput,
  PealModal,
  socialPlatformMeta,
} from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import type { LinkedInLoginKind, OAuthProvidersStatus } from "../../api/PealBackendClient.ts";
import type { ApiKeyScopePreset } from "../../app/AppHelpers.ts";
import { allApiKeyScopes, isMemberRole } from "../../app/AppHelpers.ts";
import type { SampleTeamMember, SampleWorkspace } from "../../state/WorkspaceData.ts";
import { allWebhookEvents, webhookEventGroups } from "../settings/WebhookEventCatalog.ts";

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
  | "withdrawContract"
  | "recoveryCodes"
  | "twoFactorSetup";

const isMediaTypeOption = (value: string): value is MediaType =>
  value === "video/mp4" ||
  value === "image/jpeg" ||
  value === "image/png" ||
  value === "image/webp" ||
  value === "application/pdf";

interface AppModalsOptions<M> {
  readonly activeModal: ActiveModalKind;
  readonly apiKeyName: string;
  readonly apiKeyPreset: ApiKeyScopePreset;
  readonly apiKeyScopes: readonly string[];
  readonly blueskyAppPassword?: string;
  readonly blueskyIdentifier?: string;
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
  readonly onConfirmCancelPlan: M;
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
    label: "Read Only",
  },
  {
    description: "Select exact workspace and ad scopes for this API key.",
    id: "restricted",
    label: "Restricted",
  },
];

const isValidOAuthRedirect = (raw: string): boolean => {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return false;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") {
      return parsed.hostname.length > 0;
    }

    if (parsed.protocol === "http:") {
      const host = parsed.hostname.toLowerCase();

      return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
    }

    return false;
  } catch {
    return false;
  }
};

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
        "flex w-full items-center justify-between gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#415eee]/30",
        options.checked
          ? "border-[#415eee]/60 bg-[#eef1fe]/60 text-foreground dark:border-[#6c83f3]/60 dark:bg-[#415eee]/15"
          : "border-border bg-card/70 text-foreground hover:border-zinc-400 dark:hover:border-zinc-600",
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
  const selectedCanonicalCount = allWebhookEvents.filter((eventName) =>
    options.webhookEvents.includes(eventName),
  ).length;
  const canSubmit = !busy && trimmedUrl.startsWith("https://") && options.webhookEvents.length > 0;

  return PealModal(h, {
    children: [
      PealInput(h, {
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
              .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
              .children("Events"),
            h.span
              .class("text-xs tabular-nums text-muted-foreground")
              .children(
                `${String(selectedCanonicalCount)} of ${String(allWebhookEvents.length)} selected`,
              ),
          ),
        h.div.class("space-y-3.5").children(
          webhookEventGroups.map((group) =>
            h.div
              .key(`wh-group-${group.id}`)
              .class("space-y-1.5")
              .children(
                h.p
                  .class("text-[11px] font-semibold tracking-wide text-muted-foreground uppercase")
                  .children(group.label),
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
    description: "Receives signed Standard Webhooks payloads verified with HMAC-SHA256.",
    footer: [
      PealButton(h, {
        children: ["Cancel"],
        onPress: options.onClose,
        size: "sm",
        variant: "secondary",
      }),
      PealButton(h, {
        children: ["Create webhook"],
        disabled: !canSubmit,
        onPress: options.onSubmitCreateWebhook,
        size: "sm",
        variant: "primary",
      }),
    ],
    onClose: options.onClose,
    open: true,
    size: "lg",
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
    const canSubmit = options.newWorkspaceName.trim().length > 0;

    return PealModal(h, {
      children: [
        PealInput(h, {
          id: "modal-ws-name",
          label: "Workspace name",
          onInput: options.onChangeNewWorkspaceName,
          placeholder: "Acme Studio",
          value: options.newWorkspaceName,
        }),
        h.div.class("space-y-1.5").children(
          h.label
            .attr("for", "modal-ws-slug")
            .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
            .children("Workspace URL"),
          h.div.class("flex overflow-hidden rounded-md border border-border bg-card").children(
            h.span
              .class(
                "inline-flex items-center border-r border-border bg-sidebar px-3 font-mono text-xs text-muted-foreground select-none",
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
      description:
        "Each workspace has isolated connections, publishing calendar, analytics, and team roles.",
      footer: [
        PealButton(h, {
          children: ["Cancel"],
          onPress: options.onClose,
          size: "sm",
          variant: "secondary",
        }),
        PealButton(h, {
          children: ["Create workspace"],
          disabled: !canSubmit,
          onPress: options.onSubmitCreateWorkspace,
          size: "sm",
          variant: "primary",
        }),
      ],
      onClose: options.onClose,
      open: true,
      title: "Create a new workspace",
    });
  }

  if (activeModal === "clientConnectLink") {
    const hasLink = workspace.clientConnectLink.trim().length > 0;
    const connectLinksIncluded = entitlementsFor(
      workspace.planTier,
      workspace.planTier !== "selfHosted",
    ).clientConnectLinksIncluded;

    return PealModal(h, {
      children: [
        !connectLinksIncluded &&
          PealCallout(h, {
            body: "Zero-login Client Connect links are included on Agency ($49/mo), Scale ($99/mo), and self-hosted workspaces. Upgrade under Settings → Billing to generate client links.",
            title: "Agency or Scale plan required",
            tone: "info",
          }),
        h.div.class("space-y-1.5").children(
          h.label
            .attr("for", "modal-connect-link-url")
            .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
            .children("Client connect URL"),
          h.div
            .class(
              "flex items-center gap-1.5 rounded-lg border border-border bg-card py-1.5 pr-1.5 pl-3",
            )
            .children(
              h.input
                .attrs({
                  id: "modal-connect-link-url",
                  placeholder: "Click Generate link to create a zero-login client OAuth URL",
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
      description: `Share this zero-login link with clients for ${workspace.name}.`,
      footer: [
        PealButton(h, {
          children: [hasLink ? "Reset link" : "Generate link"],
          disabled: busy || !connectLinksIncluded,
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

    return PealModal(h, {
      children: [
        h.div.class("grid grid-cols-2 gap-2").children(
          connectionOptions.map((option) => {
            const meta = socialPlatformMeta[option.platform];
            const buttonBase = h.button
              .key(option.key)
              .attrs(
                option.configured
                  ? { type: "button" }
                  : { "aria-disabled": "true", disabled: "", type: "button" },
              )
              .class(
                option.configured
                  ? "flex items-center gap-2.5 rounded-xl border border-border bg-card px-3 py-2.5 text-left transition-colors hover:border-zinc-400 hover:bg-background dark:hover:border-zinc-600 cursor-pointer"
                  : "flex items-center gap-2.5 rounded-xl border border-border bg-card/60 px-3 py-2.5 text-left opacity-60 cursor-not-allowed",
              );

            const button = option.configured
              ? buttonBase.on("click", options.onConnectPlatform(option.platform, option.loginKind))
              : buttonBase;

            return button.children(
              h.span
                .class(
                  `inline-flex h-7 min-w-7 shrink-0 items-center justify-center rounded-lg border px-1.5 text-[10px] font-semibold ${meta.badgeClass}`,
                )
                .children(meta.shortLabel),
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
          h.div.class("space-y-2.5 rounded-xl border border-border bg-sidebar/60 p-3").children(
            h.div.class("space-y-1").children(
              h.p
                .class("text-xs font-medium text-foreground")
                .children("Bluesky App Password connect"),
              h.p.class("text-[11px] text-muted-foreground").children(
                "Create a dedicated App Password in ",
                h.a
                  .attrs({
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
              h.div.class("space-y-1.5").children(
                h.label
                  .attr("for", "modal-bsky-password")
                  .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
                  .children("App Password"),
                h.input
                  .attrs({
                    autocomplete: "off",
                    id: "modal-bsky-password",
                    placeholder: "xxxx-xxxx-xxxx-xxxx",
                    type: "password",
                  })
                  .class(
                    "h-8.5 w-full rounded-md border border-border bg-card px-2.5 text-[13px] text-foreground focus:outline-none",
                  )
                  .value(options.blueskyAppPassword ?? "")
                  .on("input", ({ value }) => options.onChangeBlueskyAppPassword?.(value)),
              ),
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
        h.p.class("text-xs text-muted-foreground").children(
          "Peal uses official OAuth 2.0 / PKCE flows (and ATProto App Passwords for Bluesky) and never stores social account passwords. Connecting YouTube is subject to the ",
          h.a
            .attrs({
              href: "https://www.youtube.com/t/terms",
              rel: "noopener noreferrer",
              target: "_blank",
            })
            .class("underline hover:text-foreground")
            .children("YouTube Terms of Service"),
          " and ",
          h.a
            .attrs({
              href: "https://policies.google.com/privacy",
              rel: "noopener noreferrer",
              target: "_blank",
            })
            .class("underline hover:text-foreground")
            .children("Google Privacy Policy"),
          "; revoke Google access anytime in ",
          h.a
            .attrs({
              href: "https://myaccount.google.com/permissions",
              rel: "noopener noreferrer",
              target: "_blank",
            })
            .class("underline hover:text-foreground")
            .children("Google Account Security Settings"),
          ".",
        ),
      ],
      description: "Choose a platform to authorize for this workspace.",
      footer: [
        PealButton(h, {
          children: ["Cancel"],
          onPress: options.onClose,
          size: "sm",
          variant: "secondary",
        }),
      ],
      onClose: options.onClose,
      open: true,
      size: "md",
      title: "Add connection",
    });
  }

  if (activeModal === "inviteMember") {
    const canSubmit = options.inviteEmail.trim().length > 0;

    return PealModal(h, {
      children: [
        PealInput(h, {
          id: "modal-invite-email",
          label: "Email address",
          onInput: options.onChangeInviteEmail,
          placeholder: "teammate@company.example",
          type: "email",
          value: options.inviteEmail,
        }),
        h.div.class("space-y-1.5").children(
          h.label
            .attr("for", "modal-invite-role")
            .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
            .children("Role"),
          h.select
            .attr("id", "modal-invite-role")
            .class(
              "h-8.5 w-full rounded-md border border-border bg-card px-2.5 text-[13px] text-foreground focus:outline-none cursor-pointer",
            )
            .value(options.inviteRole)
            .on("change", ({ value }) =>
              options.onChangeInviteRole(isMemberRole(value) ? value : "editor"),
            )
            .children(
              h.option.attr("value", "editor").children("Editor — draft, schedule & publish"),
              h.option.attr("value", "approver").children("Approver — review & approve posts"),
              h.option.attr("value", "owner").children("Owner — full access + ad approvals"),
            ),
        ),
        h.p
          .class("text-xs text-muted-foreground")
          .children("Every plan includes unlimited seats. Invitations expire after 14 days."),
      ],
      description: `Invite teammates to ${workspace.name}.`,
      footer: [
        PealButton(h, {
          children: ["Cancel"],
          onPress: options.onClose,
          size: "sm",
          variant: "secondary",
        }),
        PealButton(h, {
          children: ["Send invitation"],
          disabled: !canSubmit,
          onPress: options.onSubmitInviteMember,
          size: "sm",
          variant: "primary",
        }),
      ],
      onClose: options.onClose,
      open: true,
      title: "Invite member",
    });
  }

  if (activeModal === "createApiKey") {
    const canSubmit =
      !busy && options.apiKeyName.trim().length >= 2 && options.apiKeyScopes.length > 0;

    return PealModal(h, {
      children: [
        PealInput(h, {
          id: "modal-api-key-name",
          label: "Name",
          onInput: options.onChangeApiKeyName,
          placeholder: "Production CI Publisher",
          value: options.apiKeyName,
        }),
        h.div.class("space-y-2").children(
          h.span
            .class("block text-[13px] font-medium text-zinc-700 dark:text-zinc-300")
            .children("Permissions"),
          h.div
            .attrs({ "aria-label": "API key permission preset", role: "tablist" })
            .class("grid grid-cols-3 gap-0.5 rounded-lg border border-border bg-muted p-0.5")
            .children(
              presetDescriptions.map((preset) => {
                const active = options.apiKeyPreset === preset.id;

                return h.button
                  .key(`preset-${preset.id}`)
                  .attrs({
                    "aria-selected": active ? "true" : "false",
                    role: "tab",
                    type: "button",
                  })
                  .class(
                    cx(
                      "h-8 rounded-md text-[13px] font-medium transition-all cursor-pointer",
                      active
                        ? "bg-card text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
                    ),
                  )
                  .on("click", options.onSelectApiKeyPreset(preset.id))
                  .children(preset.label);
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
              .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
              .children("Scopes"),
            h.div.class("flex flex-wrap gap-1.5").children(
              allApiKeyScopes.map((scope) => {
                const selected = options.apiKeyScopes.includes(scope);

                return h.button
                  .key(`scope-toggle-${scope}`)
                  .attrs({ "aria-pressed": selected ? "true" : "false", type: "button" })
                  .class(
                    cx(
                      "rounded-md border px-2 py-1 font-mono text-[11px] font-medium transition-colors cursor-pointer",
                      selected
                        ? "border-foreground bg-foreground text-background"
                        : "border-border bg-card text-muted-foreground hover:text-foreground",
                    ),
                  )
                  .on("click", options.onToggleApiKeyScope(scope))
                  .children(scope);
              }),
            ),
          ),
        h.p
          .class("text-xs text-muted-foreground")
          .children("Ad approvals always require an authenticated human owner session."),
      ],
      description: "Create a scoped PEAL_API_KEY for the SDK, CLI, or MCP server.",
      footer: [
        PealButton(h, {
          children: ["Cancel"],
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
      title: "Create API key",
    });
  }

  if (activeModal === "tokenReveal") {
    return PealModal(h, {
      children: [
        h.div.class("space-y-1.5").children(
          h.label
            .attr("for", "modal-reveal-secret")
            .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
            .children(options.revealTokenLabel),
          h.div
            .class(
              "flex items-center gap-1.5 rounded-lg border border-border bg-card py-1.5 pr-1.5 pl-3",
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
      onClose: options.onClose,
      open: true,
      title: `${options.revealTokenLabel} created`,
    });
  }

  if (activeModal === "registerOAuthApp") {
    const canSubmit =
      !busy &&
      options.oauthAppName.trim().length >= 2 &&
      isValidOAuthRedirect(options.oauthRedirectUri);

    return PealModal(h, {
      children: [
        PealInput(h, {
          id: "modal-oauth-name",
          label: "Application name",
          onInput: options.onChangeOAuthAppName,
          placeholder: "Internal Editorial Bot",
          value: options.oauthAppName,
        }),
        PealInput(h, {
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
      description: "Register an OAuth 2.1 PKCE application for delegated workspace access.",
      footer: [
        PealButton(h, {
          children: ["Cancel"],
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
      title: "Register OAuth application",
    });
  }

  if (activeModal === "createWebhook") {
    return renderCreateWebhookModal(h, options, busy);
  }

  if (activeModal === "uploadMedia") {
    const canSubmit = !busy && options.uploadFilename.trim().length > 0;

    return PealModal(h, {
      children: [
        h.div.class("space-y-1.5").children(
          h.label
            .attr("for", "modal-upload-file")
            .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
            .children("Select file (direct zero-recompression upload)"),
          h.input
            .attr("id", "modal-upload-file")
            .attr("type", "file")
            .attr("accept", "image/*,video/mp4,video/quicktime,application/pdf")
            .class(
              "block w-full cursor-pointer rounded-md border border-dashed border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground file:mr-3 file:rounded file:border-0 file:bg-zinc-900 file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-white dark:file:bg-zinc-100 dark:file:text-zinc-900",
            )
            .on("change", () => options.onPickUploadFile ?? options.onSubmitUploadMedia),
        ),
        PealInput(h, {
          id: "modal-upload-filename",
          label: "Filename",
          onInput: options.onChangeUploadFilename,
          placeholder: "q1-launch-teaser.mp4",
          value: options.uploadFilename,
        }),
        h.div.class("space-y-1.5").children(
          h.label
            .attr("for", "modal-upload-type")
            .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
            .children("Media type"),
          h.select
            .attr("id", "modal-upload-type")
            .class(
              "h-8.5 w-full rounded-md border border-border bg-card px-2.5 text-[13px] text-foreground focus:outline-none cursor-pointer",
            )
            .value(options.uploadMediaType)
            .on("change", ({ value }) =>
              options.onChangeUploadMediaType(isMediaTypeOption(value) ? value : "image/jpeg"),
            )
            .children(
              h.option.attr("value", "video/mp4").children("Video (video/mp4)"),
              h.option.attr("value", "image/jpeg").children("JPEG Image (image/jpeg)"),
              h.option.attr("value", "image/png").children("PNG Image (image/png)"),
              h.option.attr("value", "application/pdf").children("PDF Document (application/pdf)"),
            ),
        ),
        PealInput(h, {
          id: "modal-upload-alt",
          label: "Alt text",
          onInput: options.onChangeUploadAltText,
          placeholder: "Describe the asset for accessibility…",
          value: options.uploadAltText,
        }),
      ],
      description: "Uploaded bytes are preserved at original quality with zero re-compression.",
      footer: [
        PealButton(h, {
          children: ["Cancel"],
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
      title: "Upload media",
    });
  }

  if (activeModal === "deleteWorkspace") {
    const slugMatches = options.deleteWorkspaceSlugConfirm.trim() === workspace.slug;
    const phraseMatches =
      options.deleteWorkspacePhrase.trim().toLowerCase() === "confirm delete workspace";
    const canConfirm = slugMatches && phraseMatches;

    return PealModal(h, {
      children: [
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
          id: "modal-delete-ws-slug",
          label: `Enter workspace slug "${workspace.slug}" to continue`,
          onInput: options.onChangeDeleteWorkspaceSlug,
          placeholder: workspace.slug,
          value: options.deleteWorkspaceSlugConfirm,
        }),
        PealInput(h, {
          id: "modal-delete-ws-phrase",
          label: 'Type "confirm delete workspace" to verify',
          onInput: options.onChangeDeleteWorkspacePhrase,
          placeholder: "confirm delete workspace",
          value: options.deleteWorkspacePhrase,
        }),
      ],
      description:
        "Permanently deletes scheduled posts, OAuth tokens, analytics, ad audit history, and local cache. This cannot be undone.",
      footer: [
        PealButton(h, {
          children: ["Cancel"],
          onPress: options.onClose,
          size: "sm",
          variant: "secondary",
        }),
        PealButton(h, {
          children: ["Delete"],
          disabled: !canConfirm,
          onPress: options.onConfirmDeleteWorkspace,
          size: "sm",
          variant: "dangerSolid",
        }),
      ],
      onClose: options.onClose,
      open: true,
      title: "Delete workspace",
    });
  }

  if (activeModal === "deleteAccount") {
    const canConfirm =
      !busy && options.deleteAccountConfirm.trim().toLowerCase() === "delete my account";

    return PealModal(h, {
      children: [
        PealInput(h, {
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
              .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
              .children("Current password (required for password-based accounts)"),
            h.input
              .attrs({
                autocomplete: "current-password",
                id: "modal-delete-acct-password",
                placeholder: "••••••••••••",
                type: "password",
              })
              .class(
                "h-8.5 w-full rounded-md border border-border bg-card px-2.5 text-[13px] text-foreground focus:outline-none",
              )
              .value(options.deleteAccountPassword ?? "")
              .on("input", ({ value }) => options.onChangeDeleteAccountPassword?.(value)),
          ),
      ],
      description:
        "Permanently removes your profile, sign-in methods and sessions. If you are the only owner of a workspace, delete that workspace or make another member an owner first.",
      footer: [
        PealButton(h, {
          children: ["Cancel"],
          onPress: options.onClose,
          size: "sm",
          variant: "secondary",
        }),
        PealButton(h, {
          children: ["Delete"],
          disabled: !canConfirm,
          onPress: options.onConfirmDeleteAccount,
          size: "sm",
          variant: "dangerSolid",
        }),
      ],
      onClose: options.onClose,
      open: true,
      title: "Delete account",
    });
  }

  if (activeModal === "cancelPlan") {
    return PealModal(h, {
      children: [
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
          onPress: options.onClose,
          size: "sm",
          variant: "secondary",
        }),
        PealButton(h, {
          children: ["Confirm cancellation"],
          onPress: options.onConfirmCancelPlan,
          size: "sm",
          variant: "danger",
        }),
      ],
      onClose: options.onClose,
      open: true,
      title: "Cancel subscription",
    });
  }

  if (activeModal === "withdrawContract") {
    const consumerName = options.withdrawConsumerName ?? "";
    const consumerEmail = options.withdrawConsumerEmail ?? "";
    const canConfirm =
      !busy &&
      consumerName.trim().length > 0 &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(consumerEmail.trim());

    return PealModal(h, {
      children: [
        options.withdrawError !== undefined &&
          options.withdrawError !== null &&
          h.div
            .attr("role", "alert")
            .class(
              "rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300",
            )
            .children(options.withdrawError),
        h.div
          .class(
            "space-y-1.5 rounded-lg border border-border bg-sidebar px-3.5 py-2.5 text-xs text-muted-foreground",
          )
          .children(
            h.p
              .class("font-medium text-foreground")
              .children(
                `Contract: ${workspace.name} — Peal Cloud ${workspace.planTier.toUpperCase()} plan`,
              ),
            h.p.children(
              "Confirming ends the paid plan immediately, moves the workspace to Free (keeping all posts and drafts), refunds everything you paid for this subscription to your original payment method with no fee, and emails you a timestamped acknowledgment right away.",
            ),
          ),
        h.div.class("space-y-1.5").children(
          h.label
            .attrs({ for: "modal-withdraw-name" })
            .class("block text-xs font-medium text-foreground")
            .children("Full name"),
          h.input
            .attrs({
              autocomplete: "name",
              id: "modal-withdraw-name",
              placeholder: "Your full name",
              type: "text",
            })
            .class(
              "h-8.5 w-full rounded-md border border-border bg-card px-2.5 text-[13px] text-foreground focus:outline-none",
            )
            .value(consumerName)
            .on("input", ({ value }) => options.onChangeWithdrawName?.(value)),
        ),
        h.div.class("space-y-1.5").children(
          h.label
            .attrs({ for: "modal-withdraw-email" })
            .class("block text-xs font-medium text-foreground")
            .children("Email for timestamped acknowledgment"),
          h.input
            .attrs({
              autocomplete: "email",
              id: "modal-withdraw-email",
              placeholder: "you@example.com",
              type: "email",
            })
            .class(
              "h-8.5 w-full rounded-md border border-border bg-card px-2.5 text-[13px] text-foreground focus:outline-none",
            )
            .value(consumerEmail)
            .on("input", ({ value }) => options.onChangeWithdrawEmail?.(value)),
        ),
      ],
      description:
        "Exercise your 14-day statutory right of withdrawal (French Consumer Code, Articles L221-18 and L221-21).",
      footer: [
        PealButton(h, {
          children: ["Keep plan"],
          onPress: options.onClose,
          size: "sm",
          variant: "secondary",
        }),
        PealButton(h, {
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
    const canVerify = !busy && setupCode.trim().length >= 6;

    return PealModal(h, {
      children: [
        options.twoFactorSetupError !== undefined &&
          options.twoFactorSetupError !== null &&
          h.div
            .attr("role", "alert")
            .class(
              "rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300",
            )
            .children(options.twoFactorSetupError),
        parsedSecret.length > 0 &&
          h.div.class("space-y-1.5").children(
            h.label
              .attr("for", "modal-totp-secret")
              .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
              .children("Authenticator setup key"),
            h.div
              .class(
                "flex items-center gap-1.5 rounded-lg border border-border bg-card py-1.5 pr-1.5 pl-3",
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
              .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
              .children("TOTP URI (otpauth://)"),
            h.div
              .class(
                "flex items-center gap-1.5 rounded-lg border border-border bg-card py-1.5 pr-1.5 pl-3",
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
            .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
            .children("Enter 6-digit code from your authenticator app"),
          h.input
            .attrs({
              autocomplete: "one-time-code",
              id: "modal-totp-verify-code",
              inputmode: "numeric",
              placeholder: "123456",
              type: "text",
            })
            .class(
              "h-9 w-full rounded-md border border-border bg-card px-3 font-mono text-[13px] tracking-wider text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40",
            )
            .value(setupCode)
            .on("input", ({ value }) => options.onChangeTwoFactorSetupCode?.(value)),
        ),
        h.p
          .class("text-xs text-muted-foreground")
          .children(
            "MFA stays inactive until you verify your first code. Recovery codes are shown immediately after verification.",
          ),
      ],
      description:
        "Add this key to 1Password, Apple Passwords, Authy, or Google Authenticator, then confirm a 6-digit code.",
      footer: [
        PealButton(h, {
          children: ["Cancel"],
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
      onClose: options.onClose,
      open: true,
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
                "rounded-lg border border-border bg-card px-3 py-2 text-center font-mono text-xs font-medium text-foreground",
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
    onClose: options.onClose,
    open: true,
    title: "New recovery codes",
  });
};
