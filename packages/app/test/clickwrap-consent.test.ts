import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import { App, AppMessage } from "../src/App.ts";
import {
  HydrateWorkspaceCommand,
  LoadBrowserSessionCommand,
  StartBillingCheckoutCommand,
  StartSocialAuthCommand,
  SubmitEmailAuthCommand,
} from "../src/app/AppCommands.ts";
import { CURRENT_TERMS_VERSION } from "../src/app/AppHelpers.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeEmptyWorkspaceRecord,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";
import { liveBrowser } from "./live-browser.ts";

const appLayer = (url: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer({ userId: "user_clickwrap", workspaceId: "ws_free" }),
  );

const makeRuntimeConfig = (options: {
  readonly billingEnabled: boolean;
  readonly github: boolean;
  readonly google: boolean;
}) => ({
  apiUrl: "https://api.peal.example",
  appUrl: "https://app.peal.example",
  billingEnabled: options.billingEnabled,
  posthogHost: "",
  posthogProxyPath: "",
  posthogPublicKey: null,
  providers: {
    github: options.github,
    google: options.google,
    saml: false,
  },
});

describe("Affirmative clickwrap consent on signup and pre-checkout", () => {
  it.effect(
    "blocks email and OAuth signup on Peal Cloud until the unchecked Terms checkbox is ticked",
    () =>
      Effect.gen(function* () {
        yield* liveBrowser("/signup");
        const scene = yield* HtmlScene.make(App, { route: AppRoute.Signup() }).pipe(
          Effect.provide(appLayer("/signup")),
        );
        scene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        scene.resolve(LoadBrowserSessionCommand.make({}), {
          billingEnabled: true,
          oauthProviders: null,
          runtimeConfig: makeRuntimeConfig({ billingEnabled: true, github: true, google: true }),
          session: { authenticated: false, linkedProviders: [], user: null, workspaces: [] },
          sessionError: null,
          sessions: [],
          workspaces: [],
        });

        // No passive browsewrap copy; unchecked checkbox with canonical legal links.
        scene.expect(Locator.text("By using Peal, you agree", { exact: false })).toBeAbsent();
        scene
          .expect(HtmlLocator.role("link", { name: "Terms of Service" }))
          .toHaveAttribute("href", "https://peal.social/legal/terms-of-service");
        scene
          .expect(HtmlLocator.role("link", { name: "Privacy Policy" }))
          .toHaveAttribute("href", "https://peal.social/legal/privacy-policy");

        const termsCheckbox = HtmlLocator.role("checkbox", {
          name: "I accept the Terms of Service and acknowledge the Privacy Policy",
        });
        const alertLocator = HtmlLocator.role("alert");
        scene.expect(termsCheckbox).toBeChecked(false);

        // Attempt OAuth Google signup while unchecked -> blocked with inline alert (no command sent).
        scene.click(HtmlLocator.role("button", { name: "Sign up with Google" }));
        scene.expect(alertLocator).toExist();
        scene.expect(Locator.text("Accept the Terms of Service", { exact: false })).toExist();

        // Attempt email signup while unchecked -> blocked with inline alert (no command sent).
        scene.type(HtmlLocator.label("Full name"), "Maya Lin");
        scene.type(HtmlLocator.label("Email"), "maya@northstar.example");
        scene.type(HtmlLocator.label("Password"), "SyntheticPassword!1");
        scene.click(HtmlLocator.role("button", { name: "Create account" }));
        scene.expect(Locator.text("Accept the Terms of Service", { exact: false })).toExist();

        // Tick checkbox -> clears error and allows OAuth and email signup submission.
        scene.click(termsCheckbox);
        scene.expect(termsCheckbox).toBeChecked(true);
        scene.expect(alertLocator).toBeAbsent();

        scene.click(HtmlLocator.role("button", { name: "Sign up with GitHub" }));
        scene.resolve(
          StartSocialAuthCommand.make({
            callbackPath: "/",
            provider: "github",
          }),
          { error: null, ok: true as const },
        );

        scene.click(HtmlLocator.role("button", { name: "Create account" }));
        scene.resolve(
          SubmitEmailAuthCommand.make({
            email: "maya@northstar.example",
            mode: "signup",
            name: "Maya Lin",
            password: "SyntheticPassword!1",
            termsAcceptedVersion: CURRENT_TERMS_VERSION,
          }),
          {
            bundle: null,
            error: null,
            ok: true as const,
            redirected: false,
            requiresEmailVerification: true,
            twoFactorRequired: false,
          },
        );

        // The form is done once the account exists. Nothing stays accepted for the next one.
        scene.expect(termsCheckbox).toBeAbsent();
        scene.expect(HtmlLocator.role("heading", { name: "Check your email" })).toExist();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps agreement wording on /login for Peal Cloud (where Google/GitHub sign-in can create accounts) and hides it on self-hosted",
    () =>
      Effect.gen(function* () {
        yield* liveBrowser("/login");
        const cloudScene = yield* HtmlScene.make(App, { route: AppRoute.Login() }).pipe(
          Effect.provide(appLayer("/login")),
        );
        cloudScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        cloudScene.resolve(LoadBrowserSessionCommand.make({}), {
          billingEnabled: true,
          oauthProviders: null,
          runtimeConfig: makeRuntimeConfig({ billingEnabled: true, github: true, google: true }),
          session: { authenticated: false, linkedProviders: [], user: null, workspaces: [] },
          sessionError: null,
          sessions: [],
          workspaces: [],
        });

        cloudScene
          .expect(Locator.text("By continuing, you agree to our", { exact: false }))
          .toExist();
        cloudScene
          .expect(HtmlLocator.role("link", { name: "Terms of Service" }))
          .toHaveAttribute("href", "https://peal.social/legal/terms-of-service");
        cloudScene
          .expect(HtmlLocator.role("link", { name: "Privacy Policy" }))
          .toHaveAttribute("href", "https://peal.social/legal/privacy-policy");

        const selfHostedScene = yield* HtmlScene.make(App, { route: AppRoute.Login() }).pipe(
          Effect.provide(appLayer("/login")),
        );
        selfHostedScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        selfHostedScene.resolve(LoadBrowserSessionCommand.make({}), {
          billingEnabled: false,
          oauthProviders: null,
          runtimeConfig: makeRuntimeConfig({ billingEnabled: false, github: false, google: false }),
          session: { authenticated: false, linkedProviders: [], user: null, workspaces: [] },
          sessionError: null,
          sessions: [],
          workspaces: [],
        });

        selfHostedScene
          .expect(Locator.text("By continuing, you agree to our", { exact: false }))
          .toBeAbsent();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not force Peal Cloud Terms acceptance on self-hosted instances (serverBillingEnabled === false)",
    () =>
      Effect.gen(function* () {
        yield* liveBrowser("/signup");
        const scene = yield* HtmlScene.make(App, { route: AppRoute.Signup() }).pipe(
          Effect.provide(appLayer("/signup")),
        );
        scene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        scene.resolve(LoadBrowserSessionCommand.make({}), {
          billingEnabled: false,
          oauthProviders: null,
          runtimeConfig: makeRuntimeConfig({
            billingEnabled: false,
            github: false,
            google: false,
          }),
          session: { authenticated: false, linkedProviders: [], user: null, workspaces: [] },
          sessionError: null,
          sessions: [],
          workspaces: [],
        });

        scene
          .expect(
            HtmlLocator.role("checkbox", {
              name: "I accept the Terms of Service and acknowledge the Privacy Policy",
            }),
          )
          .toBeAbsent();
        scene.expect(Locator.text("By using Peal, you agree", { exact: false })).toBeAbsent();

        scene.type(HtmlLocator.label("Full name"), "Alex Selfhost");
        scene.type(HtmlLocator.label("Email"), "alex@selfhost.example");
        scene.type(HtmlLocator.label("Password"), "SyntheticPassword!1");
        scene.click(HtmlLocator.role("button", { name: "Create account" }));
        scene.resolve(
          SubmitEmailAuthCommand.make({
            email: "alex@selfhost.example",
            mode: "signup",
            name: "Alex Selfhost",
            password: "SyntheticPassword!1",
          }),
          {
            bundle: null,
            error: null,
            ok: true as const,
            redirected: false,
            requiresEmailVerification: true,
            twoFactorRequired: false,
          },
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "opens the pre-checkout clickwrap modal on Free-to-paid upgrade, blocks until checked, and sends termsAcceptedVersion",
    () =>
      Effect.gen(function* () {
        const freeWorkspace = {
          ...makeEmptyWorkspaceRecord({ id: "ws_free", name: "Northstar Free", slug: "northstar" }),
          planTier: "free" as const,
          sections: { failed: [], loaded: ["entitlements" as const] },
        };
        const initialSnapshot = makeInitialWorkspaceSnapshot();
        yield* liveBrowser("/northstar/settings/billing");
        const scene = yield* HtmlScene.make(App, {
          route: AppRoute.SettingsBilling({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(appLayer("/northstar/settings/billing")));
        scene.loaded("persistedWorkspace", initialSnapshot);
        scene.resolve(LoadBrowserSessionCommand.make({}), {
          billingEnabled: true,
          oauthProviders: null,
          runtimeConfig: makeRuntimeConfig({
            billingEnabled: true,
            github: false,
            google: false,
          }),
          session: {
            authenticated: true,
            linkedProviders: [],
            user: {
              email: "maya@northstar.example",
              id: "user_1",
              name: "Maya",
              twoFactorEnabled: false,
            },
            workspaces: [{ id: freeWorkspace.id, role: "owner" }],
          },
          sessionError: null,
          sessions: [],
          workspaces: [freeWorkspace],
        });
        scene.loaded("persistedWorkspace", {
          account: initialSnapshot.account,
          activeWorkspaceId: freeWorkspace.id,
          workspaces: [freeWorkspace],
        });

        // Clicking "Switch to Pro" opens the pre-checkout clickwrap modal instead of redirecting directly.
        scene.click(HtmlLocator.role("button", { name: "Switch to Pro" }));

        scene.expect(Locator.text("Subscribe to Pro")).toExist();
        scene.expect(Locator.text("$29/month USD", { exact: false })).toExist();
        scene.expect(Locator.text("Sold through Link, LLC", { exact: false })).toExist();
        scene.expect(Locator.text("Monthly auto-renewal", { exact: false })).toExist();
        scene.expect(Locator.text("Cancel anytime online", { exact: false })).toExist();
        scene
          .expect(Locator.text("14-day consumer right of withdrawal", { exact: false }))
          .toExist();
        scene.expect(Locator.text("does not waive this right", { exact: false })).toExist();
        const checkoutDialog = HtmlLocator.role("dialog", { name: "Subscribe to Pro" });
        const inCheckoutDialog = (child: Locator.Locator): Locator.Locator =>
          Locator.make(`in(Subscribe to Pro, ${child.description})`, (root) =>
            Locator.all(root, checkoutDialog).flatMap((node) => Locator.all(node, child)),
          );
        scene
          .expect(inCheckoutDialog(HtmlLocator.role("link", { name: "Terms of Service" })))
          .toHaveAttribute("href", "https://peal.social/legal/terms-of-service");
        scene
          .expect(inCheckoutDialog(HtmlLocator.role("link", { name: "Privacy Policy" })))
          .toHaveAttribute("href", "https://peal.social/legal/privacy-policy");

        const checkoutCheckbox = HtmlLocator.role("checkbox", {
          name: "I accept Peal's Terms of Service and acknowledge the Privacy Policy",
        });
        const continueBtn = HtmlLocator.role("button", { name: "Continue to payment" });
        scene.expect(checkoutCheckbox).toBeChecked(false);
        scene.expect(continueBtn).toBeDisabled();

        // Tick the checkbox -> "Continue to payment" unlocks and submits with termsAcceptedVersion.
        scene.click(checkoutCheckbox);
        scene.expect(checkoutCheckbox).toBeChecked(true);
        scene.expect(continueBtn).toBeDisabled(false);

        scene.click(continueBtn);
        scene.expect(Locator.text("Subscribe to Pro", { exact: false })).toBeAbsent();

        scene.resolve(
          StartBillingCheckoutCommand.make({
            termsAcceptedVersion: CURRENT_TERMS_VERSION,
            tier: "pro",
            workspaceAddress: "northstar",
            workspaceId: "ws_free",
          }),
          { error: null, ok: true as const },
        );
        scene.resolve(HydrateWorkspaceCommand, {
          error: null,
          failedSections: [],
          loadedSections: [],
          workspace: freeWorkspace,
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ignores ConfirmedCheckoutPlan at the state machine level while checkoutTermsAccepted is false",
    () =>
      Effect.gen(function* () {
        const freeWorkspace = {
          ...makeEmptyWorkspaceRecord({ id: "ws_free", name: "Northstar Free", slug: "northstar" }),
          planTier: "free" as const,
          sections: { failed: [], loaded: ["entitlements" as const] },
        };
        yield* liveBrowser("/northstar/settings/billing");
        const story = yield* Story.make(App, {
          route: AppRoute.SettingsBilling({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(appLayer("/northstar/settings/billing")));
        story.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        story.resolve(LoadBrowserSessionCommand.make({}), {
          billingEnabled: true,
          oauthProviders: null,
          runtimeConfig: makeRuntimeConfig({
            billingEnabled: true,
            github: false,
            google: false,
          }),
          session: {
            authenticated: true,
            linkedProviders: [],
            user: {
              email: "maya@northstar.example",
              id: "user_1",
              name: "Maya",
              twoFactorEnabled: false,
            },
            workspaces: [{ id: freeWorkspace.id, role: "owner" }],
          },
          sessionError: null,
          sessions: [],
          workspaces: [freeWorkspace],
        });
        story.loaded("persistedWorkspace", story.model.snapshot);

        story.send(AppMessage.ChangedPlanTier({ tier: "agency" }));
        expect(story.model.activeModal).toBe("confirmCheckout");
        expect(story.model.checkoutConfirmTier).toBe("agency");
        expect(story.model.checkoutTermsAccepted).toBe(false);

        // Must remain open and emit zero commands until accepted.
        story.send(AppMessage.ConfirmedCheckoutPlan());
        expect(story.model.activeModal).toBe("confirmCheckout");

        story.send(AppMessage.ToggledCheckoutTermsAccepted());
        expect(story.model.checkoutTermsAccepted).toBe(true);

        story.send(AppMessage.ConfirmedCheckoutPlan());
        expect(story.model.activeModal).toBe("none");
        expect(story.model.checkoutTermsAccepted).toBe(false);

        story.resolve(
          StartBillingCheckoutCommand.make({
            termsAcceptedVersion: CURRENT_TERMS_VERSION,
            tier: "agency",
            workspaceAddress: "northstar",
            workspaceId: "ws_free",
          }),
          { error: null, ok: true as const },
        );
        story.resolve(HydrateWorkspaceCommand, {
          error: null,
          failedSections: [],
          loadedSections: [],
          workspace: freeWorkspace,
        });
      }).pipe(Effect.scoped),
  );
});
