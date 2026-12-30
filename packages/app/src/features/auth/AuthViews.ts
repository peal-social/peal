import {
  cx,
  pealButton,
  pealCallout,
  pealIcon,
  pealIcons,
  pealMarkSvg,
  pealSelect,
  pealStandaloneCard,
} from "@peal/ui/app";
import * as Array from "effect/Array";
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
    .class("h-4 w-4 shrink-0")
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

/** Signed up, and waiting for the person to open the link in their mail. */
const isAwaitingConfirmation = (options: AuthViewOptions<unknown>): boolean =>
  options.mode === "signup" && (options.authNotice ?? null) !== null;

const authHeading = (options: AuthViewOptions<unknown>): string => {
  if (isAwaitingConfirmation(options)) {
    return "Check your email";
  }

  if (options.twoFactorRequired) {
    return "Two-factor authentication";
  }

  return options.mode === "signup" ? "Create your Peal account" : "Sign in to Peal";
};

const authSubtitle = (options: AuthViewOptions<unknown>): string | null => {
  if (isAwaitingConfirmation(options)) {
    return options.authNotice ?? null;
  }

  if (!options.twoFactorRequired) {
    return null;
  }

  return options.twoFactorUseBackup
    ? "Enter one of your recovery codes."
    : "Enter the 6-digit code from your authenticator app.";
};

const authSubmitLabel = (options: AuthViewOptions<unknown>): string => {
  const isSignup = options.mode === "signup";
  if (options.authSubmitting) {
    return isSignup ? "Creating account…" : "Signing in…";
  }

  return isSignup ? "Create account" : "Sign in with email";
};

const medusaInputBaseClass =
  "h-8 rounded-md bg-ui-bg-field-component hover:bg-ui-bg-field-component-hover px-2.5 txt-compact-small text-ui-fg-base placeholder:text-ui-fg-muted shadow-borders-base transition-fg focus-visible:shadow-borders-interactive-with-active outline-hidden";

const renderTwoFactorForm = <M>(h: Html.H<M>, options: AuthViewOptions<M>) =>
  h.form
    .class("space-y-4")
    .on("submit", options.onSubmitTwoFactor, { preventDefault: true })
    .children(
      h.div.class("space-y-1.5").children(
        h.label
          .attr("for", "auth-2fa-code")
          .class("block txt-compact-xsmall-plus text-ui-fg-subtle")
          .children(options.twoFactorUseBackup ? "Recovery code" : "Authenticator code"),
        h.input
          .attrs({
            autocapitalize: "none",
            autocomplete: "one-time-code",
            "data-slot": "input",
            id: "auth-2fa-code",
            inputmode: options.twoFactorUseBackup ? "text" : "numeric",
            placeholder: options.twoFactorUseBackup ? "PEAL-XXXX-XXXX" : "123456",
            spellcheck: "false",
            type: "text",
          })
          .class(cx(medusaInputBaseClass, "w-full font-mono tracking-wider"))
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
          "flex items-center gap-2 rounded-md text-left txt-compact-xsmall text-ui-fg-subtle transition-fg focus-visible:outline-hidden focus-visible:shadow-borders-focus cursor-pointer pointer-coarse:-my-3 pointer-coarse:min-h-11",
        )
        .on("click", options.onToggleTwoFactorTrustDevice)
        .children(
          h.span
            .attrs({ "aria-hidden": "true", "data-slot": "checkbox" })
            .class(
              cx(
                "inline-flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[3px] text-[10px] font-semibold transition-fg",
                options.twoFactorTrustDevice
                  ? "bg-ui-bg-interactive text-ui-fg-on-color shadow-borders-interactive-with-shadow"
                  : "bg-ui-bg-base text-transparent shadow-borders-base",
              ),
            )
            .children("✓"),
          "Trust this browser for 30 days",
        ),
      pealButton(h, {
        children: [options.authSubmitting ? "Verifying…" : "Verify & sign in"],
        className: "w-full",
        disabled:
          options.authSubmitting || options.twoFactorCode.replaceAll(/\s+/gu, "").length < 6,
        size: "lg",
        type: "submit",
        variant: "primary",
      }),
      h.div.class("flex items-center justify-between pt-1 txt-compact-xsmall").children(
        h.button
          .attr("type", "button")
          .class(
            "rounded-sm text-ui-fg-subtle transition-fg hover:text-ui-fg-base focus-visible:outline-hidden focus-visible:shadow-borders-focus cursor-pointer pointer-coarse:-my-3 pointer-coarse:min-h-11",
          )
          .on("click", options.onToggleTwoFactorBackup)
          .children(
            options.twoFactorUseBackup ? "Use your authenticator app" : "Use a recovery code",
          ),
        h.button
          .attr("type", "button")
          .class(
            "rounded-sm text-ui-fg-subtle transition-fg hover:text-ui-fg-base focus-visible:outline-hidden focus-visible:shadow-borders-focus cursor-pointer pointer-coarse:-my-3 pointer-coarse:min-h-11",
          )
          .on("click", options.onCancelTwoFactor)
          .children("Back to sign in"),
      ),
    );

const oauthButtonClass =
  "relative flex h-8 w-full items-center justify-center gap-2 rounded-md bg-ui-button-neutral px-3 txt-compact-small-plus text-ui-fg-base shadow-buttons-neutral transition-fg hover:bg-ui-button-neutral-hover focus-visible:outline-hidden focus-visible:shadow-buttons-neutral-focus cursor-pointer disabled:cursor-not-allowed disabled:opacity-50";

const renderProviderStack = <M>(h: Html.H<M>, options: AuthViewOptions<M>) => {
  const verb = options.mode === "signup" ? "Sign up" : "Sign in";

  return h.div.class("space-y-2").children(
    options.googleEnabled &&
      h.div.class("relative").children(
        h.button
          .attrs({
            ...(options.authSubmitting ? { disabled: "" } : {}),
            type: "button",
          })
          .class(oauthButtonClass)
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
          .class(oauthButtonClass)
          .on("click", options.onStartSocialAuth("github"))
          .children(renderGitHubIcon(h), h.span.children(`${verb} with GitHub`)),
      ),
  );
};

const renderSsoForm = <M>(h: Html.H<M>, options: AuthViewOptions<M>) =>
  h.details.class("group").children(
    h.summary
      .class(cx(oauthButtonClass, "list-none [&::-webkit-details-marker]:hidden"))
      .children(
        pealIcon(h, pealIcons.lock, "h-3.5 w-3.5 shrink-0 text-ui-fg-muted"),
        h.span.children("Continue with SSO"),
      ),
    h.form
      .class("mt-2.5 flex items-center gap-2")
      .on("submit", options.onSubmitSamlSso, { preventDefault: true })
      .children(
        h.label.attr("for", "auth-saml-domain").class("sr-only").children("Company SSO domain"),
        h.input
          .attrs({
            autocapitalize: "none",
            "data-slot": "input",
            id: "auth-saml-domain",
            placeholder: "company.example",
            spellcheck: "false",
            type: "text",
          })
          .class(cx(medusaInputBaseClass, "min-w-0 flex-1"))
          .value(options.authSamlDomain)
          .on("input", ({ value }) => options.onChangeSamlDomain(value)),
        pealButton(h, {
          children: ["Continue"],
          disabled: options.authSubmitting || options.authSamlDomain.trim().length < 3,
          size: "md",
          type: "submit",
          variant: "secondary",
        }),
      ),
  );

const renderEmailAuthForm = <M>(h: Html.H<M>, options: AuthViewOptions<M>) => {
  const isSignup = options.mode === "signup";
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
              "data-slot": "input",
              id: "auth-name",
              placeholder: "Full name",
              type: "text",
            })
            .class(cx(medusaInputBaseClass, "w-full"))
            .value(options.authName)
            .on("input", ({ value }) => options.onChangeName(value)),
        ),
      h.div.children(
        h.label.attr("for", "auth-email").class("sr-only").children("Email"),
        h.input
          .attrs({
            autocomplete: "email",
            "data-slot": "input",
            id: "auth-email",
            placeholder: "Email",
            type: "email",
          })
          .class(cx(medusaInputBaseClass, "w-full"))
          .value(options.authEmail)
          .on("input", ({ value }) => options.onChangeEmail(value)),
      ),
      h.div.children(
        h.label.attr("for", "auth-password").class("sr-only").children("Password"),
        h.input
          .attrs({
            autocomplete: isSignup ? "new-password" : "current-password",
            "data-slot": "input",
            id: "auth-password",
            placeholder: "Password",
            type: "password",
          })
          .class(cx(medusaInputBaseClass, "w-full"))
          .value(options.authPassword)
          .on("input", ({ value }) => options.onChangePassword(value)),
      ),
      h.div.class("relative pt-0.5").children(
        pealButton(h, {
          children: [authSubmitLabel(options)],
          className: "w-full",
          disabled: emailDisabled,
          size: "lg",
          type: "submit",
          variant: "primary",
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
          "mt-0.5 inline-flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[3px] text-[10px] font-semibold transition-fg focus-visible:outline-hidden focus-visible:shadow-borders-focus cursor-pointer",
          accepted
            ? "bg-ui-bg-interactive text-ui-fg-on-color shadow-borders-interactive-with-shadow"
            : "bg-ui-bg-base text-transparent shadow-borders-base",
        ),
      );

    return h.div
      .class(
        cx(
          "flex items-start gap-2.5 rounded-lg border px-3 py-2.5 txt-xsmall text-ui-fg-subtle",
          options.authError !== null && !accepted
            ? "border-ui-tag-red-border bg-ui-bg-base"
            : "border-ui-border-base bg-ui-bg-base",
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
          h.p.class("flex flex-wrap items-center gap-2 pointer-coarse:-mb-2.5").children(
            h.a
              .attrs({
                href: PEAL_TERMS_URL,
                rel: "noopener noreferrer",
                target: "_blank",
              })
              .class(
                "font-medium text-ui-fg-base underline underline-offset-2 transition-fg hover:text-ui-fg-interactive pointer-coarse:py-2.5",
              )
              .children("Terms of Service"),
            h.span.attr("aria-hidden", "true").class("text-ui-fg-muted").children("·"),
            h.a
              .attrs({
                href: PEAL_PRIVACY_URL,
                rel: "noopener noreferrer",
                target: "_blank",
              })
              .class(
                "font-medium text-ui-fg-base underline underline-offset-2 transition-fg hover:text-ui-fg-interactive pointer-coarse:py-2.5",
              )
              .children("Privacy Policy"),
          ),
        ),
      );
  }

  return h.p
    .class("pt-1 text-center txt-xsmall text-ui-fg-muted")
    .children(
      "By continuing, you agree to our ",
      h.a
        .attrs({ href: PEAL_TERMS_URL, rel: "noopener noreferrer", target: "_blank" })
        .class(
          "text-ui-fg-subtle underline-offset-4 transition-fg hover:text-ui-fg-base hover:underline",
        )
        .children("Terms of Service"),
      " and acknowledge our ",
      h.a
        .attrs({ href: PEAL_PRIVACY_URL, rel: "noopener noreferrer", target: "_blank" })
        .class(
          "text-ui-fg-subtle underline-offset-4 transition-fg hover:text-ui-fg-base hover:underline",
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
export const authScreenView = <M>(h: Html.H<M>, options: AuthViewOptions<M>) => {
  const isSignup = options.mode === "signup";
  const subtitle = authSubtitle(options);
  const hasSocialAuth = options.googleEnabled || options.githubEnabled;
  const awaitingConfirmation = isAwaitingConfirmation(options);

  return h.main
    .class("grid min-h-dvh grid-cols-1 bg-ui-bg-subtle text-ui-fg-base lg:grid-cols-2")
    .children(
      h.div
        .class("flex min-h-dvh flex-col justify-between px-6 py-8 sm:px-12 lg:px-16 lg:py-10")
        .children(
          h.header
            .class("flex items-center gap-3")
            .children(
              h.span
                .class(
                  "inline-flex h-12 w-12 items-center justify-center rounded-xl bg-ui-button-neutral shadow-buttons-neutral",
                )
                .children(pealMarkSvg(h, { idPrefix: "auth-mark", size: 26 })),
              h.span
                .class("txt-compact-large-plus tracking-[-0.02em] text-ui-fg-base")
                .children("Peal"),
            ),

          h.div.class("mx-auto my-auto w-full max-w-[360px] py-10").children(
            h.div
              .class("mb-7 space-y-1.5")
              .children(
                h.h1.class("h1-core text-ui-fg-base").children(authHeading(options)),
                subtitle !== null && h.p.class("txt-small text-ui-fg-subtle").children(subtitle),
              ),
            options.authError !== null &&
              h.div
                .attr("role", "alert")
                .class(
                  "mb-5 rounded-lg border border-ui-tag-red-border bg-ui-bg-base p-3 txt-small text-ui-fg-error",
                )
                .children(options.authError),
            !awaitingConfirmation &&
              options.authNotice !== undefined &&
              options.authNotice !== null &&
              h.div
                .attr("role", "status")
                .class(
                  "mb-5 rounded-lg border border-ui-tag-green-border bg-ui-bg-base p-3 txt-small text-ui-tag-green-text",
                )
                .children(options.authNotice),
            awaitingConfirmation &&
              pealButton(h, {
                children: ["Sign in"],
                className: "w-full",
                onPress: options.onNavigateMode("login"),
                size: "lg",
              }),
            !awaitingConfirmation &&
              (options.twoFactorRequired
                ? renderTwoFactorForm(h, options)
                : h.div
                    .class("space-y-5")
                    .children(
                      hasSocialAuth && renderProviderStack(h, options),
                      hasSocialAuth &&
                        h.div
                          .class("flex items-center gap-3")
                          .children(
                            h.div.class("h-px flex-1 bg-ui-border-base"),
                            h.span.class("txt-compact-xsmall text-ui-fg-muted").children("or"),
                            h.div.class("h-px flex-1 bg-ui-border-base"),
                          ),
                      renderEmailAuthForm(h, options),
                      renderSsoForm(h, options),
                      renderTermsConsent(h, options),
                    )),
          ),

          h.footer
            .class("flex flex-wrap items-center gap-5 txt-compact-xsmall text-ui-fg-subtle")
            .children(
              h.button
                .attr("type", "button")
                .class(
                  "rounded-sm transition-fg hover:text-ui-fg-base focus-visible:outline-hidden focus-visible:shadow-borders-focus cursor-pointer pointer-coarse:-my-3 pointer-coarse:min-h-11",
                )
                .on("click", options.onNavigateMode(isSignup ? "login" : "signup"))
                .children(
                  isSignup ? "Already have an account? Sign in" : "New to Peal? Create account",
                ),
              h.button
                .attr("type", "button")
                .class(
                  "inline-flex items-center gap-1 rounded-sm transition-fg hover:text-ui-fg-base focus-visible:outline-hidden focus-visible:shadow-borders-focus cursor-pointer pointer-coarse:-my-3 pointer-coarse:min-h-11",
                )
                .on("click", options.onContinueDemo)
                .children("Interactive demo", pealIcon(h, pealIcons.chevronRight, "h-3 w-3")),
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

const consentFact = <M>(
  h: Html.H<M>,
  {
    label,
    mono = false,
    value,
  }: { readonly label: string; readonly mono?: boolean | undefined; readonly value: string },
) =>
  h.div
    .key(label)
    .class("flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3")
    .children(
      h.dt.class("txt-compact-small text-ui-fg-subtle").children(label),
      h.dd
        .class(
          mono
            ? "min-w-0 font-mono txt-compact-xsmall break-all text-ui-fg-base"
            : "min-w-0 txt-compact-small break-all text-ui-fg-base",
        )
        .children(value),
    );

const consentListClass =
  "divide-y divide-ui-border-base rounded-lg border border-ui-border-base bg-ui-bg-base txt-small";

const renderOAuthScopeList = <M>(h: Html.H<M>, scopes: readonly string[]) =>
  Array.isReadonlyArrayNonEmpty(scopes) &&
  h.section.class("space-y-3").children(
    h.h2.class("txt-compact-small-plus text-ui-fg-base").children("The app will be able to"),
    h.ul.class(consentListClass).children(
      scopes.map((scope) =>
        h.li
          .key(scope)
          .attr("title", scope)
          .class("px-4 py-3 text-ui-fg-base")
          .children(scopeDescriptions.get(scope) ?? scope),
      ),
    ),
  );

const renderOAuthWorkspaceSelector = <M>(h: Html.H<M>, options: OAuthConsentViewOptions<M>) => {
  if (options.details === null) {
    return false;
  }

  if (Array.isReadonlyArrayEmpty(options.workspaces)) {
    return pealCallout(h, {
      action: [
        h.a
          .attr("href", "/onboarding/welcome")
          .class(
            "inline-flex h-8 items-center justify-center rounded-md bg-ui-button-neutral px-3 txt-compact-small-plus text-ui-fg-base shadow-buttons-neutral transition-fg hover:bg-ui-button-neutral-hover focus-visible:outline-hidden focus-visible:shadow-buttons-neutral-focus",
          )
          .children("Create a workspace"),
      ],
      body: "Create or join one, then connect the app again.",
      title: "You have no workspace this app can use",
      tone: "warning",
    });
  }

  return h.div.class("space-y-2").children(
    pealSelect(h, {
      describedBy: "oauth-consent-workspace-hint",
      id: "oauth-consent-workspace",
      label: "Workspace",
      onChange: options.onSelectWorkspace,
      options: [
        { label: "Choose a workspace", value: "" },
        ...options.workspaces.map((workspace) => ({ label: workspace.name, value: workspace.id })),
      ],
      value: options.selectedWorkspaceId,
    }),
    h.p
      .attr("id", "oauth-consent-workspace-hint")
      .class("txt-xsmall text-ui-fg-subtle")
      .children("The app can use only this one. Revoke access any time in Account > Security."),
  );
};

/**
 * OAuth 2.1 consent page (`/oauth/consent`) for MCP clients and registered OAuth apps. Shows who
 * asks and where access is sent, and has the person pick the one workspace the app can use.
 */
export const oAuthConsentView = <M>(h: Html.H<M>, options: OAuthConsentViewOptions<M>) => {
  const { details } = options;
  const redirectHost = details?.redirectHost ?? "";
  const staysOnComputer = loopbackHost.test(redirectHost);
  const isLoading = details === null && (options.error ?? null) === null;

  return pealStandaloneCard(h, {
    children: [
      isLoading &&
        h.p
          .attrs({ "aria-live": "polite", role: "status" })
          .class("txt-small text-ui-fg-subtle")
          .children("Loading the request…"),
      details?.selfRegistered === true &&
        pealCallout(h, {
          body: `The app chose its own name, so Peal can't confirm who is behind it. Allow access only if you just started this from an app you trust${staysOnComputer ? " on this computer" : `, and you recognize ${redirectHost}`}.`,
          title: "Unverified name",
          tone: "warning",
        }),
      h.dl.class(consentListClass).children(
        details !== null &&
          consentFact(h, {
            label: "Sends access to",
            value: staysOnComputer ? `An app on this computer (${redirectHost})` : redirectHost,
          }),
        consentFact(h, { label: "Client ID", mono: true, value: options.clientId }),
      ),
      renderOAuthScopeList(h, options.scopes),
      renderOAuthWorkspaceSelector(h, options),
      h.div.class("flex flex-col gap-2").children(
        pealButton(h, {
          children: [options.submitting ? "Allowing…" : "Allow access"],
          className: "w-full",
          disabled:
            options.submitting || details === null || options.selectedWorkspaceId.length === 0,
          onPress: options.onApprove,
          size: "lg",
        }),
        pealButton(h, {
          children: ["Deny"],
          className: "w-full",
          disabled: options.submitting,
          onPress: options.onDeny,
          size: "lg",
          variant: "ghost",
        }),
      ),
    ],
    description:
      "It will act with your role. It can't approve ad spend, manage billing, or delete a workspace.",
    error: options.error ?? null,
    markIdPrefix: "consent-mark",
    title: details === null ? "Connect an app" : `Connect ${details.clientName}`,
  });
};

interface InviteAcceptViewOptions<M> {
  readonly authenticated: boolean;
  readonly error: string | null;
  readonly onAccept: M;
  readonly onGoToLogin: M;
  readonly onSignOut?: M;
  readonly showLegalLinks?: boolean;
  readonly submitting: boolean;
  readonly userEmail: string;
  readonly workspaceLabel: string;
}

const inviteLegalLink = <M>(
  h: Html.H<M>,
  { href, label }: { readonly href: string; readonly label: string },
) =>
  h.a
    .attrs({ href, rel: "noopener noreferrer", target: "_blank" })
    .class("text-ui-fg-subtle underline underline-offset-4 transition-fg hover:text-ui-fg-base")
    .children(label);

/**
 * Standalone `/invite/:slug` screen letting invited teammates join a workspace once signed in.
 */
export const inviteAcceptView = <M>(h: Html.H<M>, options: InviteAcceptViewOptions<M>) =>
  pealStandaloneCard(h, {
    children: [
      h.div.class("flex flex-col gap-2").children(
        pealButton(
          h,
          options.authenticated
            ? {
                children: [options.submitting ? "Joining…" : "Accept invitation"],
                className: "w-full",
                disabled: options.submitting,
                onPress: options.onAccept,
                size: "lg",
              }
            : {
                children: ["Sign in to accept"],
                className: "w-full",
                onPress: options.onGoToLogin,
                size: "lg",
              },
        ),
        options.authenticated &&
          options.onSignOut !== undefined &&
          pealButton(h, {
            children: ["Use another account"],
            className: "w-full",
            disabled: options.submitting,
            onPress: options.onSignOut,
            size: "lg",
            variant: "ghost",
          }),
      ),
    ],
    description: options.authenticated
      ? `You're signed in as ${options.userEmail}.`
      : "Sign in with the address the invitation was sent to.",
    error: options.error,
    footer: [
      "You got this invitation because a workspace member entered your email address. Not expecting it? Close this page.",
      options.showLegalLinks === true &&
        h.p.class("mt-1").children(
          inviteLegalLink(h, { href: PEAL_TERMS_URL, label: "Terms of Service" }),
          " · ",
          inviteLegalLink(h, { href: PEAL_PRIVACY_URL, label: "Privacy Policy" }),
          " · ",
          inviteLegalLink(h, {
            href: "https://peal.social/legal/data-deletion",
            label: "User Data Deletion",
          }),
        ),
    ],
    markIdPrefix: "invite-mark",
    title: `Join ${options.workspaceLabel}`,
  });
