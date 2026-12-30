import type { SocialPlatform } from "@peal/shared/Platforms";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import type { PlanTier } from "@peal/shared/Pricing";
import { extraSocialAccounts, monthlyPlanUsdCents, planRateCard } from "@peal/shared/Pricing";
import {
  cx,
  formatUsdCents,
  pealButton,
  pealCallout,
  pealCopyButton,
  pealCopyField,
  pealInput,
  pealModal,
  pealPlatformAvatar,
  pealSegmented,
  pealSelect,
  socialPlatformMeta,
} from "@peal/ui/app";
import * as Array from "effect/Array";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { LinkedInLoginKind, OAuthProvidersStatus } from "../../api/PealBackendClient.ts";
import type { ApiKeyScopePreset } from "../../app/AppHelpers.ts";
import { allApiKeyScopes, isMemberRole } from "../../app/AppHelpers.ts";
import type { SampleTeamMember, SampleWorkspace } from "../../state/WorkspaceData.ts";
import { accountLimitOnPlan, activeConnections } from "../../state/WorkspaceData.ts";
import { isPlanKnown } from "../../state/WorkspaceSections.ts";
import { allWebhookEvents, webhookEventGroups } from "../settings/WebhookEventCatalog.ts";
import { planDisplayName } from "../settings/WorkspaceSettingsViews.ts";
import { keepAccountsModal } from "./KeepAccountsModal.ts";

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
  readonly onChangeDeleteWorkspaceSlug: (value: string) => M;
  readonly onChangeInviteEmail: (value: string) => M;
  readonly onChangeInviteRole: (role: SampleTeamMember["role"]) => M;
  readonly onChangeNewWorkspaceName: (value: string) => M;
  readonly onChangeNewWorkspaceSlug: (value: string) => M;
  readonly onChangeOAuthAppName: (value: string) => M;
  readonly onChangeOAuthRedirectUri: (value: string) => M;
  readonly onChangeTwoFactorSetupCode?: (value: string) => M;
  readonly onChangeUploadAltText: (value: string) => M;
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
  readonly onCopyValue: (copied: {
    readonly fieldId: string;
    readonly label: string;
    readonly value: string;
  }) => M;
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
    description: "Everything except approving ad changes, which only an owner can do.",
    id: "all",
    label: "All",
  },
  {
    description: "Reads posts, connections, and analytics.",
    id: "readOnly",
    label: "Read only",
  },
  {
    description: "Only what you pick below. No key can approve ad changes.",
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
      title: options.eventType,
      type: "button",
    })
    .class(
      cx(
        "flex w-full cursor-pointer items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left txt-compact-small transition-fg focus-visible:shadow-borders-focus focus-visible:outline-none",
        options.checked
          ? "border-ui-border-interactive bg-ui-bg-highlight text-ui-tag-blue-text"
          : "border-ui-border-base bg-ui-bg-base text-ui-fg-base hover:bg-ui-bg-base-hover",
      ),
    )
    .on("click", options.onToggle)
    .children(
      h.span
        .attrs({ "aria-hidden": "true", "data-slot": "checkbox" })
        .class(
          cx(
            "inline-flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[3px] text-[10px] leading-none font-semibold transition-fg",
            options.checked
              ? "bg-ui-bg-interactive text-ui-fg-on-color shadow-borders-interactive-with-shadow"
              : "bg-ui-bg-base text-transparent shadow-borders-base hover:bg-ui-bg-base-hover",
          ),
        )
        .children("✓"),
      options.label,
    );

const renderCreateWebhookModal = <M>(h: Html.H<M>, options: AppModalsOptions<M>) => {
  const busy = options.submitting === true;
  const trimmedUrl = options.webhookUrl.trim();
  const urlValid = isValidHttpsUrl(trimmedUrl);
  const canSubmit = !busy && urlValid && Array.isReadonlyArrayNonEmpty(options.webhookEvents);

  return pealModal(h, {
    children: [
      renderModalForm(h, {
        canSubmit,
        children: [
          pealInput(h, {
            error:
              options.webhookUrl.length > 0 && !urlValid
                ? "Enter an address that starts with https://."
                : null,
            id: "modal-webhook-url",
            label: "Endpoint URL",
            onInput: options.onChangeWebhookUrl,
            placeholder: "https://hooks.company.example/peal-events",
            type: "url",
            value: options.webhookUrl,
          }),
          h.div.class("space-y-3").children(
            h.span.class("block txt-compact-small-plus text-ui-fg-base").children("Events"),
            Array.isReadonlyArrayEmpty(options.webhookEvents) &&
              h.p
                .attr("role", "alert")
                .class("txt-compact-xsmall text-ui-fg-error")
                .children("Pick at least one event."),
            h.div.class("space-y-3.5").children(
              webhookEventGroups.map((group) =>
                h.div
                  .key(`wh-group-${group.id}`)
                  .class("space-y-1.5")
                  .children(
                    h.p.class("txt-compact-xsmall-plus text-ui-fg-subtle").children(group.label),
                    h.div.class("grid grid-cols-1 gap-2 sm:grid-cols-2").children(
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
    footer: [
      pealButton(h, {
        children: [busy ? "Creating…" : "Create webhook"],
        disabled: !canSubmit,
        onPress: options.onSubmitCreateWebhook,
        variant: "primary",
      }),
      pealButton(h, {
        children: ["Cancel"],
        disabled: busy,
        onPress: options.onClose,
        variant: "ghost",
      }),
    ],
    onClose: options.onClose,
    open: true,
    size: "lg",
    submitting: busy,
    title: "Create webhook",
  });
};

const renderCreateWorkspaceModal = <M>(h: Html.H<M>, options: AppModalsOptions<M>) => {
  const hostPrefix = options.hostPrefix ?? "app.peal.social/";
  const busy = options.submitting === true;
  const nameValid = options.newWorkspaceName.trim().length > 0;
  const canSubmit = !busy && nameValid;

  return pealModal(h, {
    children: [
      renderModalForm(h, {
        canSubmit,
        children: [
          pealInput(h, {
            error:
              options.newWorkspaceName.length > 0 && !nameValid ? "Enter a workspace name." : null,
            id: "modal-ws-name",
            label: "Workspace name",
            onInput: options.onChangeNewWorkspaceName,
            placeholder: "Acme Studio",
            value: options.newWorkspaceName,
          }),
          h.div.class("space-y-1.5").children(
            h.label
              .attr("for", "modal-ws-slug")
              .class("block txt-compact-small-plus text-ui-fg-base")
              .children("Workspace URL"),
            h.div
              .class(
                "flex h-8 overflow-hidden rounded-md bg-ui-bg-field txt-compact-small text-ui-fg-base shadow-borders-base transition-fg hover:bg-ui-bg-field-hover focus-within:shadow-borders-interactive-with-active",
              )
              .children(
                h.span
                  .class(
                    "inline-flex max-w-[45%] items-center truncate border-r border-ui-border-base bg-ui-bg-subtle px-2.5 font-mono txt-compact-xsmall text-ui-fg-subtle select-none",
                  )
                  .children(hostPrefix),
                h.input
                  .attrs({ id: "modal-ws-slug", placeholder: "acme-studio", type: "text" })
                  .class(
                    "h-full min-w-0 flex-1 bg-transparent px-2.5 font-mono txt-compact-xsmall text-ui-fg-base placeholder:text-ui-fg-muted focus:outline-none",
                  )
                  .value(options.newWorkspaceSlug)
                  .on("input", ({ value }) => options.onChangeNewWorkspaceSlug(value)),
              ),
          ),
        ],
        onSubmit: options.onSubmitCreateWorkspace,
      }),
    ],
    footer: [
      pealButton(h, {
        children: [busy ? "Creating…" : "Create workspace"],
        disabled: !canSubmit,
        onPress: options.onSubmitCreateWorkspace,
        variant: "primary",
      }),
      pealButton(h, {
        children: ["Cancel"],
        disabled: busy,
        onPress: options.onClose,
        variant: "ghost",
      }),
    ],
    onClose: options.onClose,
    open: true,
    submitting: busy,
    title: "New workspace",
  });
};

const renderClientConnectLinkModal = <M>(h: Html.H<M>, options: AppModalsOptions<M>) => {
  const { workspace } = options;
  const busy = options.submitting === true;
  const hasLink = workspace.clientConnectLink.trim().length > 0;

  return pealModal(h, {
    children: [
      hasLink &&
        pealCopyField(h, {
          copied: options.copiedFieldId === "client-connect-link",
          id: "modal-connect-link-url",
          label: "Client link",
          onCopy: options.onCopyValue({
            fieldId: "client-connect-link",
            label: "Client link",
            value: workspace.clientConnectLink,
          }),
          value: workspace.clientConnectLink,
        }),
    ],
    description: `Anyone with this link can connect accounts to ${workspace.name}. They don't need a Peal login.`,
    footer: hasLink
      ? [
          pealButton(h, { children: ["Done"], onPress: options.onClose }),
          pealButton(h, {
            children: ["New link"],
            disabled: busy,
            onPress: options.onResetClientConnectLink,
            variant: "ghost",
          }),
        ]
      : [
          pealButton(h, {
            children: ["Generate link"],
            disabled: busy,
            focusableWhenDisabled: true,
            onPress: options.onResetClientConnectLink,
          }),
          pealButton(h, { children: ["Cancel"], onPress: options.onClose, variant: "ghost" }),
        ],
    onClose: options.onClose,
    open: true,
    submitting: busy,
    title: "Client link",
  });
};

interface ModalConnectionOption {
  readonly configured: boolean;
  readonly key: string;
  readonly label: string;
  readonly loginKind?: LinkedInLoginKind;
  readonly platform: SocialPlatform;
  readonly subtitle: string;
}

const toConnectionOption = (
  option: Omit<ModalConnectionOption, "subtitle">,
): ModalConnectionOption => ({
  ...option,
  subtitle: option.configured ? "" : "Not set up on this server",
});

type SocialProviders = OAuthProvidersStatus["social"];

const linkedInConnectionOptions = (
  provider: SocialProviders["linkedin"] | undefined,
): readonly ModalConnectionOption[] => [
  toConnectionOption({
    configured: provider?.profileConfigured ?? provider?.configured ?? true,
    key: "modal-conn-linkedin-profile",
    label: "LinkedIn Profile",
    loginKind: "linkedinProfile",
    platform: "linkedin",
  }),
  toConnectionOption({
    configured: provider?.pagesConfigured ?? provider?.configured ?? true,
    key: "modal-conn-linkedin-page",
    label: "LinkedIn Company Page",
    loginKind: "linkedinPage",
    platform: "linkedin",
  }),
];

const connectionOptionsOf = (
  providers: SocialProviders | undefined,
): readonly ModalConnectionOption[] =>
  allSocialPlatforms.flatMap((platform) => {
    if (platform === "linkedin") {
      return linkedInConnectionOptions(providers?.linkedin);
    }

    const configured = providers?.[platform]?.configured ?? true;

    return [
      toConnectionOption({
        configured,
        key: `modal-conn-${platform}`,
        label:
          platform === "tiktok" && configured
            ? "Continue with TikTok"
            : socialPlatformMeta[platform].label,
        platform,
      }),
    ];
  });

const renderBlueskyConnectForm = <M>(h: Html.H<M>, options: AppModalsOptions<M>) => {
  const busy = options.submitting === true;
  const identifier = options.blueskyIdentifier ?? "";
  const appPassword = options.blueskyAppPassword ?? "";
  const canConnect = !busy && identifier.trim().length > 0 && appPassword.trim().length > 0;

  return (
    options.onChangeBlueskyIdentifier !== undefined &&
    options.onChangeBlueskyAppPassword !== undefined &&
    options.onSubmitConnectBluesky !== undefined &&
    renderModalForm(h, {
      canSubmit: canConnect,
      children: [
        h.div.class("space-y-3 border-t border-ui-border-base pt-4").children(
          h.div.class("space-y-1").children(
            h.p
              .class("txt-compact-small-plus text-ui-fg-base")
              .children("Connect Bluesky with an App Password"),
            h.p.class("txt-compact-xsmall text-ui-fg-subtle").children(
              "Create a dedicated App Password in ",
              h.a
                .attrs({
                  "aria-describedby": "modal-add-conn-new-tab",
                  href: "https://bsky.app/settings/app-passwords",
                  rel: "noopener noreferrer",
                  target: "_blank",
                })
                .class(
                  "text-ui-fg-interactive underline underline-offset-2 transition-fg hover:text-ui-fg-interactive-hover",
                )
                .children("Bluesky Settings"),
              ". Never enter your main Bluesky account password.",
            ),
          ),
          h.div.class("grid grid-cols-1 gap-2 sm:grid-cols-2").children(
            pealInput(h, {
              id: "modal-bsky-handle",
              label: "Handle or DID",
              onInput: options.onChangeBlueskyIdentifier,
              placeholder: "studio.bsky.social",
              value: identifier,
            }),
            pealInput(h, {
              autocomplete: "off",
              id: "modal-bsky-password",
              label: "App Password",
              onInput: options.onChangeBlueskyAppPassword,
              placeholder: "xxxx-xxxx-xxxx-xxxx",
              type: "password",
              value: appPassword,
            }),
          ),
          h.div.class("flex justify-end").children(
            pealButton(h, {
              children: [busy ? "Connecting…" : "Connect Bluesky"],
              disabled: !canConnect,
              onPress: options.onSubmitConnectBluesky,
              size: "sm",
              variant: "primary",
            }),
          ),
        ),
      ],
      onSubmit: options.onSubmitConnectBluesky,
    })
  );
};

const renderConnectionTermsNote = <M>(h: Html.H<M>) =>
  h.p.class("txt-compact-xsmall text-ui-fg-subtle").children(
    "You sign in on each network, so Peal never sees your password. Connecting YouTube is subject to the ",
    h.a
      .attrs({
        "aria-describedby": "modal-add-conn-new-tab",
        href: "https://www.youtube.com/t/terms",
        rel: "noopener noreferrer",
        target: "_blank",
      })
      .class(
        "text-ui-fg-interactive underline underline-offset-2 transition-fg hover:text-ui-fg-interactive-hover",
      )
      .children("YouTube Terms of Service"),
    " and ",
    h.a
      .attrs({
        "aria-describedby": "modal-add-conn-new-tab",
        href: "https://policies.google.com/privacy",
        rel: "noopener noreferrer",
        target: "_blank",
      })
      .class(
        "text-ui-fg-interactive underline underline-offset-2 transition-fg hover:text-ui-fg-interactive-hover",
      )
      .children("Google Privacy Policy"),
    "; revoke Google access anytime in ",
    h.a
      .attrs({
        "aria-describedby": "modal-add-conn-new-tab",
        href: "https://myaccount.google.com/permissions",
        rel: "noopener noreferrer",
        target: "_blank",
      })
      .class(
        "text-ui-fg-interactive underline underline-offset-2 transition-fg hover:text-ui-fg-interactive-hover",
      )
      .children("Google Account Security Settings"),
    ".",
    h.span.attr("id", "modal-add-conn-new-tab").class("sr-only").children(" (opens in new tab)"),
  );

const renderAddConnectionModal = <M>(h: Html.H<M>, options: AppModalsOptions<M>) => {
  const busy = options.submitting === true;

  const connectionOptions = connectionOptionsOf(options.oauthProviders?.social);

  const plan = planRateCard[options.workspace.planTier];
  const nextAccountCostsExtra =
    extraSocialAccounts(
      options.workspace.planTier,
      activeConnections(options.workspace).length + 1,
    ) > 0;

  return pealModal(h, {
    children: [
      !isPlanKnown(options.workspace) &&
        pealCallout(h, {
          body: `On Scale, each account past ${String(planRateCard.scale.includedSocialAccounts ?? 0)} adds ${formatUsdCents(planRateCard.scale.extraSocialAccountUsdCents ?? 0)} a month (+ applicable tax).`,
          key: "account-price-unknown",
          title: "Peal hasn't loaded this workspace's plan",
        }),
      nextAccountCostsExtra &&
        pealCallout(h, {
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
                ? "flex cursor-pointer items-center gap-2.5 rounded-lg border border-ui-border-base bg-ui-bg-base px-3 py-2.5 text-left transition-fg hover:border-ui-border-strong hover:bg-ui-bg-base-hover focus-visible:shadow-borders-focus focus-visible:outline-none"
                : "flex cursor-not-allowed items-center gap-2.5 rounded-lg border border-ui-border-base bg-ui-bg-disabled px-3 py-2.5 text-left opacity-60",
            );

          const button = option.configured
            ? buttonBase.on("click", options.onConnectPlatform(option.platform, option.loginKind))
            : buttonBase;

          return button.children(
            pealPlatformAvatar(h, { platform: option.platform }),
            h.div
              .class("min-w-0")
              .children(
                h.p
                  .class(
                    cx(
                      "txt-compact-small-plus break-words",
                      option.configured ? "text-ui-fg-base" : "text-ui-fg-disabled",
                    ),
                  )
                  .children(option.label),
                option.subtitle.length > 0 &&
                  h.p
                    .class("truncate txt-compact-xsmall text-ui-fg-subtle")
                    .children(option.subtitle),
              ),
          );
        }),
      ),
      renderBlueskyConnectForm(h, options),
      renderConnectionTermsNote(h),
    ],
    footer: [
      pealButton(h, {
        children: ["Cancel"],
        disabled: busy,
        onPress: options.onClose,
        variant: "ghost",
      }),
    ],
    onClose: options.onClose,
    open: true,
    size: "md",
    submitting: busy,
    title: "Add connection",
  });
};

const renderInviteMemberModal = <M>(h: Html.H<M>, options: AppModalsOptions<M>) => {
  const busy = options.submitting === true;
  const emailValid = EMAIL_ADDRESS_RE.test(options.inviteEmail.trim());
  const canSubmit = !busy && emailValid;

  return pealModal(h, {
    children: [
      renderModalForm(h, {
        canSubmit,
        children: [
          pealInput(h, {
            error:
              options.inviteEmail.length > 0 && !emailValid ? "Enter a valid email address." : null,
            id: "modal-invite-email",
            label: "Email address",
            onInput: options.onChangeInviteEmail,
            placeholder: "teammate@company.example",
            type: "email",
            value: options.inviteEmail,
          }),
          pealSelect(h, {
            id: "modal-invite-role",
            label: "Role",
            onChange: (value) => options.onChangeInviteRole(isMemberRole(value) ? value : "editor"),
            options: [
              { label: "Editor: draft, schedule, and publish", value: "editor" },
              { label: "Approver: review and approve posts", value: "approver" },
              { label: "Owner: full access and ad approvals", value: "owner" },
            ],
            value: options.inviteRole,
          }),
        ],
        onSubmit: options.onSubmitInviteMember,
      }),
    ],
    footer: [
      pealButton(h, {
        children: [busy ? "Sending…" : "Send invitation"],
        disabled: !canSubmit,
        onPress: options.onSubmitInviteMember,
        variant: "primary",
      }),
      pealButton(h, {
        children: ["Cancel"],
        disabled: busy,
        onPress: options.onClose,
        variant: "ghost",
      }),
    ],
    onClose: options.onClose,
    open: true,
    submitting: busy,
    title: "Invite member",
  });
};

const renderApiKeyScopes = <M>(h: Html.H<M>, options: AppModalsOptions<M>) =>
  h.div.class("space-y-1.5").children(
    h.span.class("block txt-compact-small-plus text-ui-fg-base").children("Scopes"),
    h.div.class("flex flex-wrap gap-1.5").children(
      allApiKeyScopes.map((scope) => {
        const selected = options.apiKeyScopes.includes(scope);

        return h.button
          .key(`scope-toggle-${scope}`)
          .attrs({ "aria-pressed": selected ? "true" : "false", type: "button" })
          .class(
            cx(
              "cursor-pointer rounded-lg border px-2.5 py-1 font-mono txt-compact-xsmall-plus transition-fg pointer-coarse:min-h-10 focus-visible:shadow-borders-focus focus-visible:outline-none",
              selected
                ? "border-ui-border-interactive bg-ui-bg-highlight text-ui-tag-blue-text"
                : "border-ui-border-base bg-ui-bg-base text-ui-fg-subtle hover:bg-ui-bg-base-hover hover:text-ui-fg-base",
            ),
          )
          .on("click", options.onToggleApiKeyScope(scope))
          .children(scope);
      }),
    ),
    Array.isReadonlyArrayEmpty(options.apiKeyScopes) &&
      h.p
        .attr("role", "alert")
        .class("txt-compact-xsmall text-ui-fg-error")
        .children("Pick at least one scope."),
  );

const renderCreateApiKeyModal = <M>(h: Html.H<M>, options: AppModalsOptions<M>) => {
  const busy = options.submitting === true;
  const nameValid = options.apiKeyName.trim().length >= 2;
  const hasScope = Array.isReadonlyArrayNonEmpty(options.apiKeyScopes);
  const canSubmit = !busy && nameValid && hasScope;

  return pealModal(h, {
    children: [
      renderModalForm(h, {
        canSubmit,
        children: [
          pealInput(h, {
            error:
              options.apiKeyName.length > 0 && !nameValid ? "Enter at least 2 characters." : null,
            id: "modal-api-key-name",
            label: "Name",
            onInput: options.onChangeApiKeyName,
            placeholder: "Release script",
            value: options.apiKeyName,
          }),
          h.div.class("space-y-2").children(
            h.span.class("block txt-compact-small-plus text-ui-fg-base").children("Permissions"),
            h.div.children(
              pealSegmented(h, {
                ariaLabel: "API key permission preset",
                items: presetDescriptions.map((preset) => ({
                  children: [preset.label],
                  id: preset.id,
                })),
                onSelect: options.onSelectApiKeyPreset,
                value: options.apiKeyPreset,
              }),
            ),
            h.p
              .class("txt-compact-xsmall text-ui-fg-subtle")
              .children(
                presetDescriptions.find((preset) => preset.id === options.apiKeyPreset)
                  ?.description ?? "",
              ),
          ),
          options.apiKeyPreset === "restricted" && renderApiKeyScopes(h, options),
        ],
        onSubmit: options.onSubmitCreateApiKey,
      }),
    ],
    footer: [
      pealButton(h, {
        children: [busy ? "Creating…" : "Create API key"],
        disabled: !canSubmit,
        onPress: options.onSubmitCreateApiKey,
        variant: "primary",
      }),
      pealButton(h, {
        children: ["Cancel"],
        disabled: busy,
        onPress: options.onClose,
        variant: "ghost",
      }),
    ],
    onClose: options.onClose,
    open: true,
    size: "md",
    submitting: busy,
    title: "Create API key",
  });
};

const renderTokenRevealModal = <M>(h: Html.H<M>, options: AppModalsOptions<M>) =>
  pealModal(h, {
    children: [
      pealCopyField(h, {
        copied: options.copiedFieldId === "reveal-secret",
        hideLabel: true,
        id: "modal-reveal-secret",
        label: options.revealTokenLabel,
        onCopy: options.onCopyValue({
          fieldId: "reveal-secret",
          label: options.revealTokenLabel,
          value: options.revealTokenValue,
        }),
        value: options.revealTokenValue,
      }),
    ],
    description: "Copy it now. Peal won't show it again.",
    footer: [pealButton(h, { children: ["Done"], onPress: options.onClose })],
    dismissOnEscape: false,
    dismissOnOutsidePress: false,
    onClose: options.onClose,
    open: true,
    title: options.revealTokenLabel,
  });

const renderRegisterOAuthAppModal = <M>(h: Html.H<M>, options: AppModalsOptions<M>) => {
  const busy = options.submitting === true;
  const nameValid = options.oauthAppName.trim().length >= 2;
  const redirectValid = isValidOAuthRedirect(options.oauthRedirectUri);
  const canSubmit = !busy && nameValid && redirectValid;

  return pealModal(h, {
    children: [
      renderModalForm(h, {
        canSubmit,
        children: [
          pealInput(h, {
            error:
              options.oauthAppName.length > 0 && !nameValid ? "Enter at least 2 characters." : null,
            id: "modal-oauth-name",
            label: "Application name",
            onInput: options.onChangeOAuthAppName,
            placeholder: "Internal Editorial Bot",
            value: options.oauthAppName,
          }),
          pealInput(h, {
            error:
              options.oauthRedirectUri.length > 0 && !redirectValid
                ? "Use an https:// URL (or http://localhost for local development)."
                : null,
            id: "modal-oauth-redirect",
            label: "Redirect URI",
            onInput: options.onChangeOAuthRedirectUri,
            placeholder: "https://cms.company.example/oauth/callback",
            type: "url",
            value: options.oauthRedirectUri,
          }),
        ],
        onSubmit: options.onSubmitRegisterOAuthApp,
      }),
    ],
    footer: [
      pealButton(h, {
        children: [busy ? "Registering…" : "Register app"],
        disabled: !canSubmit,
        onPress: options.onSubmitRegisterOAuthApp,
        variant: "primary",
      }),
      pealButton(h, {
        children: ["Cancel"],
        disabled: busy,
        onPress: options.onClose,
        variant: "ghost",
      }),
    ],
    onClose: options.onClose,
    open: true,
    submitting: busy,
    title: "Register app",
  });
};

const renderUploadMediaModal = <M>(h: Html.H<M>, options: AppModalsOptions<M>) => {
  const busy = options.submitting === true;
  const canSubmit = !busy && options.uploadFilename.trim().length > 0;

  return pealModal(h, {
    children: [
      renderModalForm(h, {
        canSubmit,
        children: [
          h.div.class("space-y-1.5").children(
            h.label
              .attr("for", "modal-upload-file")
              .class("block txt-compact-small-plus text-ui-fg-base")
              .children("File"),
            h.input
              .attr("id", "modal-upload-file")
              .attr("type", "file")
              .attr("accept", "image/*,video/mp4,video/quicktime,application/pdf")
              .class(
                "block w-full cursor-pointer rounded-lg border border-dashed border-ui-border-strong bg-ui-bg-subtle p-6 txt-compact-small text-ui-fg-subtle transition-fg hover:bg-ui-bg-subtle-hover focus-visible:shadow-borders-focus focus-visible:outline-none file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-ui-bg-base file:px-3 file:py-1.5 file:txt-compact-small-plus file:text-ui-fg-base file:shadow-buttons-neutral hover:file:bg-ui-bg-base-hover",
              )
              .on("change", () => options.onPickUploadFile ?? options.onSubmitUploadMedia),
          ),
          pealInput(h, {
            id: "modal-upload-alt",
            label: "Alt text",
            onInput: options.onChangeUploadAltText,
            placeholder: "What the picture shows, for screen readers",
            value: options.uploadAltText,
          }),
        ],
        onSubmit: options.onSubmitUploadMedia,
      }),
    ],
    footer: [
      pealButton(h, {
        children: [busy ? "Uploading…" : "Upload"],
        disabled: !canSubmit,
        onPress: options.onSubmitUploadMedia,
        variant: "primary",
      }),
      pealButton(h, {
        children: ["Cancel"],
        disabled: busy,
        onPress: options.onClose,
        variant: "ghost",
      }),
    ],
    onClose: options.onClose,
    open: true,
    submitting: busy,
    title: "Upload media",
  });
};

const renderDeleteWorkspaceModal = <M>(h: Html.H<M>, options: AppModalsOptions<M>) => {
  const { workspace } = options;
  const busy = options.submitting === true;
  const slugMatches = options.deleteWorkspaceSlugConfirm.trim() === workspace.slug;
  const canConfirm = !busy && slugMatches;
  const planKnown = isPlanKnown(workspace);
  const hasPaidPlan =
    planKnown && workspace.planTier !== "free" && workspace.planTier !== "selfHosted";
  const activePlanName = planDisplayName[workspace.planTier];

  return pealModal(h, {
    children: [
      renderModalForm(h, {
        canSubmit: canConfirm,
        children: [
          hasPaidPlan &&
            pealCallout(h, {
              body: `Deleting this workspace immediately cancels its ${activePlanName} subscription without waiting for the end of the billing period and without a refund for unused time. To withdraw within 14 days for a full refund, use Settings > Billing first.`,
              key: "delete-workspace-paid-plan-warning",
              title: `Active ${activePlanName} subscription ends immediately without refund`,
            }),
          !planKnown &&
            pealCallout(h, {
              body: "If this workspace has a paid plan, deleting it ends that plan now, without a refund for unused time. To withdraw within 14 days for a full refund, use Settings > Billing first.",
              key: "delete-workspace-plan-unknown",
              title: "Peal hasn't loaded this workspace's plan",
            }),
          pealInput(h, {
            error:
              options.deleteWorkspaceSlugConfirm.length > 0 && !slugMatches
                ? `Type "${workspace.slug}" exactly to match.`
                : null,
            id: "modal-delete-ws-slug",
            label: `Type "${workspace.slug}" to confirm`,
            onInput: options.onChangeDeleteWorkspaceSlug,
            placeholder: workspace.slug,
            value: options.deleteWorkspaceSlugConfirm,
          }),
        ],
        onSubmit: options.onConfirmDeleteWorkspace,
      }),
    ],
    description: `Deletes ${workspace.name} with its posts, accounts, and analytics. This can't be undone.`,
    footer: [
      pealButton(h, {
        children: [busy ? "Deleting…" : "Delete"],
        disabled: !canConfirm,
        onPress: options.onConfirmDeleteWorkspace,
        variant: "danger",
      }),
      pealButton(h, {
        children: ["Cancel"],
        disabled: busy,
        onPress: options.onClose,
        variant: "ghost",
      }),
    ],
    onClose: options.onClose,
    open: true,
    submitting: busy,
    title: "Delete workspace",
  });
};

const renderDeleteAccountModal = <M>(h: Html.H<M>, options: AppModalsOptions<M>) => {
  const busy = options.submitting === true;
  const phraseMatches = options.deleteAccountConfirm.trim().toLowerCase() === "delete my account";
  const canConfirm = !busy && phraseMatches;

  return pealModal(h, {
    children: [
      renderModalForm(h, {
        canSubmit: canConfirm,
        children: [
          pealInput(h, {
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
                .class("block txt-compact-small-plus text-ui-fg-base")
                .children("Current password, if you have one"),
              h.input
                .attrs({
                  autocomplete: "current-password",
                  id: "modal-delete-acct-password",
                  placeholder: "••••••••••••",
                  type: "password",
                })
                .class(
                  "h-8 w-full rounded-md bg-ui-bg-field px-2.5 txt-compact-small text-ui-fg-base shadow-borders-base transition-fg placeholder:text-ui-fg-muted hover:bg-ui-bg-field-hover focus:shadow-borders-interactive-with-active focus:outline-none",
                )
                .value(options.deleteAccountPassword ?? "")
                .on("input", ({ value }) => options.onChangeDeleteAccountPassword?.(value)),
            ),
        ],
        onSubmit: options.onConfirmDeleteAccount,
      }),
    ],
    description:
      "Deletes your account and signs you out everywhere. If you're the only owner of a workspace, delete it or make someone else an owner first.",
    footer: [
      pealButton(h, {
        children: [busy ? "Deleting…" : "Delete"],
        disabled: !canConfirm,
        onPress: options.onConfirmDeleteAccount,
        variant: "danger",
      }),
      pealButton(h, {
        children: ["Cancel"],
        disabled: busy,
        onPress: options.onClose,
        variant: "ghost",
      }),
    ],
    onClose: options.onClose,
    open: true,
    submitting: busy,
    title: "Delete account",
  });
};

const renderKeepAccountsModal = <M>(h: Html.H<M>, options: AppModalsOptions<M>) => {
  const { workspace } = options;
  const busy = options.submitting === true;
  if (options.onConfirmKeptAccounts === undefined || options.onToggleKeptAccount === undefined) {
    return null;
  }

  const tier = options.keepAccountsTier ?? "free";

  return keepAccountsModal(h, {
    keptAccountIds: options.keptAccountIds ?? [],
    onClose: options.onClose,
    onConfirm: options.onConfirmKeptAccounts,
    onToggle: options.onToggleKeptAccount,
    planName: planDisplayName[tier],
    submitting: busy,
    tier,
    workspace,
  });
};

const renderCheckoutTerms = <M>(h: Html.H<M>, options: AppModalsOptions<M>) => {
  const accepted = options.checkoutTermsAccepted === true;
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
        "mt-0.5 inline-flex h-[15px] w-[15px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] text-[10px] leading-none font-semibold transition-fg focus-visible:shadow-borders-interactive-with-focus focus-visible:outline-none",
        accepted
          ? "bg-ui-bg-interactive text-ui-fg-on-color shadow-borders-interactive-with-shadow"
          : "bg-ui-bg-base text-transparent shadow-borders-base hover:bg-ui-bg-base-hover",
      ),
    );

  return h.div
    .class(
      "flex items-start gap-2.5 rounded-lg border border-ui-border-base bg-ui-bg-base p-3 txt-small text-ui-fg-base",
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
            "font-medium text-ui-fg-interactive underline underline-offset-2 transition-fg hover:text-ui-fg-interactive-hover",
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
            "font-medium text-ui-fg-interactive underline underline-offset-2 transition-fg hover:text-ui-fg-interactive-hover",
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
    );
};

const renderConfirmCheckoutModal = <M>(h: Html.H<M>, options: AppModalsOptions<M>) => {
  const { workspace } = options;
  const busy = options.submitting === true;
  const tier = options.checkoutConfirmTier ?? "pro";
  const planName = planDisplayName[tier];
  const ent = planRateCard[tier];
  const connectedCount = activeConnections(workspace).length;
  const extraCount = extraSocialAccounts(tier, connectedCount);
  const totalMonthlyCents = monthlyPlanUsdCents(tier, connectedCount);
  const accepted = options.checkoutTermsAccepted === true;
  const canContinue = !busy && accepted;
  return pealModal(h, {
    children: [
      h.div
        .class(
          "space-y-2 rounded-lg border border-ui-border-base bg-ui-bg-subtle px-4 py-3 txt-small text-ui-fg-subtle",
        )
        .children(
          h.div
            .class("flex items-baseline justify-between gap-3")
            .children(
              h.span.class("txt-compact-small-plus text-ui-fg-base").children(`${planName} plan`),
              h.span
                .class("font-mono txt-compact-small-plus tabular-nums text-ui-fg-base")
                .children(`${formatUsdCents(totalMonthlyCents)}/month USD`),
            ),
          extraCount > 0 &&
            ent.extraSocialAccountUsdCents !== null &&
            h.p.children(
              `Includes ${String(ent.includedSocialAccounts ?? 0)} social accounts (${formatUsdCents(ent.monthlyPriceUsdCents)}/mo) plus ${String(extraCount)} extra at ${formatUsdCents(ent.extraSocialAccountUsdCents)}/mo each.`,
            ),
          h.p.children(
            "Plus applicable tax. Sold through Link, LLC (a Stripe company) as merchant of record. Checkout shows the final total including tax before you pay.",
          ),
          h.p.children(
            "Monthly auto-renewal with no fixed term. Cancel anytime online in Settings → Billing (stops renewal at period end).",
          ),
          h.p.children(
            "14-day consumer right of withdrawal: consumers can withdraw within 14 days of subscribing for an immediate end and full refund with no fee (French Consumer Code, Art. L221-18). Using Peal during those 14 days does not waive this right.",
          ),
        ),
      renderCheckoutTerms(h, options),
    ],
    description: `Review your ${planName} subscription terms for ${workspace.name} before continuing to Stripe Checkout.`,
    footer: [
      pealButton(h, {
        ariaBusy: busy,
        children: ["Continue to payment"],
        disabled: !canContinue,
        ...(options.onConfirmCheckoutPlan !== undefined
          ? { onPress: options.onConfirmCheckoutPlan }
          : {}),
        variant: "primary",
      }),
      pealButton(h, {
        children: ["Cancel"],
        disabled: busy,
        onPress: options.onClose,
        variant: "ghost",
      }),
    ],
    onClose: options.onClose,
    open: true,
    submitting: busy,
    title: `Subscribe to ${planName}`,
  });
};

/** When the paid period ends, or `null` when neither the plan nor an invoice says so. */
const cancellationEndOf = (workspace: SampleWorkspace): string | null =>
  workspace.billingPeriodEnd ||
  (workspace.invoices.find((invoice) => invoice.status === "upcoming")?.date ?? null);

const confirmationEmailOf = <M>(options: AppModalsOptions<M>): string | null =>
  options.accountEmail?.trim() ||
  options.workspace.members.find((member) => member.role === "owner")?.email.trim() ||
  null;

const renderPausedAccountsCallout = <M>(
  h: Html.H<M>,
  options: AppModalsOptions<M>,
  { freeAccounts, pausedOnFree }: { readonly freeAccounts: number; readonly pausedOnFree: number },
) =>
  pealCallout(h, {
    ...(options.onChooseAccountsToKeep !== undefined && freeAccounts > 0
      ? {
          action: [
            pealButton(h, {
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
  });

const renderCancelPlanModal = <M>(h: Html.H<M>, options: AppModalsOptions<M>) => {
  const { workspace } = options;
  const busy = options.submitting === true;
  const freeAccounts = accountLimitOnPlan(workspace, "free") ?? 0;
  const pausedOnFree = workspace.connections.length - freeAccounts;
  const planName = planDisplayName[workspace.planTier];
  const effectiveEndLabel = cancellationEndOf(workspace);
  const confirmationEmail = confirmationEmailOf(options);

  return pealModal(h, {
    children: [
      h.div
        .class(
          "space-y-1.5 rounded-lg border border-ui-border-base bg-ui-bg-subtle px-4 py-3 txt-small text-ui-fg-subtle",
        )
        .children(
          h.p
            .class("txt-compact-small-plus text-ui-fg-base")
            .children(`Plan: ${workspace.name} — Peal Cloud ${planName} plan`),
          h.p.children(
            effectiveEndLabel !== null
              ? `Effective termination: end of current billing period (${effectiveEndLabel}). No further renewals will be billed.`
              : "Effective termination: end of the current billing period. No further renewals will be billed.",
          ),
          confirmationEmail !== null &&
            h.p.children(`A cancellation confirmation will be emailed to ${confirmationEmail}.`),
        ),
      pausedOnFree > 0 && renderPausedAccountsCallout(h, options, { freeAccounts, pausedOnFree }),
      h.p
        .class("txt-small text-ui-fg-subtle")
        .children("Posts, drafts, and analytics exports stay."),
    ],
    footer: [
      pealButton(h, {
        ariaBusy: busy,
        children: ["Confirm cancellation"],
        disabled: busy,
        onPress: options.onConfirmCancelPlan,
        variant: "danger",
      }),
      pealButton(h, {
        children: ["Keep plan"],
        disabled: busy,
        onPress: options.onClose,
        variant: "ghost",
      }),
    ],
    onClose: options.onClose,
    open: true,
    submitting: busy,
    title: "Cancel subscription",
  });
};

const withdrawalDraftOf = <M>(options: AppModalsOptions<M>) => {
  const email = options.withdrawConsumerEmail ?? "";
  const name = options.withdrawConsumerName ?? "";

  return {
    email,
    emailValid: EMAIL_ADDRESS_RE.test(email.trim()),
    name,
    nameValid: name.trim().length > 0,
  };
};

const renderWithdrawFields = <M>(
  h: Html.H<M>,
  options: AppModalsOptions<M>,
  draft: ReturnType<typeof withdrawalDraftOf>,
) =>
  [
    options.onChangeWithdrawName !== undefined &&
      pealInput(h, {
        autocomplete: "name",
        error: draft.name.length > 0 && !draft.nameValid ? "Enter your full name." : null,
        id: "modal-withdraw-name",
        label: "Full name",
        onInput: options.onChangeWithdrawName,
        placeholder: "Your full name",
        type: "text",
        value: draft.name,
      }),
    options.onChangeWithdrawEmail !== undefined &&
      pealInput(h, {
        autocomplete: "email",
        error: draft.email.length > 0 && !draft.emailValid ? "Enter a valid email address." : null,
        id: "modal-withdraw-email",
        label: "Email for timestamped acknowledgment",
        onInput: options.onChangeWithdrawEmail,
        placeholder: "you@example.com",
        type: "email",
        value: draft.email,
      }),
  ] as const;

const renderWithdrawContractModal = <M>(h: Html.H<M>, options: AppModalsOptions<M>) => {
  const { workspace } = options;
  const busy = options.submitting === true;
  const draft = withdrawalDraftOf(options);
  const canConfirm = !busy && draft.nameValid && draft.emailValid;
  const withdrawPlanName = planDisplayName[workspace.planTier];
  const withdrawBody = [
    options.withdrawError !== undefined &&
      options.withdrawError !== null &&
      pealCallout(h, {
        body: options.withdrawError,
        key: "withdraw-error",
        title: "Withdrawal failed",
        tone: "danger",
      }),
    h.div
      .class(
        "space-y-1.5 rounded-lg border border-ui-border-base bg-ui-bg-subtle px-4 py-3 txt-small text-ui-fg-subtle",
      )
      .children(
        h.p
          .class("txt-compact-small-plus text-ui-fg-base")
          .children(`Contract: ${workspace.name} — Peal Cloud ${withdrawPlanName} plan`),
        h.p.children(
          "Confirming ends the paid plan immediately, moves the workspace to Free (keeping all posts and drafts), refunds everything you paid for this subscription to your original payment method with no fee, and emails you a timestamped acknowledgment right away.",
        ),
      ),
    ...renderWithdrawFields(h, options, draft),
  ];

  return pealModal(h, {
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
      pealButton(h, {
        ariaBusy: busy,
        children: ["Confirm withdrawal"],
        disabled: !canConfirm,
        ...(options.onConfirmWithdrawContract !== undefined
          ? { onPress: options.onConfirmWithdrawContract }
          : {}),
        variant: "danger",
      }),
      pealButton(h, {
        children: ["Keep plan"],
        disabled: busy,
        onPress: options.onClose,
        variant: "ghost",
      }),
    ],
    onClose: options.onClose,
    open: true,
    submitting: busy,
    title: "Withdraw from contract",
  });
};

const totpSecretOf = (totpUri: string): string => {
  try {
    return new URL(totpUri).searchParams.get("secret") ?? "";
  } catch {
    return "";
  }
};

const renderSetupCodeField = <M>(h: Html.H<M>, options: AppModalsOptions<M>) => {
  const setupCode = options.twoFactorSetupCode ?? "";
  const showCodeError = setupCode.length > 0 && setupCode.trim().length < 6;

  return h.div.class("space-y-1.5").children(
    h.label
      .attr("for", "modal-totp-verify-code")
      .class("block txt-compact-small-plus text-ui-fg-base")
      .children("6-digit code from the app"),
    h.input
      .attrs({
        "aria-describedby": showCodeError ? "modal-totp-verify-code-error" : undefined,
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
          "h-8 w-full rounded-md bg-ui-bg-field px-2.5 font-mono txt-compact-small tracking-wider text-ui-fg-base transition-fg placeholder:text-ui-fg-muted hover:bg-ui-bg-field-hover focus:outline-none",
          showCodeError
            ? "shadow-borders-error"
            : "shadow-borders-base focus:shadow-borders-interactive-with-active",
        ),
      )
      .value(setupCode)
      .on("input", ({ value }) => options.onChangeTwoFactorSetupCode?.(value)),
    showCodeError &&
      h.p
        .attrs({ id: "modal-totp-verify-code-error", role: "alert" })
        .class("txt-compact-xsmall text-ui-fg-error")
        .children("Enter all 6 digits."),
  );
};

const renderTwoFactorSetupModal = <M>(h: Html.H<M>, options: AppModalsOptions<M>) => {
  const busy = options.submitting === true;
  const totpUri = options.twoFactorTotpUri ?? "";
  const parsedSecret = totpSecretOf(totpUri);
  const canVerify = !busy && (options.twoFactorSetupCode ?? "").trim().length >= 6;
  const twoFactorBody = [
    options.twoFactorSetupError !== undefined &&
      options.twoFactorSetupError !== null &&
      pealCallout(h, {
        body: options.twoFactorSetupError,
        key: "two-factor-setup-error",
        title: "Verification failed",
        tone: "danger",
      }),
    parsedSecret.length > 0 &&
      pealCopyField(h, {
        copied: options.copiedFieldId === "totp-secret",
        id: "modal-totp-secret",
        label: "Setup key",
        onCopy: options.onCopyValue({
          fieldId: "totp-secret",
          label: "Setup key",
          value: parsedSecret,
        }),
        value: parsedSecret,
      }),
    totpUri.length > 0 &&
      pealCopyField(h, {
        copied: options.copiedFieldId === "totp-uri",
        id: "modal-totp-uri",
        label: "Or the setup link",
        onCopy: options.onCopyValue({ fieldId: "totp-uri", label: "Setup link", value: totpUri }),
        value: totpUri,
      }),
    renderSetupCodeField(h, options),
  ];

  return pealModal(h, {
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
      "Add the key to your authenticator app or password manager, then enter the code it shows.",
    footer: [
      pealButton(h, {
        children: [busy ? "Verifying…" : "Turn on"],
        disabled: !canVerify,
        ...(options.onConfirmTwoFactorSetup !== undefined
          ? { onPress: options.onConfirmTwoFactorSetup }
          : {}),
        variant: "primary",
      }),
      pealButton(h, {
        children: ["Cancel"],
        disabled: busy,
        onPress: options.onClose,
        variant: "ghost",
      }),
    ],
    dismissOnEscape: false,
    dismissOnOutsidePress: false,
    onClose: options.onClose,
    open: true,
    submitting: busy,
    title: "Set up authenticator app",
  });
};

const renderRecoveryCodesModal = <M>(h: Html.H<M>, options: AppModalsOptions<M>) => {
  const joinedCodes = options.recoveryCodes.join("\n");

  return pealModal(h, {
    children: [
      h.div
        .class("grid grid-cols-2 gap-2")
        .children(
          options.recoveryCodes.map((code) =>
            h.div
              .key(code)
              .class(
                "rounded-md border border-ui-border-base bg-ui-bg-subtle px-3 py-2 text-center font-mono txt-compact-xsmall-plus text-ui-fg-base",
              )
              .children(code),
          ),
        ),
      pealCopyButton(h, {
        ariaLabel: "Copy all recovery codes",
        copied: options.copiedFieldId === "recovery-codes",
        label: "Copy all",
        onCopy: options.onCopyValue({
          fieldId: "recovery-codes",
          label: "Recovery codes",
          value: joinedCodes,
        }),
      }),
    ],
    description:
      "Each code signs you in once if you lose your authenticator app. Save them in a password manager. Earlier codes no longer work.",
    footer: [
      pealButton(h, {
        children: ["Done"],
        onPress: options.onClose,
        variant: "primary",
      }),
    ],
    dismissOnEscape: false,
    dismissOnOutsidePress: false,
    onClose: options.onClose,
    open: true,
    title: "Recovery codes",
  });
};

/** Renders the active centered minimalist modal for creation, sharing, reveals, and destructive guards. */
export const appModals = <M>(h: Html.H<M>, options: AppModalsOptions<M>) => {
  const renderByModal = {
    none: () => null,
    createWorkspace: () => renderCreateWorkspaceModal(h, options),
    clientConnectLink: () => renderClientConnectLinkModal(h, options),
    addConnection: () => renderAddConnectionModal(h, options),
    inviteMember: () => renderInviteMemberModal(h, options),
    createApiKey: () => renderCreateApiKeyModal(h, options),
    tokenReveal: () => renderTokenRevealModal(h, options),
    registerOAuthApp: () => renderRegisterOAuthAppModal(h, options),
    createWebhook: () => renderCreateWebhookModal(h, options),
    uploadMedia: () => renderUploadMediaModal(h, options),
    deleteWorkspace: () => renderDeleteWorkspaceModal(h, options),
    deleteAccount: () => renderDeleteAccountModal(h, options),
    keepAccounts: () => renderKeepAccountsModal(h, options),
    confirmCheckout: () => renderConfirmCheckoutModal(h, options),
    cancelPlan: () => renderCancelPlanModal(h, options),
    withdrawContract: () => renderWithdrawContractModal(h, options),
    twoFactorSetup: () => renderTwoFactorSetupModal(h, options),
    recoveryCodes: () => renderRecoveryCodesModal(h, options),
  } satisfies Record<ActiveModalKind, () => unknown>;

  return renderByModal[options.activeModal]();
};
