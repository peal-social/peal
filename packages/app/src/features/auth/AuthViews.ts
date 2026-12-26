import {
  cx,
  PealBadge,
  PealButton,
  PealCallout,
  PealCard,
  PealIcon,
  pealIcons,
  PealMarkSvg,
  PealSelect,
} from "@peal/ui/app";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { OAuthConsentDetails } from "../../api/PealBackendClient.ts";
import { AuthAsciiShowcase } from "./AuthAsciiCanvas.ts";

interface AuthViewOptions<M> {
  readonly authEmail: string;
  readonly authError: string | null;
  readonly authName: string;
  readonly authNotice?: string | null;
  readonly authPassword: string;
  readonly authSamlDomain: string;
  readonly authSubmitting: boolean;
  readonly authTermsAccepted?: boolean;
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
  readonly onToggleAuthTermsAccepted?: M;
  readonly onToggleTwoFactorBackup: M;
  readonly onToggleTwoFactorTrustDevice: M;
  readonly serverBillingEnabled?: boolean | null;
  readonly showCloudTermsNotice?: boolean;
  readonly twoFactorCode: string;
  readonly twoFactorRequired: boolean;
  readonly twoFactorTrustDevice: boolean;
  readonly twoFactorUseBackup: boolean;
}

const renderGoogleIcon = <M>(h: Html.H<M>) =>
  h.svg
    .attrs({ "aria-hidden": "true", fill: "none", viewBox: "0 0 18 18" })
    .class("h-5 w-5 shrink-0")
    .children(
      h.path.attrs({
        d: "M17.64 9.205c0-.639-.057-1.252-.164-1.841H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615Z",
        fill: "#4285F4",
      }),
      h.path.attrs({
        d: "M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18Z",
        fill: "#34A853",
      }),
      h.path.attrs({
        d: "M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332Z",
        fill: "#FBBC05",
      }),
      h.path.attrs({
        d: "M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58Z",
        fill: "#EA4335",
      }),
    );

const renderGitHubIcon = <M>(h: Html.H<M>) =>
  h.svg
    .attrs({ "aria-hidden": "true", fill: "currentColor", viewBox: "0 0 20 20" })
    .class("h-4 w-4 shrink-0")
    .children(
      h.path.attrs({
        "clip-rule": "evenodd",
        d: "M10 1.5a8.5 8.5 0 0 0-2.688 16.564c.425.078.58-.184.58-.41 0-.202-.007-.738-.011-1.449-2.362.513-2.86-1.138-2.86-1.138-.386-.981-.943-1.242-.943-1.242-.771-.527.058-.517.058-.517.853.06 1.302.876 1.302.876.758 1.298 1.988.923 2.472.706.077-.549.297-.923.54-1.136-1.886-.214-3.868-.943-3.868-4.197 0-.927.331-1.685.875-2.279-.088-.215-.38-1.078.083-2.248 0 0 .714-.229 2.338.87a8.15 8.15 0 0 1 4.256 0c1.623-1.099 2.336-.87 2.336-.87.464 1.17.172 2.033.084 2.248.545.594.874 1.352.874 2.279 0 3.262-1.985 3.98-3.876 4.19.305.263.576.781.576 1.574 0 1.136-.01 2.052-.01 2.331 0 .228.153.492.584.409A8.501 8.501 0 0 0 10 1.5Z",
        "fill-rule": "evenodd",
      }),
    );

const authHeading = (options: AuthViewOptions<unknown>): string => {
  if (options.twoFactorRequired) {
    return "Two-factor verification";
  }

  return options.mode === "signup" ? "Create your Peal account" : "Sign in to Peal";
};

const authSubtitle = (options: AuthViewOptions<unknown>): string | null => {
  if (!options.twoFactorRequired) {
    return null;
  }

  return options.twoFactorUseBackup
    ? "Enter one of your single-use recovery backup codes."
    : "Enter the 6-digit code from your authenticator app.";
};

const authSubmitLabel = (options: AuthViewOptions<unknown>): string => {
  const isSignup = options.mode === "signup";
  if (options.authSubmitting) {
    return isSignup ? "Creating account…" : "Signing in…";
  }

  return isSignup ? "Create account" : "Sign in with email";
};

const renderTwoFactorForm = <M>(h: Html.H<M>, options: AuthViewOptions<M>) =>
  h.form
    .class("space-y-4")
    .on("submit", options.onSubmitTwoFactor, { preventDefault: true })
    .children(
      h.div.class("space-y-1.5").children(
        h.label
          .attr("for", "auth-2fa-code")
          .class("block text-xs font-medium text-gray-700 dark:text-obsidian-300")
          .children(options.twoFactorUseBackup ? "Backup recovery code" : "Authenticator code"),
        h.input
          .attrs({
            autocapitalize: "none",
            autocomplete: "one-time-code",
            id: "auth-2fa-code",
            inputmode: options.twoFactorUseBackup ? "text" : "numeric",
            placeholder: options.twoFactorUseBackup ? "PEAL-XXXX-XXXX" : "123456",
            spellcheck: "false",
            type: "text",
          })
          .class(
            "h-10 w-full rounded-xl border border-gray-200 bg-white px-3.5 font-mono text-sm tracking-wider text-gray-950 placeholder:text-gray-500 focus:border-[#415eee] focus:outline-none focus:ring-[3px] focus:ring-blue-500/15 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-white",
          )
          .value(options.twoFactorCode)
          .on("input", ({ value }) => options.onChangeTwoFactorCode(value)),
      ),
      h.button
        .attrs({
          "aria-checked": options.twoFactorTrustDevice ? "true" : "false",
          role: "checkbox",
          type: "button",
        })
        .class(
          "flex items-center gap-2 rounded text-left text-xs text-gray-700 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-blue-500/15 dark:text-obsidian-300 cursor-pointer",
        )
        .on("click", options.onToggleTwoFactorTrustDevice)
        .children(
          h.span
            .attrs({ "aria-hidden": "true", "data-slot": "checkbox" })
            .class(
              cx(
                "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] font-semibold",
                options.twoFactorTrustDevice
                  ? "border-[#415eee] bg-[#415eee] text-white"
                  : "border-gray-300 bg-white text-transparent dark:border-obsidian-700 dark:bg-obsidian-900",
              ),
            )
            .children("✓"),
          "Trust this browser for 30 days",
        ),
      PealButton(h, {
        children: [options.authSubmitting ? "Verifying…" : "Verify & sign in"],
        className: "w-full",
        disabled:
          options.authSubmitting || options.twoFactorCode.replaceAll(/\s+/gu, "").length < 6,
        size: "lg",
        type: "submit",
        variant: "primary",
      }),
      h.div.class("flex items-center justify-between pt-1 text-xs").children(
        h.button
          .attr("type", "button")
          .class(
            "text-gray-500 transition-colors hover:text-gray-950 dark:text-obsidian-400 dark:hover:text-white cursor-pointer",
          )
          .on("click", options.onToggleTwoFactorBackup)
          .children(
            options.twoFactorUseBackup
              ? "Use authenticator app code"
              : "Use a backup recovery code",
          ),
        h.button
          .attr("type", "button")
          .class(
            "text-gray-500 transition-colors hover:text-gray-950 dark:text-obsidian-400 dark:hover:text-white cursor-pointer",
          )
          .on("click", options.onCancelTwoFactor)
          .children("Back to sign in"),
      ),
    );

const oauthPillClass = (featured: boolean): string =>
  cx(
    "relative flex h-10 w-full items-center justify-center gap-2.5 rounded-full px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring cursor-pointer disabled:cursor-not-allowed disabled:opacity-50",
    featured
      ? "bg-gray-950 text-white hover:bg-gray-800 dark:bg-white dark:text-gray-950 dark:hover:bg-gray-100"
      : "border border-gray-200 bg-gray-100 text-gray-900 hover:bg-gray-200/80 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-white dark:hover:bg-obsidian-700",
  );

const renderProviderStack = <M>(h: Html.H<M>, options: AuthViewOptions<M>) => {
  const googleFeatured = options.googleEnabled;
  const githubFeatured = options.githubEnabled && !options.googleEnabled;
  const verb = options.mode === "signup" ? "Sign up" : "Sign in";

  return h.div.class("space-y-2.5").children(
    options.googleEnabled &&
      h.div.class("relative").children(
        h.button
          .attrs({
            ...(options.authSubmitting ? { disabled: "" } : {}),
            type: "button",
          })
          .class(oauthPillClass(googleFeatured))
          .on("click", options.onStartSocialAuth("google"))
          .children(renderGoogleIcon(h), h.span.children(`${verb} with Google`)),
      ),

    options.githubEnabled &&
      h.div.class("relative").children(
        h.button
          .attrs({
            ...(options.authSubmitting ? { disabled: "" } : {}),
            type: "button",
          })
          .class(oauthPillClass(githubFeatured))
          .on("click", options.onStartSocialAuth("github"))
          .children(renderGitHubIcon(h), h.span.children(`${verb} with GitHub`)),
      ),

    h.details.class("group").children(
      h.summary
        .class(cx(oauthPillClass(false), "list-none [&::-webkit-details-marker]:hidden"))
        .children(
          PealIcon(h, pealIcons.lock, "h-3.5 w-3.5 shrink-0 opacity-80"),
          h.span.children("Continue with SAML 2.0 SSO"),
        ),
      h.form
        .class("mt-2.5 flex items-center gap-2")
        .on("submit", options.onSubmitSamlSso, { preventDefault: true })
        .children(
          h.label.attr("for", "auth-saml-domain").class("sr-only").children("Company SSO domain"),
          h.input
            .attrs({
              autocapitalize: "none",
              id: "auth-saml-domain",
              placeholder: "company.example",
              spellcheck: "false",
              type: "text",
            })
            .class(
              "h-10 min-w-0 flex-1 rounded-xl border border-gray-200 bg-white px-3.5 text-sm text-gray-950 placeholder:text-gray-500 focus:border-[#415eee] focus:outline-none focus:ring-[3px] focus:ring-blue-500/15 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-white dark:placeholder:text-obsidian-400",
            )
            .value(options.authSamlDomain)
            .on("input", ({ value }) => options.onChangeSamlDomain(value)),
          PealButton(h, {
            children: ["Continue"],
            disabled: options.authSubmitting || options.authSamlDomain.trim().length < 3,
            size: "md",
            type: "submit",
            variant: "secondary",
          }),
        ),
    ),
  );
};

const renderEmailAuthForm = <M>(h: Html.H<M>, options: AuthViewOptions<M>) => {
  const isSignup = options.mode === "signup";
  const hasSocialOAuth = options.googleEnabled || options.githubEnabled;
  const emailDisabled =
    options.authSubmitting ||
    options.authEmail.trim().length === 0 ||
    options.authPassword.length === 0;

  return h.form
    .class("space-y-2.5")
    .on("submit", options.onSubmitEmailAuth, { preventDefault: true })
    .children(
      isSignup &&
        h.div.children(
          h.label.attr("for", "auth-name").class("sr-only").children("Full name"),
          h.input
            .attrs({
              autocomplete: "name",
              id: "auth-name",
              placeholder: "Full name",
              type: "text",
            })
            .class(
              "h-10 w-full rounded-xl border border-gray-200 bg-white px-3.5 text-sm text-gray-950 placeholder:text-gray-500 focus:border-[#415eee] focus:outline-none focus:ring-[3px] focus:ring-blue-500/15 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-white dark:placeholder:text-obsidian-400",
            )
            .value(options.authName)
            .on("input", ({ value }) => options.onChangeName(value)),
        ),
      h.div.children(
        h.label.attr("for", "auth-email").class("sr-only").children("Email"),
        h.input
          .attrs({
            autocomplete: "email",
            id: "auth-email",
            placeholder: "Email",
            type: "email",
          })
          .class(
            "h-10 w-full rounded-xl border border-gray-200 bg-white px-3.5 text-sm text-gray-950 placeholder:text-gray-500 focus:border-[#415eee] focus:outline-none focus:ring-[3px] focus:ring-blue-500/15 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-white dark:placeholder:text-obsidian-400",
          )
          .value(options.authEmail)
          .on("input", ({ value }) => options.onChangeEmail(value)),
      ),
      h.div.children(
        h.label.attr("for", "auth-password").class("sr-only").children("Password"),
        h.input
          .attrs({
            autocomplete: isSignup ? "new-password" : "current-password",
            id: "auth-password",
            placeholder: "Password",
            type: "password",
          })
          .class(
            "h-10 w-full rounded-xl border border-gray-200 bg-white px-3.5 text-sm text-gray-950 placeholder:text-gray-500 focus:border-[#415eee] focus:outline-none focus:ring-[3px] focus:ring-blue-500/15 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-white dark:placeholder:text-obsidian-400",
          )
          .value(options.authPassword)
          .on("input", ({ value }) => options.onChangePassword(value)),
      ),
      h.div.class("relative pt-0.5").children(
        PealButton(h, {
          children: [authSubmitLabel(options)],
          className: "w-full",
          disabled: emailDisabled,
          size: "lg",
          type: "submit",
          variant: hasSocialOAuth ? "secondary" : "primary",
        }),
      ),
    );
};

const PEAL_TERMS_URL = "https://peal.social/legal/terms-of-service";
const PEAL_PRIVACY_URL = "https://peal.social/legal/privacy-policy";

const renderTermsConsent = <M>(h: Html.H<M>, options: AuthViewOptions<M>) => {
  const showCloudTerms = options.showCloudTermsNotice ?? options.serverBillingEnabled === true;
  if (!showCloudTerms) {
    return null;
  }

  if (options.mode === "signup") {
    const accepted = options.authTermsAccepted === true;
    const checkboxButton = h.button
      .attrs({
        "aria-checked": accepted ? "true" : "false",
        "aria-label": "I accept the Terms of Service and acknowledge the Privacy Policy",
        "data-slot": "checkbox",
        id: "auth-signup-terms",
        role: "checkbox",
        type: "button",
      })
      .class(
        cx(
          "mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-blue-500/15 cursor-pointer",
          accepted
            ? "border-[#415eee] bg-[#415eee] text-white"
            : "border-gray-300 bg-white text-transparent dark:border-obsidian-700 dark:bg-obsidian-900",
        ),
      );

    return h.div
      .class(
        cx(
          "flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs leading-relaxed text-gray-600 dark:text-obsidian-300",
          options.authError !== null && !accepted
            ? "border-red-300 bg-red-50/50 dark:border-red-900/60 dark:bg-red-950/20"
            : "border-gray-200 bg-gray-50/60 dark:border-obsidian-800 dark:bg-obsidian-900/50",
        ),
      )
      .children(
        (options.onToggleAuthTermsAccepted !== undefined
          ? checkboxButton.on("click", options.onToggleAuthTermsAccepted)
          : checkboxButton
        ).children("✓"),
        h.div.class("min-w-0 space-y-1").children(
          h.label
            .attr("for", "auth-signup-terms")
            .class("block cursor-pointer select-none")
            .children("I accept the Terms of Service and acknowledge the Privacy Policy."),
          h.p.class("flex flex-wrap items-center gap-x-2 gap-y-0.5").children(
            h.a
              .attrs({
                href: PEAL_TERMS_URL,
                rel: "noopener noreferrer",
                target: "_blank",
              })
              .class(
                "font-medium text-gray-900 underline underline-offset-2 transition-colors hover:text-[#415eee] dark:text-white dark:hover:text-blue-300",
              )
              .children("Terms of Service"),
            h.span.attr("aria-hidden", "true").class("text-gray-400").children("·"),
            h.a
              .attrs({
                href: PEAL_PRIVACY_URL,
                rel: "noopener noreferrer",
                target: "_blank",
              })
              .class(
                "font-medium text-gray-900 underline underline-offset-2 transition-colors hover:text-[#415eee] dark:text-white dark:hover:text-blue-300",
              )
              .children("Privacy Policy"),
          ),
        ),
      );
  }

  return h.p
    .class("pt-1 text-center text-xs leading-relaxed text-gray-500 dark:text-obsidian-400")
    .children(
      "By continuing, you agree to our ",
      h.a
        .attrs({ href: PEAL_TERMS_URL, rel: "noopener noreferrer", target: "_blank" })
        .class(
          "text-gray-700 underline-offset-4 transition-colors hover:text-gray-950 hover:underline dark:text-obsidian-300 dark:hover:text-white",
        )
        .children("Terms of Service"),
      " and acknowledge our ",
      h.a
        .attrs({ href: PEAL_PRIVACY_URL, rel: "noopener noreferrer", target: "_blank" })
        .class(
          "text-gray-700 underline-offset-4 transition-colors hover:text-gray-950 hover:underline dark:text-obsidian-300 dark:hover:text-white",
        )
        .children("Privacy Policy"),
      ".",
    );
};

/**
 * Calm 2-column split sign-in / sign-up screen (`/login`, `/signup`) with streamlined OAuth,
 * SAML SSO, and email sign-in on the left, affirmative Peal Cloud Terms & Privacy clickwrap on
 * signup (and agreement notice on sign-in where social sign-in can create an account), and a
 * full-bleed animated Peal prism ASCII artwork on the right.
 */
export const AuthScreenView = <M>(h: Html.H<M>, options: AuthViewOptions<M>) => {
  const isSignup = options.mode === "signup";
  const subtitle = authSubtitle(options);

  return h.main
    .class(
      "grid min-h-dvh grid-cols-1 bg-white text-gray-950 lg:grid-cols-2 dark:bg-obsidian-950 dark:text-white",
    )
    .children(
      h.div
        .class("flex min-h-dvh flex-col justify-between px-6 py-8 sm:px-12 lg:px-16 lg:py-10")
        .children(
          h.header
            .class("flex items-center gap-2.5")
            .children(
              PealMarkSvg(h, { idPrefix: "auth-mark", size: 26 }),
              h.span
                .class("text-base font-semibold tracking-[-0.02em] text-gray-950 dark:text-white")
                .children("Peal"),
            ),

          h.div
            .class("mx-auto my-auto w-full max-w-[360px] py-10")
            .children(
              h.div
                .class("mb-7 space-y-2")
                .children(
                  h.h1
                    .class("text-2xl font-medium tracking-[-0.02em] text-gray-950 dark:text-white")
                    .children(authHeading(options)),
                  subtitle !== null &&
                    h.p
                      .class("text-sm leading-relaxed text-gray-500 dark:text-obsidian-400")
                      .children(subtitle),
                ),
              options.authError !== null &&
                h.div
                  .attr("role", "alert")
                  .class(
                    "mb-5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300",
                  )
                  .children(options.authError),
              options.authNotice !== undefined &&
                options.authNotice !== null &&
                h.div
                  .attr("role", "status")
                  .class(
                    "mb-5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300",
                  )
                  .children(options.authNotice),
              options.twoFactorRequired
                ? renderTwoFactorForm(h, options)
                : h.div
                    .class("space-y-5")
                    .children(
                      renderProviderStack(h, options),
                      h.div
                        .class("flex items-center gap-3")
                        .children(
                          h.div.class("h-px flex-1 bg-gray-200 dark:bg-obsidian-800"),
                          h.span
                            .class("text-xs text-gray-500 dark:text-obsidian-400")
                            .children("or"),
                          h.div.class("h-px flex-1 bg-gray-200 dark:bg-obsidian-800"),
                        ),
                      renderEmailAuthForm(h, options),
                      renderTermsConsent(h, options),
                    ),
            ),

          h.footer
            .class("flex flex-wrap items-center gap-5 text-xs text-gray-500 dark:text-obsidian-400")
            .children(
              h.button
                .attr("type", "button")
                .class("transition-colors hover:text-gray-950 dark:hover:text-white cursor-pointer")
                .on("click", options.onNavigateMode(isSignup ? "login" : "signup"))
                .children(
                  isSignup ? "Already have an account? Sign in" : "New to Peal? Create account",
                ),
              h.button
                .attr("type", "button")
                .class(
                  "inline-flex items-center gap-1 transition-colors hover:text-gray-950 dark:hover:text-white cursor-pointer",
                )
                .on("click", options.onContinueDemo)
                .children("Interactive demo", PealIcon(h, pealIcons.chevronRight, "h-3 w-3")),
            ),
        ),

      h.aside
        .class("hidden p-4 lg:flex")
        .children(AuthAsciiShowcase(h, { key: "auth-ascii-showcase" })),
    );
};

interface OAuthConsentViewOptions<M> {
  readonly clientId: string;
  /** Null until the server has described the app. Access can't be allowed before that. */
  readonly details: OAuthConsentDetails | null;
  readonly error?: string | null;
  readonly onApprove: M;
  readonly onDeny: M;
  readonly onSelectWorkspace: (workspaceId: string) => M;
  readonly scopes: readonly string[];
  readonly selectedWorkspaceId: string;
  readonly submitting: boolean;
  readonly workspaces: readonly { readonly id: string; readonly name: string }[];
}

const scopeDescriptions = new Map([
  ["ads:propose", "Propose ad changes for an owner to approve"],
  ["ads:read", "See ad accounts, results, and proposals"],
  ["email", "See your email address"],
  ["offline_access", "Keep access until you revoke it"],
  ["openid", "Know which Peal account you use"],
  ["profile", "See your name"],
  ["workspace:publish", "Schedule posts, which go out on your connected accounts"],
  ["workspace:read", "See accounts, posts, reviews, members, and analytics"],
  ["workspace:write", "Create, edit, and cancel posts, and share review links"],
]);

const loopbackHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/u;

const consentFact = <M, C extends View.Children<M>>(h: Html.H<M>, label: string, ...value: C) =>
  h.div
    .key(label)
    .class("flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2.5")
    .children(
      h.dt.class("text-xs text-muted-foreground").children(label),
      h.dd
        .class("flex min-w-0 flex-wrap items-center gap-2 text-xs font-medium text-foreground")
        .children(...value),
    );

const renderOAuthConsentDetailsList = <M>(
  h: Html.H<M>,
  details: OAuthConsentDetails | null,
  clientId: string,
  redirectHost: string,
  staysOnComputer: boolean,
) =>
  h.dl
    .class("mt-4 divide-y divide-border rounded-xl border border-border bg-muted/40")
    .children(
      details !== null &&
        consentFact(
          h,
          "App",
          h.span.class("break-words").children(details.clientName),
          details.selfRegistered && PealBadge(h, { label: "Unverified name", tone: "yellow" }),
        ),
      details !== null &&
        consentFact(
          h,
          "Sends access to",
          h.span
            .class("break-all")
            .children(staysOnComputer ? `An app on this computer (${redirectHost})` : redirectHost),
        ),
      consentFact(h, "Client ID", h.span.class("font-mono break-all").children(clientId)),
    );

const renderOAuthScopeList = <M>(h: Html.H<M>, scopes: readonly string[]) =>
  scopes.length > 0 &&
  h.div.class("mt-4 rounded-xl border border-border bg-muted/40 p-3 space-y-1.5").children(
    h.div.class("text-xs font-medium text-muted-foreground").children("Requested scopes"),
    h.ul.class("space-y-1.5").children(
      scopes.map((scope) =>
        h.li
          .key(scope)
          .class("space-y-0.5")
          .children(
            PealBadge(h, { label: scope, tone: "neutral" }),
            h.p.class("text-xs text-muted-foreground").children(scopeDescriptions.get(scope) ?? ""),
          ),
      ),
    ),
  );

const renderOAuthWorkspaceSelector = <M>(h: Html.H<M>, options: OAuthConsentViewOptions<M>) => {
  const { details, workspaces } = options;
  if (details === null) {
    return false;
  }

  if (workspaces.length === 0) {
    return h.div
      .class("mt-4 space-y-2.5")
      .children(
        h.p
          .class("text-xs text-muted-foreground")
          .children(
            "You aren't a member of a workspace this app can use. Create or join one in Peal, then connect the app again.",
          ),
        h.a
          .attr("href", "/onboarding/welcome")
          .class(
            "inline-flex h-8 items-center justify-center rounded-full border border-black/[0.04] bg-gray-100 px-3.5 text-xs font-medium text-gray-900 transition-colors hover:bg-gray-200/80 dark:border-white/[0.06] dark:bg-obsidian-700 dark:text-white dark:hover:bg-obsidian-600",
          )
          .children("Create a workspace"),
      );
  }

  return h.div.class("mt-4 space-y-1.5").children(
    PealSelect(h, {
      describedBy: "oauth-consent-workspace-hint",
      id: "oauth-consent-workspace",
      label: "Workspace",
      onChange: options.onSelectWorkspace,
      options: [
        { label: "Choose a workspace", value: "" },
        ...workspaces.map((ws) => ({ label: ws.name, value: ws.id })),
      ],
      value: options.selectedWorkspaceId,
    }),
    h.p
      .attr("id", "oauth-consent-workspace-hint")
      .class("text-xs text-muted-foreground")
      .children(
        "The app can use only this workspace. You can revoke its access at any time in your account's security settings.",
      ),
  );
};

const renderOAuthConsentHeader = <M>(
  h: Html.H<M>,
  errorMessage: string | null,
  isLoading: boolean,
) => [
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
          isLoading
            ? "Loading application details…"
            : "This app will act in Peal with your role. It can't approve ad spend, manage billing, or delete a workspace.",
        ),
    ),
  errorMessage !== null &&
    h.div
      .attr("role", "alert")
      .class(
        "mt-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300",
      )
      .children(errorMessage),
  isLoading &&
    h.div
      .attrs({ "aria-live": "polite", role: "status" })
      .class(
        "mt-4 rounded-xl border border-border bg-muted/40 px-3.5 py-3 text-xs text-muted-foreground",
      )
      .children("Verifying authorization request and requested permissions…"),
];

const renderOAuthConsentActions = <M>(h: Html.H<M>, options: OAuthConsentViewOptions<M>) => {
  const approveDisabled =
    options.submitting || options.details === null || options.selectedWorkspaceId.length === 0;

  return h.div.class("mt-5 flex items-center justify-end gap-2").children(
    PealButton(h, {
      children: ["Deny"],
      disabled: options.submitting,
      onPress: options.onDeny,
      size: "sm",
      variant: "secondary",
    }),
    PealButton(h, {
      children: [options.submitting ? "Authorizing…" : "Allow access"],
      disabled: approveDisabled,
      onPress: options.onApprove,
      size: "sm",
      variant: "primary",
    }),
  );
};

const renderOAuthConsentCard = <M>(h: Html.H<M>, options: OAuthConsentViewOptions<M>) => {
  const { details } = options;
  const redirectHost = details?.redirectHost ?? "";
  const staysOnComputer = loopbackHost.test(redirectHost);
  const errorMessage = options.error ?? null;
  const isLoading = details === null && errorMessage === null;

  return PealCard(h, {
    children: [
      ...renderOAuthConsentHeader(h, errorMessage, isLoading),
      renderOAuthConsentDetailsList(h, details, options.clientId, redirectHost, staysOnComputer),
      details?.selfRegistered === true &&
        PealCallout(h, {
          body: `The app registered itself and chose its own name, so Peal can't confirm who is behind it. Allow access only if you just started this from an app you trust${staysOnComputer ? " on this computer" : `, and you recognize ${redirectHost}`}.`,
          className: "mt-4",
          title: "Peal hasn't verified this app",
          tone: "warning",
        }),
      renderOAuthScopeList(h, options.scopes),
      renderOAuthWorkspaceSelector(h, options),
      renderOAuthConsentActions(h, options),
    ],
  });
};

/**
 * OAuth 2.1 consent page (`/oauth/consent`) for MCP clients and registered OAuth apps. Shows who
 * asks and where access is sent, and has the person pick the one workspace the app can use.
 */
export const OAuthConsentView = <M>(h: Html.H<M>, options: OAuthConsentViewOptions<M>) =>
  h.main
    .class("min-h-dvh flex items-center justify-center bg-gray-100 px-4 py-10 dark:bg-obsidian-950")
    .children(
      h.div.class("w-full max-w-md space-y-5").children(renderOAuthConsentCard(h, options)),
    );

interface InviteAcceptViewOptions<M> {
  readonly authenticated: boolean;
  readonly error: string | null;
  readonly invitationSlug: string;
  readonly onAccept: M;
  readonly onGoToLogin: M;
  readonly onSignOut?: M;
  readonly showLegalLinks?: boolean;
  readonly submitting: boolean;
  readonly userEmail: string;
  readonly workspaceLabel: string;
}

/**
 * Standalone `/invite/:slug` screen letting invited teammates join a workspace once signed in.
 */
export const InviteAcceptView = <M>(h: Html.H<M>, options: InviteAcceptViewOptions<M>) =>
  h.main
    .class("min-h-dvh flex items-center justify-center bg-gray-100 px-4 py-10 dark:bg-obsidian-950")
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
                  "mb-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300",
                )
                .children(options.error),
            h.p
              .class("text-xs leading-relaxed text-muted-foreground")
              .children(
                options.authenticated
                  ? `Signed in as ${options.userEmail}. Accepting invitation "${options.invitationSlug}" grants workspace membership immediately.`
                  : `Sign in with the invited email address to accept invitation "${options.invitationSlug}".`,
              ),
            h.div.class("mt-5 flex flex-col gap-2").children(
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
              options.authenticated &&
                options.onSignOut !== undefined &&
                PealButton(h, {
                  children: ["Sign out & switch account"],
                  className: "w-full",
                  disabled: options.submitting,
                  onPress: options.onSignOut,
                  size: "sm",
                  variant: "ghost",
                }),
            ),
          ],
        }),
        h.footer
          .class("text-center text-xs leading-relaxed text-gray-500 dark:text-obsidian-400")
          .children(
            h.p.children(
              `You were invited to join ${options.workspaceLabel} because a workspace member entered your email address. If you do not wish to join, you can close this page.`,
            ),
            options.showLegalLinks === true &&
              h.p.class("mt-1.5").children(
                "See Peal's ",
                h.a
                  .attrs({
                    href: "https://peal.social/legal/terms-of-service",
                    rel: "noopener noreferrer",
                    target: "_blank",
                  })
                  .class(
                    "text-gray-700 underline underline-offset-4 transition-colors hover:text-gray-950 dark:text-obsidian-300 dark:hover:text-white",
                  )
                  .children("Terms of Service"),
                ", ",
                h.a
                  .attrs({
                    href: "https://peal.social/legal/privacy-policy",
                    rel: "noopener noreferrer",
                    target: "_blank",
                  })
                  .class(
                    "text-gray-700 underline underline-offset-4 transition-colors hover:text-gray-950 dark:text-obsidian-300 dark:hover:text-white",
                  )
                  .children("Privacy Policy"),
                ", and ",
                h.a
                  .attrs({
                    href: "https://peal.social/legal/data-deletion",
                    rel: "noopener noreferrer",
                    target: "_blank",
                  })
                  .class(
                    "text-gray-700 underline underline-offset-4 transition-colors hover:text-gray-950 dark:text-obsidian-300 dark:hover:text-white",
                  )
                  .children("User Data Deletion"),
                " instructions.",
              ),
          ),
      ),
    );
