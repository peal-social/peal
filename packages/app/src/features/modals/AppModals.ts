import { isValidOAuthRedirectUri } from "@peal/shared/OAuthRedirect";
import { allSocialPlatforms, MediaType } from "@peal/shared/Platforms";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { allApiScopes, WorkspaceRole } from "@peal/shared/Roles";
import type { PealButtonVariant } from "@peal/ui/app";
import {
  cx,
  PealBadge,
  PealButton,
  PealCopyButton,
  PealCopyField,
  PealInput,
  PealModal,
  PealSelect,
  PealTabs,
  socialPlatformMeta,
} from "@peal/ui/app";
import * as Schema from "effect/Schema";
import type { Html } from "effect/ui/html";
import type { OAuthProvidersStatus } from "../../api/PealBackendClient.ts";
import type { SampleTeamMember, SampleWorkspace } from "../../state/WorkspaceData.ts";
import { renderInlineAlert } from "../shared/FeatureHelpers.ts";

export type ActiveModalKind =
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
  | "recoveryCodes"
  | "twoFactorSetup";

export type ApiKeyScopePreset = "all" | "readOnly" | "restricted";

export const allApiKeyScopes: readonly string[] = allApiScopes;

export const allWebhookEvents: readonly string[] = [
  "post.published",
  "post.failed",
  "social_account.reconnect_required",
  "ad_change.proposed",
  "ad_change.updated",
];

const isMemberRole = Schema.is(WorkspaceRole);
const isMediaTypeOption = Schema.is(MediaType);

export interface AppModalsOptions<M> {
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
  readonly onClose: M;
  readonly onConfirmCancelPlan: M;
  readonly onConfirmDeleteAccount: M;
  readonly onConfirmDeleteWorkspace: M;
  readonly onConfirmTwoFactorSetup?: M;
  readonly onConnectPlatform: (platform: SocialPlatform) => M;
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

const inviteRoleOptions = [
  { label: "Editor — draft, schedule & publish", value: "editor" },
  { label: "Approver — review & approve posts", value: "approver" },
  { label: "Owner — full access + ad approvals", value: "owner" },
] as const;

const uploadMediaTypeOptions = [
  { label: "Video (video/mp4 · 1080×1920)", value: "video/mp4" },
  { label: "JPEG Image (image/jpeg · 1080×1350)", value: "image/jpeg" },
  { label: "PNG Image (image/png · 1920×1080)", value: "image/png" },
  { label: "PDF Document (application/pdf)", value: "application/pdf" },
] as const;

const cancelSubmitFooter = <M>(
  h: Html.H<M>,
  config: {
    readonly cancelLabel?: string;
    readonly disabled?: boolean;
    readonly onCancel: M;
    readonly onSubmit?: M;
    readonly submitLabel: string;
    readonly submitVariant?: PealButtonVariant;
  },
) => [
  PealButton(h, {
    children: [config.cancelLabel ?? "Cancel"],
    onPress: config.onCancel,
    size: "sm",
    variant: "secondary",
  }),
  PealButton(h, {
    children: [config.submitLabel],
    ...(config.disabled !== undefined ? { disabled: config.disabled } : {}),
    ...(config.onSubmit !== undefined ? { onPress: config.onSubmit } : {}),
    size: "sm",
    variant: config.submitVariant ?? "primary",
  }),
];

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
        PealInput(h, {
          id: "modal-ws-slug",
          label: "Workspace URL",
          onInput: options.onChangeNewWorkspaceSlug,
          placeholder: "acme-studio",
          prefix: hostPrefix,
          value: options.newWorkspaceSlug,
        }),
      ],
      description:
        "Each workspace has isolated connections, publishing calendar, analytics, and team roles.",
      footer: cancelSubmitFooter(h, {
        disabled: !canSubmit,
        onCancel: options.onClose,
        onSubmit: options.onSubmitCreateWorkspace,
        submitLabel: "Create workspace",
      }),
      onClose: options.onClose,
      open: true,
      title: "Create a new workspace",
    });
  }

  if (activeModal === "clientConnectLink") {
    const hasLink = workspace.clientConnectLink.trim().length > 0;

    return PealModal(h, {
      children: [
        PealCopyField(h, {
          copied: options.copiedFieldId === "client-connect-link",
          copyAriaLabel: "Copy client connect URL",
          copyLabel: "Copy",
          disabled: !hasLink,
          id: "modal-connect-link-url",
          inputClassName: "text-foreground",
          label: "Client connect URL",
          onCopy: options.onCopyValue(
            "client-connect-link",
            "Client connect link",
            workspace.clientConnectLink,
          ),
          value: hasLink
            ? workspace.clientConnectLink
            : "Click Generate link to create a zero-login client OAuth URL",
        }),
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
          disabled: busy,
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

    return PealModal(h, {
      children: [
        h.div.class("grid grid-cols-2 gap-2").children(
          allSocialPlatforms.map((platform) => {
            const meta = socialPlatformMeta[platform];
            const providerInfo = providers?.[platform];
            let subtitle = "Official OAuth";
            if (providerInfo !== undefined) {
              if (!providerInfo.configured) {
                subtitle = "Not configured on server";
              } else if (platform === "bluesky") {
                subtitle = "App Password / OAuth";
              }
            }

            return h.button
              .key(`modal-conn-${platform}`)
              .attrs({ type: "button" })
              .class(
                "flex items-center gap-2.5 rounded-xl border border-border bg-card px-3 py-2.5 text-left transition-colors hover:border-zinc-400 hover:bg-background dark:hover:border-zinc-600 cursor-pointer",
              )
              .on("click", options.onConnectPlatform(platform))
              .children(
                h.span
                  .class(
                    `inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-[10px] font-semibold ${meta.badgeClass}`,
                  )
                  .children(meta.shortLabel),
                h.div
                  .class("min-w-0")
                  .children(
                    h.p.class("truncate text-xs font-medium text-foreground").children(meta.label),
                    h.p.class("truncate text-[11px] text-muted-foreground").children(subtitle),
                  ),
              );
          }),
        ),
        options.onChangeBlueskyIdentifier !== undefined &&
          options.onChangeBlueskyAppPassword !== undefined &&
          options.onSubmitConnectBluesky !== undefined &&
          h.div.class("space-y-2.5 rounded-xl border border-border bg-sidebar/60 p-3").children(
            h.p
              .class("text-xs font-medium text-foreground")
              .children("Bluesky App Password connect"),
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
        h.p
          .class("text-xs text-muted-foreground")
          .children(
            "Peal uses official OAuth 2.0 / PKCE flows (and ATProto App Passwords for Bluesky) and never stores social account passwords.",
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
        PealSelect(h, {
          id: "modal-invite-role",
          label: "Role",
          onChange: (value) => options.onChangeInviteRole(isMemberRole(value) ? value : "editor"),
          options: inviteRoleOptions,
          value: options.inviteRole,
        }),
        h.p
          .class("text-xs text-muted-foreground")
          .children("Every plan includes unlimited seats. Invitations expire after 14 days."),
      ],
      description: `Invite teammates to ${workspace.name}.`,
      footer: cancelSubmitFooter(h, {
        disabled: !canSubmit,
        onCancel: options.onClose,
        onSubmit: options.onSubmitInviteMember,
        submitLabel: "Send invitation",
      }),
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
          PealTabs(h, {
            active: options.apiKeyPreset,
            ariaLabel: "API key permission preset",
            className: "w-full",
            items: presetDescriptions.map((preset) => ({ id: preset.id, label: preset.label })),
            key: "api-key-preset-tabs",
            onSelect: options.onSelectApiKeyPreset,
          }),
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
      footer: cancelSubmitFooter(h, {
        disabled: !canSubmit,
        onCancel: options.onClose,
        onSubmit: options.onSubmitCreateApiKey,
        submitLabel: busy ? "Creating…" : "Create API key",
      }),
      onClose: options.onClose,
      open: true,
      size: "md",
      title: "Create API key",
    });
  }

  if (activeModal === "tokenReveal") {
    return PealModal(h, {
      children: [
        PealCopyField(h, {
          copied: options.copiedFieldId === "reveal-secret",
          copyAriaLabel: `Copy ${options.revealTokenLabel}`,
          copyLabel: "Copy",
          id: "modal-reveal-secret",
          inputClassName: "text-foreground",
          label: options.revealTokenLabel,
          onCopy: options.onCopyValue(
            "reveal-secret",
            options.revealTokenLabel,
            options.revealTokenValue,
          ),
          value: options.revealTokenValue,
        }),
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
      isValidOAuthRedirectUri(options.oauthRedirectUri);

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
      footer: cancelSubmitFooter(h, {
        disabled: !canSubmit,
        onCancel: options.onClose,
        onSubmit: options.onSubmitRegisterOAuthApp,
        submitLabel: busy ? "Registering…" : "Register app",
      }),
      onClose: options.onClose,
      open: true,
      title: "Register OAuth application",
    });
  }

  if (activeModal === "createWebhook") {
    const trimmedUrl = options.webhookUrl.trim();
    const canSubmit =
      !busy && trimmedUrl.startsWith("https://") && options.webhookEvents.length > 0;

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
        h.div.class("space-y-2").children(
          h.span
            .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
            .children("Events"),
          h.div.class("space-y-1.5").children(
            allWebhookEvents.map((eventName) => {
              const checked = options.webhookEvents.includes(eventName);

              return h.button
                .key(`wh-evt-${eventName}`)
                .attrs({
                  "aria-checked": checked ? "true" : "false",
                  role: "checkbox",
                  type: "button",
                })
                .class(
                  cx(
                    "flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-xs transition-colors cursor-pointer",
                    checked
                      ? "border-foreground/50 bg-card text-foreground"
                      : "border-border bg-card/70 text-muted-foreground hover:border-zinc-400 dark:hover:border-zinc-600",
                  ),
                )
                .on("click", options.onToggleWebhookEvent(eventName))
                .children(
                  h.span.class("font-mono text-[11px] font-medium").children(eventName),
                  h.span
                    .attr("aria-hidden", "true")
                    .class(
                      cx(
                        "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] font-semibold",
                        checked
                          ? "border-foreground bg-foreground text-background"
                          : "border-border bg-background text-transparent",
                      ),
                    )
                    .children("✓"),
                );
            }),
          ),
        ),
      ],
      description: "Receives signed Standard Webhooks payloads verified with HMAC-SHA256.",
      footer: cancelSubmitFooter(h, {
        disabled: !canSubmit,
        onCancel: options.onClose,
        onSubmit: options.onSubmitCreateWebhook,
        submitLabel: "Create webhook",
      }),
      onClose: options.onClose,
      open: true,
      title: "Create webhook",
    });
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
        PealSelect(h, {
          id: "modal-upload-type",
          label: "Media type",
          onChange: (value) =>
            options.onChangeUploadMediaType(isMediaTypeOption(value) ? value : "image/jpeg"),
          options: uploadMediaTypeOptions,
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
      description: "Uploaded bytes are preserved at original quality with zero re-compression.",
      footer: cancelSubmitFooter(h, {
        disabled: !canSubmit,
        onCancel: options.onClose,
        onSubmit: options.onSubmitUploadMedia,
        submitLabel: busy ? "Uploading…" : "Upload media",
      }),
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
      footer: cancelSubmitFooter(h, {
        disabled: !canConfirm,
        onCancel: options.onClose,
        onSubmit: options.onConfirmDeleteWorkspace,
        submitLabel: "Delete",
        submitVariant: "dangerSolid",
      }),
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
          PealInput(h, {
            autocomplete: "current-password",
            id: "modal-delete-acct-password",
            label: "Current password (required for password-based accounts)",
            onInput: options.onChangeDeleteAccountPassword,
            placeholder: "••••••••••••",
            type: "password",
            value: options.deleteAccountPassword ?? "",
          }),
      ],
      description:
        "Permanently removes your personal profile, OAuth sign-in links, and active sessions.",
      footer: cancelSubmitFooter(h, {
        disabled: !canConfirm,
        onCancel: options.onClose,
        onSubmit: options.onConfirmDeleteAccount,
        submitLabel: "Delete",
        submitVariant: "dangerSolid",
      }),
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
      footer: cancelSubmitFooter(h, {
        cancelLabel: "Keep plan",
        onCancel: options.onClose,
        onSubmit: options.onConfirmCancelPlan,
        submitLabel: "Confirm cancellation",
        submitVariant: "danger",
      }),
      onClose: options.onClose,
      open: true,
      title: "Cancel subscription",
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
          renderInlineAlert(h, options.twoFactorSetupError),
        parsedSecret.length > 0 &&
          PealCopyField(h, {
            copied: options.copiedFieldId === "totp-secret",
            copyAriaLabel: "Copy authenticator setup key",
            copyLabel: "Copy",
            id: "modal-totp-secret",
            inputClassName: "text-foreground",
            label: "Authenticator setup key",
            onCopy: options.onCopyValue("totp-secret", "Authenticator key", parsedSecret),
            value: parsedSecret,
          }),
        totpUri.length > 0 &&
          PealCopyField(h, {
            copied: options.copiedFieldId === "totp-uri",
            copyAriaLabel: "Copy TOTP URI",
            copyLabel: "Copy",
            id: "modal-totp-uri",
            inputClassName: "text-[11px]",
            label: "TOTP URI (otpauth://)",
            onCopy: options.onCopyValue("totp-uri", "TOTP URI", totpUri),
            value: totpUri,
          }),
        options.onChangeTwoFactorSetupCode !== undefined &&
          PealInput(h, {
            autocomplete: "one-time-code",
            id: "modal-totp-verify-code",
            inputClassName: "tracking-wider",
            inputMode: "numeric",
            label: "Enter 6-digit code from your authenticator app",
            monospace: true,
            onInput: options.onChangeTwoFactorSetupCode,
            placeholder: "123456",
            value: setupCode,
          }),
        h.p
          .class("text-xs text-muted-foreground")
          .children(
            "MFA stays inactive until you verify your first code. Recovery codes are shown immediately after verification.",
          ),
      ],
      description:
        "Add this key to 1Password, Apple Passwords, Authy, or Google Authenticator, then confirm a 6-digit code.",
      footer: cancelSubmitFooter(h, {
        disabled: !canVerify,
        onCancel: options.onClose,
        ...(options.onConfirmTwoFactorSetup !== undefined
          ? { onSubmit: options.onConfirmTwoFactorSetup }
          : {}),
        submitLabel: busy ? "Verifying…" : "Verify & enable MFA",
      }),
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
