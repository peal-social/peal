import { PealBadge, PealButton, PealCard, PealInput, PealMarkSvg } from "@peal/ui/app";
import type { Html } from "effect/ui/html";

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

  return h.main
    .class(
      "min-h-screen flex items-center justify-center bg-neutral-100 px-4 py-10 dark:bg-zinc-950",
    )
    .children(
      h.div.class("w-full max-w-md space-y-5").children(
        h.div.class("text-center space-y-1.5").children(
          h.div
            .class("mx-auto flex h-10 w-10 items-center justify-center")
            .children(PealMarkSvg(h, { idPrefix: "auth-mark", size: 32 })),
          h.h1.class("text-xl font-semibold tracking-tight text-foreground").children(
            (() => {
              if (options.twoFactorRequired) {
                return "Two-factor verification";
              }

              return isSignup ? "Create your Peal account" : "Sign in to Peal";
            })(),
          ),
          h.p.class("text-sm text-muted-foreground").children(
            (() => {
              if (options.twoFactorRequired) {
                return options.twoFactorUseBackup
                  ? "Enter one of your single-use recovery backup codes."
                  : "Enter the 6-digit code from your authenticator app.";
              }

              return isSignup
                ? "Start scheduling across 8 social platforms and Meta/Google Ads."
                : "Continue to your social & ads control plane.";
            })(),
          ),
        ),
        PealCard(h, {
          children: [
            options.authError !== null &&
              h.div
                .attr("role", "alert")
                .class(
                  "mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300",
                )
                .children(options.authError),
            options.authNotice !== undefined &&
              options.authNotice !== null &&
              h.div
                .attr("role", "status")
                .class(
                  "mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300",
                )
                .children(options.authNotice),
            options.twoFactorRequired &&
              h.form
                .class("space-y-3")
                .on("submit", options.onSubmitTwoFactor, { preventDefault: true })
                .children(
                  h.div.class("space-y-1.5").children(
                    h.label
                      .attr("for", "auth-2fa-code")
                      .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
                      .children(
                        options.twoFactorUseBackup ? "Backup recovery code" : "Authenticator code",
                      ),
                    h.input
                      .attrs({
                        autocomplete: "one-time-code",
                        id: "auth-2fa-code",
                        inputmode: options.twoFactorUseBackup ? "text" : "numeric",
                        placeholder: options.twoFactorUseBackup ? "PEAL-XXXX-XXXX" : "123456",
                        type: "text",
                      })
                      .class(
                        "h-9 w-full rounded-md border border-border bg-card px-3 font-mono text-[13px] tracking-wider text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40",
                      )
                      .value(options.twoFactorCode)
                      .on("input", ({ value }) => options.onChangeTwoFactorCode(value)),
                  ),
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
                    h.div
                      .class("flex items-center gap-3 pt-1")
                      .children(
                        h.div.class("h-px flex-1 bg-border"),
                        h.span
                          .class("text-[11px] uppercase tracking-wider text-muted-foreground")
                          .children("Or continue with email"),
                        h.div.class("h-px flex-1 bg-border"),
                      ),
                  ),
                h.form
                  .class("space-y-3")
                  .on("submit", options.onSubmitEmailAuth, { preventDefault: true })
                  .children(
                    isSignup &&
                      h.div.class("space-y-1.5").children(
                        h.label
                          .attr("for", "auth-name")
                          .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
                          .children("Full name"),
                        h.input
                          .attrs({
                            autocomplete: "name",
                            id: "auth-name",
                            placeholder: "Alex Rivera",
                            type: "text",
                          })
                          .class(
                            "h-9 w-full rounded-md border border-border bg-card px-3 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40",
                          )
                          .value(options.authName)
                          .on("input", ({ value }) => options.onChangeName(value)),
                      ),
                    h.div.class("space-y-1.5").children(
                      h.label
                        .attr("for", "auth-email")
                        .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
                        .children("Work email"),
                      h.input
                        .attrs({
                          autocomplete: "email",
                          id: "auth-email",
                          placeholder: "you@company.com",
                          type: "email",
                        })
                        .class(
                          "h-9 w-full rounded-md border border-border bg-card px-3 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40",
                        )
                        .value(options.authEmail)
                        .on("input", ({ value }) => options.onChangeEmail(value)),
                    ),
                    h.div.class("space-y-1.5").children(
                      h.label
                        .attr("for", "auth-password")
                        .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
                        .children("Password"),
                      h.input
                        .attrs({
                          autocomplete: isSignup ? "new-password" : "current-password",
                          id: "auth-password",
                          placeholder: "••••••••••••",
                          type: "password",
                        })
                        .class(
                          "h-9 w-full rounded-md border border-border bg-card px-3 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40",
                        )
                        .value(options.authPassword)
                        .on("input", ({ value }) => options.onChangePassword(value)),
                    ),
                    PealButton(h, {
                      children: [
                        (() => {
                          if (options.authSubmitting) {
                            return isSignup ? "Creating account…" : "Signing in…";
                          }

                          return isSignup ? "Create account" : "Continue with email";
                        })(),
                      ],
                      className: "w-full",
                      disabled:
                        options.authSubmitting ||
                        options.authEmail.trim().length === 0 ||
                        options.authPassword.length === 0,
                      onPress: options.onSubmitEmailAuth,
                      type: "submit",
                      variant: "primary",
                    }),
                  ),
                h.div
                  .class("flex items-center gap-3")
                  .children(
                    h.div.class("h-px flex-1 bg-border"),
                    h.span
                      .class("text-[11px] uppercase tracking-wider text-muted-foreground")
                      .children("Enterprise SSO"),
                    h.div.class("h-px flex-1 bg-border"),
                  ),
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
                        isSignup
                          ? "Already have an account? Sign in"
                          : "New to Peal? Create account",
                      ),
                    h.button
                      .attr("type", "button")
                      .class("font-medium text-foreground hover:underline cursor-pointer")
                      .on("click", options.onContinueDemo)
                      .children("Explore interactive demo →"),
                  ),
              ),
          ],
        }),
      ),
    );
};

export interface OAuthConsentViewOptions<M> {
  readonly clientId: string;
  readonly consentCode: string;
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
  h.main
    .class(
      "min-h-screen flex items-center justify-center bg-neutral-100 px-4 py-10 dark:bg-zinc-950",
    )
    .children(
      h.div.class("w-full max-w-md space-y-5").children(
        PealCard(h, {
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
              h.div
                .attr("role", "alert")
                .class(
                  "mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300",
                )
                .children(options.error),
            h.div
              .class("mt-4 rounded-lg border border-border bg-muted/40 p-3 space-y-1.5")
              .children(
                h.div
                  .class("text-[11px] font-medium uppercase tracking-wider text-muted-foreground")
                  .children("Requested scopes"),
                h.div
                  .class("flex flex-wrap gap-1.5")
                  .children(
                    ...(options.scopes.length > 0
                      ? options.scopes
                      : ["openid", "workspace:read"]
                    ).map((scope) => PealBadge(h, { label: scope, tone: "neutral" })),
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
        }),
      ),
    );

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
  h.main
    .class(
      "min-h-screen flex items-center justify-center bg-neutral-100 px-4 py-10 dark:bg-zinc-950",
    )
    .children(
      h.div.class("w-full max-w-md space-y-5").children(
        h.div
          .class("text-center space-y-1.5")
          .children(
            h.div
              .class("mx-auto flex h-10 w-10 items-center justify-center")
              .children(PealMarkSvg(h, { idPrefix: "invite-mark", size: 32 })),
            h.h1
              .class("text-xl font-semibold tracking-tight text-foreground")
              .children("Workspace invitation"),
            h.p
              .class("text-sm text-muted-foreground")
              .children(`Join ${options.workspaceLabel} on Peal.`),
          ),
        PealCard(h, {
          children: [
            options.error !== null &&
              h.div
                .attr("role", "alert")
                .class(
                  "mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300",
                )
                .children(options.error),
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
        }),
      ),
    );
