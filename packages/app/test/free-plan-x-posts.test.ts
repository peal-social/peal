import { assert, describe, it } from "@effect/vitest";
import type { PlanTier } from "@peal/shared/Pricing";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { Story } from "effect/ui/testing";
import { App, AppMessage } from "../src/App.ts";
import {
  CancelSubscriptionCommand,
  HydrateWorkspaceCommand,
  SaveKeptAccountsCommand,
  StartBillingCheckoutCommand,
} from "../src/app/AppCommands.ts";
import { AppNavigation } from "../src/app/AppHelpers.ts";
import {
  evaluateComposerDraft,
  makeDefaultComposerDraft,
} from "../src/features/composer/ComposerView.ts";
import { workspaceBillingSettingsView } from "../src/features/settings/WorkspaceSettingsViews.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import type { SampleConnection, SampleWorkspace } from "../src/state/WorkspaceData.ts";
import {
  makeEmptyWorkspaceRecord,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";
import { liveBrowser } from "./live-browser.ts";

const ProbeMessage = UiSchema.TaggedEnum({ Noop: {} });

const noop = () => ProbeMessage.Noop();

const NOT_ON_PLAN = "The Free plan doesn't include X posts";

const renderBilling = (workspace: SampleWorkspace, serverBillingEnabled = true) =>
  HtmlServer.renderToHtml(
    Html.component({ message: ProbeMessage, model: Schema.Null, name: "BillingProbe" }).make({
      init: ($) => $.set(null),
      update: { Noop: ($) => $.model },
      view: (h) =>
        workspaceBillingSettingsView(h, {
          onChangeByoXClientId: noop,
          onChangeByoXClientSecret: noop,
          onChangePlanTier: noop,
          onChangeXBillingMode: noop,
          onOpenCancelPlanModal: noop(),
          onOpenWithdrawModal: noop(),
          onRemovePaymentMethod: noop(),
          onSaveByoXApp: noop(),
          serverBillingEnabled,
          workspace,
        }),
    }),
    {},
  ).pipe(Effect.map(({ html }) => html.replaceAll("&#39;", "'").replaceAll("&#x27;", "'")));

const connection: SampleConnection = {
  expiresInDays: null,
  handle: "northstar.bsky.social",
  health: "connected",
  id: "conn_0",
  name: "Northstar Bluesky",
  platform: "bluesky",
  xAnalyticsOptIn: false,
};

const free = makeEmptyWorkspaceRecord({ id: "ws_free", name: "Free", slug: "free" });

describe("a renewal payment that failed", () => {
  it.effect("is on the billing page until it is collected", () =>
    Effect.gen(function* () {
      const pro = { ...free, planTier: "pro" as const };
      const failed = yield* renderBilling({ ...pro, billingOverdue: true });
      const collected = yield* renderBilling({ ...pro, billingOverdue: false });
      const title = "Your last payment didn't go through";
      assert.include(failed, title);
      assert.notInclude(collected, title);
    }),
  );
});

describe("X posts on the Free plan", () => {
  it.effect("shows no allowance on Free without dividing by zero, and offers the X app form", () =>
    Effect.gen(function* () {
      for (const xPostsUsedThisMonth of [0, 12]) {
        const html = yield* renderBilling({ ...free, xPostsUsedThisMonth });
        assert.notInclude(html, "NaN");
        assert.notInclude(html, "Infinity");
        assert.notInclude(html, "of 0");
        assert.notInclude(html, ">0 X posts / mo");
        assert.include(html, "X posts with your own X app");
        assert.include(html, "Not included in Free");
        assert.include(html, "Free doesn't include X posts");
        assert.include(html, "X OAuth 2.0 Client ID");
      }
    }),
  );

  it.effect(
    "keeps the count on paid plans, and shows no limit with an own X app or self-hosted",
    () =>
      Effect.gen(function* () {
        const pro = yield* renderBilling({ ...free, planTier: "pro", xPostsUsedThisMonth: 50 });
        assert.include(pro, "150 remaining of 200");
        assert.include(pro, "width:25%");

        const byo = yield* renderBilling({
          ...free,
          byoXAppConfigured: true,
          xBillingMode: "byoApp",
          xPostsUsedThisMonth: 5,
        });
        assert.include(byo, "Unlimited with your own X app");
        assert.notInclude(byo, "Not included in Free");

        const selfHosted = yield* renderBilling(free, false);
        assert.include(selfHosted, "Unlimited with your own X app");
        assert.notInclude(selfHosted, "Not included in");
        assert.notInclude(selfHosted, "X OAuth 2.0 Client ID");
      }),
  );

  it.effect("offers the withdrawal button to consumers, and explains why a business has none", () =>
    Effect.gen(function* () {
      const button = "Withdraw from contract here";
      const paid: SampleWorkspace = { ...free, planTier: "pro" };
      for (const workspace of [paid, { ...paid, boughtAsBusiness: false }]) {
        const consumer = yield* renderBilling(workspace);
        assert.include(consumer, button);
      }

      const business = yield* renderBilling({ ...paid, boughtAsBusiness: true });
      assert.notInclude(business, button);
      assert.include(business, "legal@peal.social");
    }),
  );

  it.effect("shows what accounts past 100 cost on Scale", () =>
    Effect.gen(function* () {
      const scaleWith = (count: number): SampleWorkspace => ({
        ...free,
        connections: Array.from({ length: count }, (_, index) => ({
          ...connection,
          id: `conn_${String(index)}`,
        })),
        planTier: "scale",
      });

      const within = yield* renderBilling(scaleWith(40));
      assert.include(within, "60 remaining of 100, then $1/mo each");
      assert.include(within, "$99/mo");

      const past = yield* renderBilling(scaleWith(134));
      assert.include(past, "100 included, 34 extra for $34/mo");
      assert.include(past, "$133/mo");
      assert.include(past, "width:100%");
    }),
  );

  it.effect("asks which accounts to keep before a smaller plan, then pauses the others", () =>
    Effect.gen(function* () {
      const snapshot = makeInitialWorkspaceSnapshot();
      const base = snapshot.workspaces[0];
      assert.isDefined(base);
      const story = yield* Story.make(App, {
        route: AppRoute.SettingsBilling({ params: { workspace: base.slug } }),
      }).pipe(
        Effect.provide([
          Router.memory({ routes: AppRoute, url: `/${base.slug}/settings/billing` }),
          WorkspaceSnapshotQuery.layerSample,
          makeAppPersistenceLayer({ userId: "user_test", workspaceId: base.id }),
        ]),
      );
      story.loaded("persistedWorkspace", snapshot);
      story.send(AppMessage.ChangedPlanTier({ tier: "free" }));
      assert.equal(story.model.activeModal, "keepAccounts");
      assert.equal(story.model.keptAccountIds.length, 3);
      assert.equal(story.model.snapshot.workspaces[0]?.planTier, base.planTier);

      const swapped = base.connections.at(-1);
      const dropped = story.model.keptAccountIds[0];
      assert.isDefined(swapped);
      assert.isDefined(dropped);
      story.send(AppMessage.ToggledKeptAccount({ connectionId: dropped }));
      story.send(AppMessage.ToggledKeptAccount({ connectionId: swapped.id }));
      story.send(AppMessage.ConfirmedKeptAccounts());

      const after = story.model.snapshot.workspaces[0];
      assert.equal(story.model.activeModal, "none");
      assert.equal(after?.planTier, "free");
      const active = after?.connections.filter((item) => item.paused !== true) ?? [];
      assert.equal(active.length, 3);
      assert.isTrue(active.some((item) => item.id === swapped.id));
      assert.isFalse(active.some((item) => item.id === dropped));

      // A bigger plan needs no question.
      story.send(AppMessage.ChangedPlanTier({ tier: "scale" }));
      assert.equal(story.model.activeModal, "none");
    }).pipe(Effect.scoped),
  );

  describe("a plan change that waits for the accounts to keep", () => {
    const accounts = Array.from({ length: 60 }, (_, index) => ({
      ...connection,
      id: `conn_${String(index)}`,
    }));
    const north: SampleWorkspace = {
      ...makeEmptyWorkspaceRecord({ id: "ws_north", name: "Northstar", slug: "northstar" }),
      connections: accounts,
      planTier: "scale",
    };
    const other: SampleWorkspace = {
      ...makeEmptyWorkspaceRecord({ id: "ws_other", name: "Other studio", slug: "other" }),
      connections: accounts,
      planTier: "scale",
    };

    /** Signed in with two workspaces, with the accounts to keep in the first one being saved. */
    const confirmKeptAccounts = (tier: "free" | "pro") =>
      Effect.gen(function* () {
        const story = yield* Story.make(App, {
          route: AppRoute.SettingsBilling({ params: { workspace: north.slug } }),
        }).pipe(
          Effect.provide([
            Router.memory({ routes: AppRoute, url: `/${north.slug}/settings/billing` }),
            WorkspaceSnapshotQuery.layerSample,
            makeAppPersistenceLayer({ userId: "user_1", workspaceId: north.id }),
          ]),
        );
        story.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        yield* liveBrowser(`/${north.slug}/settings/billing`);
        story.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: true,
            email: "maya@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Maya",
            oauthProviders: null,
            sessionEpoch: story.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "user_1",
            workspaces: [north, other],
          }),
        );
        story.loaded("persistedWorkspace", story.model.snapshot);
        story.send(AppMessage.ChangedPlanTier({ tier }));
        assert.equal(story.model.activeModal, "keepAccounts");
        const accountIds = story.model.keptAccountIds;
        story.send(AppMessage.ConfirmedKeptAccounts());

        return { save: SaveKeptAccountsCommand.make({ accountIds, workspaceId: north.id }), story };
      });

    const saved = { error: null, ok: true };

    for (const tier of ["free", "pro"] as const) {
      const change =
        tier === "free"
          ? CancelSubscriptionCommand.make({ cancelImmediately: false, workspaceId: north.id })
          : StartBillingCheckoutCommand.make({
              tier,
              workspaceAddress: north.slug,
              workspaceId: north.id,
            });

      it.effect(`changes the workspace of those accounts to ${tier}`, () =>
        Effect.gen(function* () {
          const { save, story } = yield* confirmKeptAccounts(tier);
          story.resolve(save, saved);
          assert.equal(story.model.activeModal, "none");
          assert.isFalse(story.model.modalSubmitting);
          story.resolve(change, { error: "Stop here.", ok: false as const, status: 500 });
          story.resolve(HydrateWorkspaceCommand, {
            error: null,
            failedSections: [],
            loadedSections: [],
            workspace: north,
          });
        }).pipe(Effect.scoped),
      );

      it.effect(`changes no workspace to ${tier} after a switch to another one, and says so`, () =>
        Effect.gen(function* () {
          const { save, story } = yield* confirmKeptAccounts(tier);
          story.keepPending(save);
          story.send(
            AppMessage.ChangedRoute({
              route: AppRoute.SettingsBilling({ params: { workspace: other.slug } }),
            }),
          );
          story.loaded("persistedWorkspace", story.model.snapshot);
          story.resolve(HydrateWorkspaceCommand, {
            error: null,
            failedSections: [],
            loadedSections: [],
            workspace: other,
          });
          // The other workspace asks its own question while the first answer is on its way.
          story.send(AppMessage.ChangedPlanTier({ tier: "free" }));

          // A cancellation or a checkout here would be left unanswered, which fails the story.
          story.resolve(save, saved);
          assert.equal(story.model.snapshot.activeWorkspaceId, other.id);
          assert.equal(story.model.activeModal, "keepAccounts");
          assert.equal(story.model.toasts.at(-1)?.title, "The plan of Northstar didn't change");
        }).pipe(Effect.scoped),
      );
    }
  });

  it.effect("says every account will be paused when another Free workspace uses the accounts", () =>
    Effect.gen(function* () {
      const snapshot = makeInitialWorkspaceSnapshot();
      const base = snapshot.workspaces[0];
      assert.isDefined(base);
      const second = { ...base, boughtAsBusiness: true, freeAllowanceTaken: true };
      const story = yield* Story.make(App, {
        route: AppRoute.SettingsBilling({ params: { workspace: base.slug } }),
      }).pipe(
        Effect.provide([
          Router.memory({ routes: AppRoute, url: `/${base.slug}/settings/billing` }),
          WorkspaceSnapshotQuery.layerSample,
          makeAppPersistenceLayer({ userId: "user_test", workspaceId: base.id }),
        ]),
      );
      story.loaded("persistedWorkspace", snapshot);
      story.send(
        AppMessage.WorkspaceHydratedRemote({
          error: null,
          hydrationSeq: 0,
          loadedSections: ["enterprise"],
          syncDrafts: false,
          workspace: second,
        }),
      );
      assert.isTrue(story.model.snapshot.workspaces[0]?.boughtAsBusiness);
      story.send(AppMessage.ChangedPlanTier({ tier: "free" }));
      assert.equal(story.model.activeModal, "cancelPlan");
      assert.equal(story.model.snapshot.workspaces[0]?.planTier, base.planTier);

      const billing = yield* renderBilling({ ...second, connections: [], planTier: "free" });
      assert.include(billing, "Your other Free workspace uses the Free accounts");
      assert.notInclude(billing, "3 remaining of 3");
    }).pipe(Effect.scoped),
  );

  it("blocks only X in the composer, whether or not the post has a link", () => {
    const evaluate = (
      text: string,
      platforms: readonly ("bluesky" | "x")[],
      unavailable: boolean,
    ) =>
      evaluateComposerDraft(
        { ...makeDefaultComposerDraft([]), platforms, text },
        [],
        true,
        undefined,
        true,
        unavailable,
      );

    for (const text of ["No link", "Link https://example.com/a"]) {
      const blocked = evaluate(text, ["bluesky", "x"], true);
      assert.isTrue(blocked.hasBlockingIssues);
      assert.isTrue(blocked.xPlanBlocked);
      assert.isFalse(blocked.xLinkBlocked);
      assert.equal(blocked.platformValidations.flatMap((entry) => entry.issues).length, 1);
      assert.deepEqual(
        blocked.platformValidations.map((entry) => entry.issues.map((issue) => issue.code)),
        [[], ["x_not_on_plan"]],
      );
    }
    assert.isFalse(evaluate("No link", ["bluesky"], true).hasBlockingIssues);
    assert.isFalse(evaluate("No link", ["x"], false).hasBlockingIssues);
  });

  it.effect("refuses to schedule X from a Free workspace, and allows it with an own X app", () =>
    Effect.gen(function* () {
      const snapshot = makeInitialWorkspaceSnapshot();
      const base = snapshot.workspaces[0];
      assert.isDefined(base);

      const schedule = (planTier: PlanTier, ownXApp = false) =>
        Effect.gen(function* () {
          const story = yield* Story.make(App, {
            route: AppRoute.PublishNew({ params: { workspace: base.slug } }),
          }).pipe(
            Effect.provide([
              Router.memory({ routes: AppRoute, url: `/${base.slug}/publish/new` }),
              WorkspaceSnapshotQuery.layerSample,
              makeAppPersistenceLayer({ userId: "user_test", workspaceId: base.id }),
            ]),
          );
          story.loaded("persistedWorkspace", snapshot);
          story.send(AppMessage.ChangedPlanTier({ tier: planTier }));
          if (story.model.activeModal === "keepAccounts") {
            const xAccount = base.connections.find((item) => item.platform === "x");
            assert.isDefined(xAccount);
            for (const connectionId of [...story.model.keptAccountIds, xAccount.id]) {
              story.send(AppMessage.ToggledKeptAccount({ connectionId }));
            }
            story.send(AppMessage.ConfirmedKeptAccounts());
          }
          if (ownXApp) {
            story.send(AppMessage.ChangedByoXClientId({ value: "x_client_free" }));
            story.send(AppMessage.ChangedByoXClientSecret({ value: "secret_synthetic_value" }));
            story.send(AppMessage.SavedByoXApp());
          }
          for (const platform of story.model.composerDraft.platforms) {
            if (platform !== "x") {
              story.send(AppMessage.ToggledComposerPlatform({ platform }));
            }
          }
          if (!story.model.composerDraft.platforms.includes("x")) {
            story.send(AppMessage.ToggledComposerPlatform({ platform: "x" }));
          }
          story.send(AppMessage.ChangedComposerText({ value: "Plain X post" }));
          story.send(AppMessage.SavedComposerPost({ status: "scheduled" }));

          const title = story.model.toasts.at(-1)?.title;
          // A scheduled post leaves the composer for the list. A refused one stays open.
          if (title === "Post scheduled") {
            story.resolve(
              AppNavigation.Publish.push({
                params: { workspace: base.slug },
                search: { view: "list" },
              }),
              "navigated",
            );
          }

          return title;
        }).pipe(Effect.scoped);

      const onFree = yield* schedule("free");
      const onFreeWithOwnApp = yield* schedule("free", true);
      const whenSelfHosted = yield* schedule("selfHosted");
      const onPro = yield* schedule("pro");
      assert.equal(onFree, NOT_ON_PLAN);
      assert.equal(onFreeWithOwnApp, "Post scheduled");
      assert.equal(whenSelfHosted, "Post scheduled");
      assert.equal(onPro, "Post scheduled");
    }),
  );
});
