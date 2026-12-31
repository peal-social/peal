import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Router } from "effect/ui";
import { Story } from "effect/ui/testing";
import { App, AppMessage } from "../src/App.ts";
import {
  BootstrapWorkspaceCommand,
  LoadBrowserSessionCommand,
  StartSocialAuthCommand,
  SubmitEmailAuthCommand,
} from "../src/app/AppCommands.ts";
import { AppNavigation } from "../src/app/AppHelpers.ts";
import { paidPlanOfRoute, rememberPlanIntent, welcomePathOf } from "../src/app/PlanIntent.ts";
import {
  makeAppPersistenceLayer,
  readPlanIntent,
  savePlanIntent,
} from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import { makeEmptyWorkspaceRecord, WorkspaceSnapshotQuery } from "../src/state/WorkspaceData.ts";
import { liveBrowser } from "./live-browser.ts";

const workspace = makeEmptyWorkspaceRecord({
  id: "ws_new",
  name: "New Studio",
  slug: "new-studio",
});

const openApp = (route: AppRoute) =>
  Effect.gen(function* () {
    const path = AppRoute.printPath(route);
    yield* liveBrowser(path);
    const story = yield* Story.make(App, { route }).pipe(
      Effect.provide([
        Router.memory({ routes: AppRoute, url: path }),
        WorkspaceSnapshotQuery.layerSample,
        makeAppPersistenceLayer({ userId: "user_plan", workspaceId: "pending" }),
      ]),
    );

    return story;
  });

type AppStory = Effect.Success<ReturnType<typeof openApp>>;

const loadSnapshot = (story: AppStory) => story.loaded("persistedWorkspace", story.model.snapshot);

const answerSession = (story: AppStory, workspaces: readonly (typeof workspace)[] | null) =>
  story.resolve(LoadBrowserSessionCommand, {
    billingEnabled: true,
    oauthProviders: null,
    runtimeConfig: null,
    session: {
      authenticated: workspaces !== null,
      linkedProviders: [],
      user:
        workspaces === null
          ? null
          : {
              email: "maya@northstar.example",
              id: "usr_maya",
              name: "Maya Chen",
              twoFactorEnabled: false,
            },
      workspaces: [],
    },
    sessionError: null,
    sessions: [],
    workspaces: [...(workspaces ?? [])],
  });

/** Settles the page change the app asked for, and tells the app it happened, as the router does. */
const follow = (story: AppStory, asked: Parameters<AppStory["resolve"]>[0], route: AppRoute) => {
  story.resolve(asked, "navigated");
  story.send(AppMessage.ChangedRoute({ route }));
};

const billingPage = AppRoute.SettingsBilling({ params: { workspace: "new-studio" } });

const argsOf = (story: AppStory, name: string) =>
  story.pending.find(({ command }) => command.name === name)?.command.args;

const failedSignUp = {
  bundle: null,
  error: "Synthetic refusal",
  ok: false as const,
  redirected: false,
  requiresEmailVerification: false,
  twoFactorRequired: false,
};

describe("a plan chosen on the pricing page", () => {
  for (const plan of ["pro", "agency", "scale"] as const) {
    it.effect(`goes through the confirmation mail, a provider and the welcome page: ${plan}`, () =>
      Effect.gen(function* () {
        const story = yield* openApp(AppRoute.Signup({ search: { plan } }));
        loadSnapshot(story);
        answerSession(story, null);
        story.send(AppMessage.ToggledAuthTermsAccepted());

        story.send(AppMessage.SubmittedEmailAuth());
        assert.deepInclude(argsOf(story, "SubmitEmailAuth"), { mode: "signup", plan });
        story.resolve(SubmitEmailAuthCommand, failedSignUp);

        story.send(AppMessage.StartedSocialAuth({ provider: "google" }));
        story.resolve(
          StartSocialAuthCommand.make({
            callbackPath: `/onboarding/welcome?plan=${plan}`,
            provider: "google",
          }),
          { error: null, ok: true },
        );
        assert.strictEqual(readPlanIntent(), plan);
      }).pipe(Effect.scoped),
    );

    it.effect(`opens the purchase once the workspace exists: ${plan}`, () =>
      Effect.gen(function* () {
        const story = yield* openApp(AppRoute.OnboardingWelcome({ search: { plan } }));
        loadSnapshot(story);
        answerSession(story, []);
        story.send(AppMessage.SelectedOnboardingRole({ role: "creator" }));
        story.resolve(BootstrapWorkspaceCommand, { error: null, ok: true, workspace });
        loadSnapshot(story);

        follow(
          story,
          AppNavigation.SettingsBilling.replace({ params: { workspace: "new-studio" } }),
          billingPage,
        );
        assert.strictEqual(story.model.activeModal, "confirmCheckout");
        assert.strictEqual(story.model.checkoutConfirmTier, plan);
        // Nothing is bought before the buyer accepts the terms.
        assert.isFalse(story.model.checkoutTermsAccepted);

        // Coming back to the page doesn't ask again.
        story.send(AppMessage.ClosedModal());
        story.send(AppMessage.ChangedRoute({ route: billingPage }));
        assert.strictEqual(story.model.activeModal, "none");
      }).pipe(Effect.scoped),
    );
  }

  for (const plan of ["free", "platinum", undefined]) {
    it.effect(`starts a Free workspace on its overview: ${plan ?? "no plan"}`, () =>
      Effect.gen(function* () {
        const search = plan === undefined ? {} : { plan };
        const story = yield* openApp(AppRoute.OnboardingWelcome({ search }));
        loadSnapshot(story);
        answerSession(story, []);
        story.send(AppMessage.SelectedOnboardingRole({ role: "agency" }));
        story.resolve(BootstrapWorkspaceCommand, { error: null, ok: true, workspace });
        loadSnapshot(story);
        story.resolve(
          AppNavigation.WorkspaceIndex.replace({ params: { workspace: "new-studio" } }),
          "navigated",
        );
        assert.isNull(story.model.checkoutIntent);
      }).pipe(Effect.scoped),
    );
  }

  it.effect("is carried by the address in the confirmation mail, or left out of it", () =>
    Effect.sync(() => {
      assert.strictEqual(welcomePathOf("scale"), "/onboarding/welcome?plan=scale");
      assert.strictEqual(welcomePathOf(null), "/onboarding/welcome");
      assert.isNull(paidPlanOfRoute(AppRoute.Signup({ search: { plan: "free" } })));
      assert.isNull(paidPlanOfRoute(AppRoute.Signup({ search: { plan: "PRO" } })));
    }),
  );

  it.effect("is remembered by the tab when the way back lost it, and only once", () =>
    Effect.gen(function* () {
      const story = yield* openApp(AppRoute.Login({ search: {} }));
      savePlanIntent("agency");
      loadSnapshot(story);
      answerSession(story, []);
      story.resolve(
        AppNavigation.OnboardingWelcome.replace({ search: { plan: "agency" } }),
        "navigated",
      );
      assert.isNull(readPlanIntent());
    }).pipe(Effect.scoped),
  );

  it.effect("is forgotten when the next sign-up has none", () =>
    Effect.gen(function* () {
      yield* liveBrowser("/signup");
      savePlanIntent("pro");
      rememberPlanIntent(AppRoute.Signup({ search: {} }));
      assert.isNull(readPlanIntent());
    }).pipe(Effect.scoped),
  );

  it.effect("takes someone who already has a workspace to its billing page", () =>
    Effect.gen(function* () {
      const story = yield* openApp(AppRoute.OnboardingWelcome({ search: { plan: "pro" } }));
      loadSnapshot(story);
      answerSession(story, [workspace]);
      loadSnapshot(story);
      follow(
        story,
        AppNavigation.SettingsBilling.replace({ params: { workspace: "new-studio" } }),
        billingPage,
      );
      // They may pay for a plan already, so nothing opens on its own.
      assert.strictEqual(story.model.activeModal, "none");
    }).pipe(Effect.scoped),
  );
});
