import { PealBadge, PealButton, PealCard, PealInput, PealMarkSvg } from "@peal/ui/app";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { renderInlineAlert } from "../shared/FeatureHelpers.ts";

const renderAuthShell = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  options: {
    readonly children: C;
    readonly header?: {
      readonly idPrefix: string;
      readonly subtitle: string;
      readonly title: string;
    };
  },
) =>
  h.main
    .class(
      "min-h-screen flex items-center justify-center bg-neutral-100 px-4 py-10 dark:bg-zinc-950",
    )
    .children(
      h.div
        .class("w-full max-w-md space-y-5")
        .children(
          options.header !== undefined &&
            h.div
              .class("text-center space-y-1.5")
              .children(
                h.div
                  .class("mx-auto flex h-10 w-10 items-center justify-center")
                  .children(PealMarkSvg(h, { idPrefix: options.header.idPrefix, size: 32 })),
                h.h1
                  .class("text-xl font-semibold tracking-tight text-foreground")
                  .children(options.header.title),
                h.p.class("text-sm text-muted-foreground").children(options.header.subtitle),
              ),
          PealCard(h, { children: options.children }),
        ),
    );

const renderAuthDivider = <M>(h: Html.H<M>, label: string, extraClass = "") =>
  h.div
    .class(`flex items-center gap-3${extraClass ? ` ${extraClass}` : ""}`)
    .children(
      h.div.class("h-px flex-1 bg-border"),
      h.span.class("text-[11px] uppercase tracking-wider text-muted-foreground").children(label),
      h.div.class("h-px flex-1 bg-border"),
    );

export interface AuthViewOptions<M> {
  readonly authEmail: string;
  readonly authError: string | null;
  readonly authName: string;
  readonly authNotice?: string | null;
  readonly authPassword: string;
  readonly authSamlDomain: string;
  readonly authSubmitting: boolean;
  readonly githubEnabled: boolean;
  readonly googleEnabled: boolean;
  readonly mode: "login" | "signup";
  readonly onCancelTwoFactor: M;
  readonly onChangeEmail: (value: string) => M;
  readonly onChangeName: (value: string) => M;
  readonly onChangePassword: (value: string) => M;
  readonly onChangeSamlDomain: (value: string) => M;
  readonly onChangeTwoFactorCode: (value: string) => M;
  readonly onContinueDemo: M;
  readonly onNavigateMode: (mode: "login" | "signup") => M;
  readonly onStartSocialAuth: (provider: "google" | "github") => M;
  readonly onSubmitEmailAuth: M;
  readonly onSubmitSamlSso: M;
  readonly onSubmitTwoFactor: M;
  readonly onToggleTwoFactorBackup: M;
  readonly twoFactorCode: string;
  readonly twoFactorRequired: boolean;
  readonly twoFactorUseBackup: boolean;
}

/**
 * Calm, minimalist Better Auth Enterprise sign-in / sign-up screen (`/login`, `/signup`)
 * supporting Email/Password, 2FA (TOTP + backup codes), Google/GitHub OAuth (when configured),
 * and Enterprise SAML 2.0 SSO.
 */
export const AuthScreenView = <M>(h: Html.H<M>, options: AuthViewOptions<M>) => {
  const isSignup = options.mode === "signup";
  const hasSocialProviders = options.googleEnabled || options.githubEnabled;

  let headerTitle = isSignup ? "Create your Peal account" : "Sign in to Peal";
  let headerSubtitle = isSignup
    ? "Start scheduling across 8 social platforms and Meta/Google Ads."
    : "Continue to your social & ads control plane.";

  if (options.twoFactorRequired) {
    headerTitle = "Two-factor verification";
    headerSubtitle = options.twoFactorUseBackup
      ? "Enter one of your single-use recovery backup codes."
      : "Enter the 6-digit code from your authenticator app.";
  }

  let submitLabel = isSignup ? "Create account" : "Continue with email";
  if (options.authSubmitting) {
    submitLabel = isSignup ? "Creating account…" : "Signing in…";
  }

  return renderAuthShell(h, {
    children: [
      options.authError !== null && renderInlineAlert(h, options.authError, "error", "mb-4"),
      options.authNotice !== undefined &&
        options.authNotice !== null &&
        renderInlineAlert(h, options.authNotice, "status", "mb-4"),
      options.twoFactorRequired &&
        h.form
          .class("space-y-3")
          .on("submit", options.onSubmitTwoFactor, { preventDefault: true })
          .children(
            PealInput(h, {
              autocomplete: "one-time-code",
              id: "auth-2fa-code",
              inputClassName: "tracking-wider",
              inputMode: options.twoFactorUseBackup ? "text" : "numeric",
              label: options.twoFactorUseBackup ? "Backup recovery code" : "Authenticator code",
              monospace: true,
              onInput: options.onChangeTwoFactorCode,
              placeholder: options.twoFactorUseBackup ? "PEAL-XXXX-XXXX" : "123456",
              value: options.twoFactorCode,
            }),
            PealButton(h, {
              children: [options.authSubmitting ? "Verifying…" : "Verify & sign in"],
              className: "w-full",
              disabled: options.authSubmitting || options.twoFactorCode.trim().length < 6,
              onPress: options.onSubmitTwoFactor,
              type: "submit",
              variant: "primary",
            }),
            h.div.class("flex items-center justify-between pt-1 text-xs").children(
              h.button
                .attr("type", "button")
                .class("text-muted-foreground hover:text-foreground cursor-pointer")
                .on("click", options.onToggleTwoFactorBackup)
                .children(
                  options.twoFactorUseBackup
                    ? "Use authenticator app code"
                    : "Use a backup recovery code",
                ),
              h.button
                .attr("type", "button")
                .class("text-muted-foreground hover:text-foreground cursor-pointer")
                .on("click", options.onCancelTwoFactor)
                .children("Back to sign in"),
            ),
          ),
      !options.twoFactorRequired &&
        h.div.class("space-y-4").children(
          hasSocialProviders &&
            h.div.class("space-y-2").children(
              options.googleEnabled &&
                PealButton(h, {
                  children: ["Continue with Google"],
                  className: "w-full",
                  disabled: options.authSubmitting,
                  onPress: options.onStartSocialAuth("google"),
                  variant: "secondary",
                }),
              options.githubEnabled &&
                PealButton(h, {
                  children: ["Continue with GitHub"],
                  className: "w-full",
                  disabled: options.authSubmitting,
                  onPress: options.onStartSocialAuth("github"),
                  variant: "secondary",
                }),
              renderAuthDivider(h, "Or continue with email", "pt-1"),
            ),
          h.form
            .class("space-y-3")
            .on("submit", options.onSubmitEmailAuth, { preventDefault: true })
            .children(
              isSignup &&
                PealInput(h, {
                  autocomplete: "name",
                  id: "auth-name",
                  label: "Full name",
                  onInput: options.onChangeName,
                  placeholder: "Alex Rivera",
                  value: options.authName,
                }),
              PealInput(h, {
                autocomplete: "email",
                id: "auth-email",
                label: "Work email",
                onInput: options.onChangeEmail,
                placeholder: "you@company.com",
                type: "email",
                value: options.authEmail,
              }),
              PealInput(h, {
                autocomplete: isSignup ? "new-password" : "current-password",
                id: "auth-password",
                label: "Password",
                onInput: options.onChangePassword,
                placeholder: "••••••••••••",
                type: "password",
                value: options.authPassword,
              }),
              PealButton(h, {
                children: [submitLabel],
                className: "w-full",
                disabled:
                  options.authSubmitting ||
                  (isSignup && options.authName.trim().length === 0) ||
                  options.authEmail.trim().length === 0 ||
                  options.authPassword.length === 0,
                onPress: options.onSubmitEmailAuth,
                type: "submit",
                variant: "primary",
              }),
            ),
          renderAuthDivider(h, "Enterprise SSO"),
          h.form
            .class("space-y-2.5")
            .on("submit", options.onSubmitSamlSso, { preventDefault: true })
            .children(
              PealInput(h, {
                id: "auth-saml-domain",
                label: "Company SSO domain",
                onInput: options.onChangeSamlDomain,
                placeholder: "company.example",
                value: options.authSamlDomain,
              }),
              PealButton(h, {
                children: ["Continue with SAML 2.0 SSO"],
                className: "w-full",
                disabled: options.authSubmitting || options.authSamlDomain.trim().length < 3,
                onPress: options.onSubmitSamlSso,
                type: "submit",
                variant: "secondary",
              }),
            ),
          h.div
            .class("border-t border-border pt-4 flex items-center justify-between text-xs")
            .children(
              h.button
                .attr("type", "button")
                .class("text-muted-foreground hover:text-foreground cursor-pointer")
                .on("click", options.onNavigateMode(isSignup ? "login" : "signup"))
                .children(
                  isSignup ? "Already have an account? Sign in" : "New to Peal? Create account",
                ),
              h.button
                .attr("type", "button")
                .class("font-medium text-foreground hover:underline cursor-pointer")
                .on("click", options.onContinueDemo)
                .children("Explore interactive demo →"),
            ),
        ),
    ],
    header: {
      idPrefix: "auth-mark",
      subtitle: headerSubtitle,
      title: headerTitle,
    },
  });
};

export interface OAuthConsentViewOptions<M> {
  readonly clientId: string;
  readonly error?: string | null;
  readonly onApprove: M;
  readonly onDeny: M;
  readonly scopes: readonly string[];
  readonly submitting: boolean;
  readonly workspaceName: string;
}

/**
 * Better Auth OAuth 2.1 Authorization Consent Screen (`/oauth/consent`)
 * used by MCP clients (Claude, Cursor, Windsurf) and Enterprise OAuth 2.1 apps.
 */
export const OAuthConsentView = <M>(h: Html.H<M>, options: OAuthConsentViewOptions<M>) =>
  renderAuthShell(h, {
    children: [
      h.div
        .class("space-y-1.5")
        .children(
          PealBadge(h, { label: "OAuth 2.1 Authorization", tone: "neutral" }),
          h.h1
            .class("pt-1 text-lg font-semibold tracking-tight text-foreground")
            .children("Authorize application access"),
          h.p
            .class("text-xs text-muted-foreground")
            .children(
              `Client "${options.clientId}" is requesting scoped access to ${options.workspaceName}. Human-only ad approvals and destructive actions remain protected server-side.`,
            ),
        ),
      options.error !== undefined &&
        options.error !== null &&
        renderInlineAlert(h, options.error, "error", "mt-4"),
      h.div
        .class("mt-4 rounded-lg border border-border bg-muted/40 p-3 space-y-1.5")
        .children(
          h.div
            .class("text-[11px] font-medium uppercase tracking-wider text-muted-foreground")
            .children("Requested scopes"),
          h.div
            .class("flex flex-wrap gap-1.5")
            .children(
              ...(options.scopes.length > 0 ? options.scopes : ["openid", "workspace:read"]).map(
                (scope) => PealBadge(h, { label: scope, tone: "neutral" }),
              ),
            ),
        ),
      h.div.class("mt-5 flex items-center justify-end gap-2").children(
        PealButton(h, {
          children: ["Deny"],
          disabled: options.submitting,
          onPress: options.onDeny,
          size: "sm",
          variant: "secondary",
        }),
        PealButton(h, {
          children: [options.submitting ? "Authorizing…" : "Allow access"],
          disabled: options.submitting,
          onPress: options.onApprove,
          size: "sm",
          variant: "primary",
        }),
      ),
    ],
  });

export interface InviteAcceptViewOptions<M> {
  readonly authenticated: boolean;
  readonly error: string | null;
  readonly invitationSlug: string;
  readonly onAccept: M;
  readonly onGoToLogin: M;
  readonly submitting: boolean;
  readonly userEmail: string;
  readonly workspaceLabel: string;
}

/**
 * Standalone `/invite/:slug` screen letting invited teammates join a workspace once signed in.
 */
export const InviteAcceptView = <M>(h: Html.H<M>, options: InviteAcceptViewOptions<M>) =>
  renderAuthShell(h, {
    children: [
      options.error !== null && renderInlineAlert(h, options.error, "error", "mb-4"),
      h.p
        .class("text-xs leading-relaxed text-muted-foreground")
        .children(
          options.authenticated
            ? `Signed in as ${options.userEmail}. Accepting invitation "${options.invitationSlug}" grants workspace membership immediately.`
            : `Sign in with the invited email address to accept invitation "${options.invitationSlug}".`,
        ),
      h.div.class("mt-5 flex items-center justify-end gap-2").children(
        options.authenticated
          ? PealButton(h, {
              children: [options.submitting ? "Joining…" : "Accept invitation"],
              className: "w-full",
              disabled: options.submitting,
              onPress: options.onAccept,
              variant: "primary",
            })
          : PealButton(h, {
              children: ["Sign in to accept"],
              className: "w-full",
              onPress: options.onGoToLogin,
              variant: "primary",
            }),
      ),
    ],
    header: {
      idPrefix: "invite-mark",
      subtitle: `Join ${options.workspaceLabel} on Peal.`,
      title: "Workspace invitation",
    },
  });
