import { assert, describe, it } from "@effect/vitest";
import { SubscribableEventType } from "@peal/shared/WebhookEvents";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import { ByoXAppResponseSchema } from "../src/api/PealBackendClient.ts";
import { App, AppMessage } from "../src/App.ts";
import {
  DeleteByoXAppCommand,
  HydrateWorkspaceCommand,
  RegisterWebhookCommand,
  SaveByoXAppCommand,
  SignOutSessionCommand,
} from "../src/app/AppCommands.ts";
import { AppNavigation } from "../src/app/AppHelpers.ts";
import {
  allWebhookEvents,
  AppModals,
  webhookEventGroups,
} from "../src/features/modals/AppModals.ts";
import { DeveloperWebhooksSettingsView } from "../src/features/settings/DeveloperSettingsViews.ts";
import { webhookEventLabel } from "../src/features/settings/WebhookEventCatalog.ts";
import { WorkspaceBillingSettingsView } from "../src/features/settings/WorkspaceSettingsViews.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeEmptyWorkspaceRecord,
  makeEmptyWorkspaceSnapshot,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";

const ProbeMessage = UiSchema.TaggedEnum({
  Noop: {},
  OpenConnections: {},
  ToggleEvent: { eventName: Schema.String },
});

const makeTestAppLayer = (initialPath: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: initialPath }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer("user_test", "ws_northstar"),
  );

const makeMemoryStorage = (backing: Map<string, string>): Storage => ({
  clear: () => backing.clear(),
  getItem: (key) => backing.get(key) ?? null,
  key: (index) => [...backing.keys()][index] ?? null,
  get length() {
    return backing.size;
  },
  removeItem: (key) => {
    backing.delete(key);
  },
  setItem: (key, value) => {
    backing.set(key, value);
  },
});

const withMockLiveBrowser = <A>(fn: () => A, pathname = "/"): A => {
  const localStorage = makeMemoryStorage(new Map<string, string>());
  const sessionStorage = makeMemoryStorage(new Map<string, string>());

  const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const origLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
  const origLocal = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const origSession = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");

  const mockLocation = {
    assign: () => undefined,
    href: `https://app.peal.example${pathname}`,
    origin: "https://app.peal.example",
    pathname,
    protocol: "https:",
    search: "",
  };

  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { localStorage, location: mockLocation, sessionStorage },
    writable: true,
  });
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: mockLocation,
    writable: true,
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: localStorage,
    writable: true,
  });
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: sessionStorage,
    writable: true,
  });

  try {
    return fn();
  } finally {
    const restore = (key: string, desc: PropertyDescriptor | undefined) => {
      Object.defineProperty(
        globalThis,
        key,
        desc ?? {
          configurable: true,
          value: undefined,
          writable: true,
        },
      );
    };
    restore("window", origWindow);
    restore("location", origLocation);
    restore("localStorage", origLocal);
    restore("sessionStorage", origSession);
  }
};

describe("Webhook event picker and legacy endpoint display", () => {
  it("derives all canonical SubscribableEventType events and excludes connection.* aliases", () => {
    const expectedCanonical = SubscribableEventType.literals.filter(
      (eventType) => !eventType.startsWith("connection."),
    );
    const legacyAliases = SubscribableEventType.literals.filter((eventType) =>
      eventType.startsWith("connection."),
    );

    assert.deepStrictEqual<readonly string[]>(allWebhookEvents, expectedCanonical);
    assert.isAbove(legacyAliases.length, 0);

    for (const alias of legacyAliases) {
      assert.isFalse(allWebhookEvents.some((item) => item === alias));
    }

    const groupedEvents = webhookEventGroups.flatMap((group) =>
      group.events.map((item) => item.eventType),
    );
    assert.equal(groupedEvents.length, expectedCanonical.length);
    assert.deepStrictEqual([...groupedEvents].toSorted(), [...expectedCanonical].toSorted());

    for (const group of webhookEventGroups) {
      assert.isAbove(group.events.length, 0);
      for (const item of group.events) {
        assert.isAbove(item.label.trim().length, 0);
      }
    }

    assert.include(webhookEventLabel("connection.connected"), "social_account.connected");
    assert.include(webhookEventLabel("connection.revoked"), "social_account.disconnected");
    assert.include(
      webhookEventLabel("connection.reauth_required"),
      "social_account.reconnect_required",
    );
  });

  it.effect(
    "renders grouped canonical events in Create Webhook modal, toggles new events, and omits connection.* aliases",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const workspace = snapshot.workspaces[0];
        assert.isDefined(workspace);

        const WebhookModalProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Struct({ selected: Schema.Array(Schema.String) }),
          name: "WebhookModalProbe",
        }).make({
          init: ($) => $.set({ selected: ["post.published"] }),
          update: {
            Noop: ($) => $.model,

            OpenConnections: ($) => $.model,

            ToggleEvent: ($, { eventName }) => {
              const exists = $.model.selected.includes(eventName);

              return $.evolve({
                selected: exists
                  ? $.model.selected.filter((item) => item !== eventName)
                  : [...$.model.selected, eventName],
              });
            },
          },
          view: (h, model) =>
            h.div.children(
              AppModals(h, {
                activeModal: "createWebhook",
                apiKeyName: "",
                apiKeyPreset: "all",
                apiKeyScopes: [],
                copiedFieldId: null,
                deleteAccountConfirm: "",
                deleteWorkspacePhrase: "",
                deleteWorkspaceSlugConfirm: "",
                inviteEmail: "",
                inviteRole: "editor",
                newWorkspaceName: "",
                newWorkspaceSlug: "",
                oauthAppName: "",
                oauthRedirectUri: "",
                onChangeApiKeyName: () => ProbeMessage.Noop(),
                onChangeDeleteAccountConfirm: () => ProbeMessage.Noop(),
                onChangeDeleteWorkspacePhrase: () => ProbeMessage.Noop(),
                onChangeDeleteWorkspaceSlug: () => ProbeMessage.Noop(),
                onChangeInviteEmail: () => ProbeMessage.Noop(),
                onChangeInviteRole: () => ProbeMessage.Noop(),
                onChangeNewWorkspaceName: () => ProbeMessage.Noop(),
                onChangeNewWorkspaceSlug: () => ProbeMessage.Noop(),
                onChangeOAuthAppName: () => ProbeMessage.Noop(),
                onChangeOAuthRedirectUri: () => ProbeMessage.Noop(),
                onChangeUploadAltText: () => ProbeMessage.Noop(),
                onChangeUploadFilename: () => ProbeMessage.Noop(),
                onChangeUploadMediaType: () => ProbeMessage.Noop(),
                onChangeWebhookUrl: () => ProbeMessage.Noop(),
                onClose: ProbeMessage.Noop(),
                onConfirmCancelPlan: ProbeMessage.Noop(),
                onConfirmDeleteAccount: ProbeMessage.Noop(),
                onConfirmDeleteWorkspace: ProbeMessage.Noop(),
                onConnectPlatform: () => ProbeMessage.Noop(),
                onCopyValue: () => ProbeMessage.Noop(),
                onOpenClientConnectPreview: ProbeMessage.Noop(),
                onResetClientConnectLink: ProbeMessage.Noop(),
                onSelectApiKeyPreset: () => ProbeMessage.Noop(),
                onSubmitCreateApiKey: ProbeMessage.Noop(),
                onSubmitCreateWebhook: ProbeMessage.Noop(),
                onSubmitCreateWorkspace: ProbeMessage.Noop(),
                onSubmitInviteMember: ProbeMessage.Noop(),
                onSubmitRegisterOAuthApp: ProbeMessage.Noop(),
                onSubmitUploadMedia: ProbeMessage.Noop(),
                onToggleApiKeyScope: () => ProbeMessage.Noop(),
                onToggleWebhookEvent: (eventName) => ProbeMessage.ToggleEvent({ eventName }),
                recoveryCodes: [],
                revealTokenLabel: "",
                revealTokenValue: "",
                uploadAltText: "",
                uploadFilename: "",
                uploadMediaType: "image/jpeg",
                webhookEvents: model.selected,
                webhookUrl: "https://hooks.company.example/events",
                workspace,
              }),
            ),
        });

        const scene = yield* HtmlScene.make(WebhookModalProbe, {});

        for (const group of webhookEventGroups) {
          scene.expect(Locator.text(group.label)).toExist();
        }

        for (const eventName of allWebhookEvents) {
          scene.expect(Locator.text(eventName)).toExist();
        }

        scene.expect(Locator.text("connection.connected")).toBeAbsent();
        scene.expect(Locator.text("connection.revoked")).toBeAbsent();
        scene.expect(Locator.text("connection.reauth_required")).toBeAbsent();

        scene.expect(Locator.text(`1 of ${String(allWebhookEvents.length)} selected`)).toExist();

        for (const targetEvent of [
          "review.decision_recorded",
          "ad_change.approved",
          "analytics.synced",
          "media.ready",
        ] as const) {
          const checkbox = HtmlLocator.role("checkbox", { name: new RegExp(targetEvent, "u") });
          scene.expect(checkbox).toHaveAttribute("aria-checked", "false");
          scene.click(checkbox);
          scene.expect(checkbox).toHaveAttribute("aria-checked", "true");
        }

        scene.expect(Locator.text(`5 of ${String(allWebhookEvents.length)} selected`)).toExist();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "submits newly added canonical webhook events through RegisterWebhookCommand in live mode",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const ws = snapshot.workspaces[0];
        assert.isDefined(ws);

        const s = yield* Story.make(App, {
          route: AppRoute.SettingsWebhooks({ params: { workspace: ws.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${ws.slug}/settings/webhooks`)));
        s.loaded("persistedWorkspace", snapshot);

        withMockLiveBrowser(() => {
          // Authenticate into live mode.
          s.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: true,
              email: "owner@acme.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Owner",
              oauthProviders: null,
              sessionEpoch: s.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: "usr_owner",
              workspaces: [{ ...ws, sampleDataActive: false }],
            }),
          );
          s.send(AppMessage.OpenedModal({ modal: "createWebhook" }));
          s.send(AppMessage.ChangedNewWebhookUrl({ url: "https://hooks.acme.example/v2" }));

          // Deselect defaults and pick new event types.
          const initialEvents = s.model.newWebhookEvents;
          for (const defaultEvent of initialEvents) {
            s.send(AppMessage.ToggledWebhookEvent({ eventName: defaultEvent }));
          }
          for (const eventName of [
            "review.decision_recorded",
            "ad_change.approved",
            "analytics.synced",
            "media.ready",
          ] as const) {
            s.send(AppMessage.ToggledWebhookEvent({ eventName }));
          }

          s.send(AppMessage.CreatedWebhookEndpoint());
          s.resolve(
            RegisterWebhookCommand.make({
              events: [
                "review.decision_recorded",
                "ad_change.approved",
                "analytics.synced",
                "media.ready",
              ],
              url: "https://hooks.acme.example/v2",
              workspaceId: ws.id,
            }),
            {
              data: {
                endpointId: "wh_live_new_1",
                secret: "whsec_synthetic_12345678",
              },
              ok: true,
            },
          );

          const hydratedWorkspace = s.model.snapshot.workspaces[0];
          assert.isDefined(hydratedWorkspace);
          const created = hydratedWorkspace.webhooks.find((hook) => hook.id === "wh_live_new_1");
          assert.isDefined(created);
          assert.deepStrictEqual(created.events, [
            "review.decision_recorded",
            "ad_change.approved",
            "analytics.synced",
            "media.ready",
          ]);
          s.resolve(HydrateWorkspaceCommand, {
            failedSections: [],
            loadedSections: [],
            workspace: hydratedWorkspace,
          });
        }, `/${ws.slug}/settings/webhooks`);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "renders legacy connection.* event badges cleanly on existing endpoints in DeveloperWebhooksSettingsView",
    () =>
      Effect.gen(function* () {
        const base = makeEmptyWorkspaceRecord({
          id: "ws_legacy_wh",
          name: "Legacy Webhooks",
          slug: "legacy-wh",
        });
        const workspace = {
          ...base,
          webhooks: [
            {
              active: true,
              events: [
                "connection.connected",
                "connection.revoked",
                "connection.reauth_required",
                "post.published",
              ],
              id: "wh_legacy_1",
              lastDeliveryStatus: "200 OK · 2m ago",
              signingSecret: "",
              url: "https://hooks.legacy.example/events",
            },
          ],
          webhooksSynced: true,
        };

        const LegacyWebhooksProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "LegacyWebhooksProbe",
        }).make({
          init: ($) => $.set(null),
          update: {
            Noop: ($) => $.model,

            OpenConnections: ($) => $.model,

            ToggleEvent: ($) => $.model,
          },
          view: (h) =>
            DeveloperWebhooksSettingsView(h, {
              copiedFieldId: null,
              isLiveMode: true,
              onCloseMenus: ProbeMessage.Noop(),
              onCopySigningSecret: () => ProbeMessage.Noop(),
              onDeleteWebhook: () => ProbeMessage.Noop(),
              onOpenCreateWebhookModal: ProbeMessage.Noop(),
              onRotateSigningSecret: () => ProbeMessage.Noop(),
              onSendTestWebhook: () => ProbeMessage.Noop(),
              onToggleRowMenu: () => ProbeMessage.Noop(),
              onToggleWebhookActive: () => ProbeMessage.Noop(),
              openRowMenuId: null,
              workspace,
            }),
        });

        const scene = yield* HtmlScene.make(LegacyWebhooksProbe, {});
        scene.expect(Locator.text("connection.connected")).toExist();
        scene.expect(Locator.text("connection.revoked")).toExist();
        scene.expect(Locator.text("connection.reauth_required")).toExist();
        scene.expect(Locator.text("+1")).toExist();
      }).pipe(Effect.scoped),
  );
});

describe("BYO X reconnect warnings and connectionsOnOtherClient handling", () => {
  it("decodes connectionsOnOtherClient optionally from BYO X app API responses", () => {
    const ByoXAppJsonSchema = Schema.fromJsonString(ByoXAppResponseSchema);
    const putDecoded = Schema.decodeSync(ByoXAppJsonSchema)(
      JSON.stringify({
        clientId: "x_client_byo_123",
        configured: true,
        connectionsOnOtherClient: 2,
      }),
    );
    assert.equal(putDecoded.configured, true);
    assert.equal(putDecoded.clientId, "x_client_byo_123");
    assert.equal(putDecoded.connectionsOnOtherClient, 2);

    const deleteDecoded = Schema.decodeSync(ByoXAppJsonSchema)(
      JSON.stringify({
        configured: false,
      }),
    );
    assert.equal(deleteDecoded.configured, false);
    assert.isUndefined(deleteDecoded.connectionsOnOtherClient);
  });

  it.effect(
    "warns before changing or removing a configured BYO X app and shows reconnect banner when connectionsOnOtherClient > 0",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const base = snapshot.workspaces[0];
        assert.isDefined(base);
        const configuredWorkspace = {
          ...base,
          byoXAppClientId: "x_byo_existing_1",
          byoXAppConfigured: true,
          xBillingMode: "byoApp" as const,
        };

        const renderBillingProbe = (options: {
          readonly clientIdDraft: string;
          readonly otherClientCount: number;
          readonly workspace: typeof configuredWorkspace;
        }) =>
          Html.component({
            message: ProbeMessage,
            model: Schema.Struct({ openedConnections: Schema.Boolean }),
            name: "ByoXBillingProbe",
          }).make({
            init: ($) => $.set({ openedConnections: false }),
            update: {
              Noop: ($) => $.model,

              OpenConnections: ($) => $.evolve({ openedConnections: true }),

              ToggleEvent: ($) => $.model,
            },
            view: (h, model) =>
              h.div.children(
                model.openedConnections && h.span.children("OPENED_CONNECTIONS"),
                WorkspaceBillingSettingsView(h, {
                  byoXClientIdDraft: options.clientIdDraft,
                  byoXClientSecretDraft: "",
                  byoXConnectionsOnOtherClient: options.otherClientCount,
                  onChangeByoXClientId: () => ProbeMessage.Noop(),
                  onChangeByoXClientSecret: () => ProbeMessage.Noop(),
                  onChangePlanTier: () => ProbeMessage.Noop(),
                  onChangeXBillingMode: () => ProbeMessage.Noop(),
                  onChangeXMonthlyCapDollars: () => ProbeMessage.Noop(),
                  onOpenCancelPlanModal: ProbeMessage.Noop(),
                  onOpenConnectionsSettings: ProbeMessage.OpenConnections(),
                  onRemoveByoXApp: ProbeMessage.Noop(),
                  onRemovePaymentMethod: ProbeMessage.Noop(),
                  onSaveByoXApp: ProbeMessage.Noop(),
                  serverBillingEnabled: true,
                  workspace: options.workspace,
                  xMonthlyCapDraft: "25",
                }),
              ),
          });

        // 1. Existing BYO X app configured: inline warning shown before changing/removing.
        const configuredScene = yield* HtmlScene.make(
          renderBillingProbe({
            clientIdDraft: "x_byo_existing_1",
            otherClientCount: 0,
            workspace: configuredWorkspace,
          }),
          {},
        );
        configuredScene
          .expect(
            Locator.text(
              "Changing the Client ID or removing this app requires reconnecting X accounts",
            ),
          )
          .toExist();
        configuredScene.expect(Locator.text("Reconnect 1 existing X account")).toBeAbsent();

        // 2. User edits Client ID to a different value: specific change warning shown.
        const changingScene = yield* HtmlScene.make(
          renderBillingProbe({
            clientIdDraft: "x_byo_replacement_2",
            otherClientCount: 0,
            workspace: configuredWorkspace,
          }),
          {},
        );
        changingScene
          .expect(Locator.text("Changing the Client ID requires reconnecting X accounts"))
          .toExist();

        // 3. After saving with connectionsOnOtherClient = 2: actionable reconnect banner appears.
        const savedWithOtherScene = yield* HtmlScene.make(
          renderBillingProbe({
            clientIdDraft: "x_byo_existing_1",
            otherClientCount: 2,
            workspace: configuredWorkspace,
          }),
          {},
        );
        savedWithOtherScene.expect(Locator.text("Reconnect 2 existing X accounts")).toExist();
        savedWithOtherScene.click(HtmlLocator.role("button", { name: "Open Connections" }));
        savedWithOtherScene.expect(Locator.text("OPENED_CONNECTIONS")).toExist();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "surfaces reconnect guidance toast and state when SaveByoXAppCommand returns connectionsOnOtherClient > 0, and clears on remove or workspace switch",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const wsA = snapshot.workspaces[0];
        assert.isDefined(wsA);
        const wsB = makeEmptyWorkspaceRecord({
          id: "ws_beta_byo",
          name: "Beta Studio",
          slug: "beta-studio",
        });

        const s = yield* Story.make(App, {
          route: AppRoute.SettingsBilling({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/settings/billing`)));
        s.loaded("persistedWorkspace", snapshot);

        withMockLiveBrowser(() => {
          s.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: true,
              email: "owner@acme.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Owner",
              oauthProviders: null,
              sessionEpoch: s.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: "usr_owner",
              workspaces: [
                { ...wsA, sampleDataActive: false },
                { ...wsB, sampleDataActive: false },
              ],
            }),
          );

          // Save BYO X app and receive connectionsOnOtherClient: 2 from server.
          s.send(AppMessage.ChangedByoXClientId({ value: "x_client_custom_1" }));
          s.send(AppMessage.ChangedByoXClientSecret({ value: "secret_synthetic_value_1234" }));
          s.send(AppMessage.SavedByoXApp());
          s.resolve(
            SaveByoXAppCommand.make({
              clientId: "x_client_custom_1",
              clientSecret: "secret_synthetic_value_1234",
              workspaceId: wsA.id,
            }),
            {
              data: {
                clientId: "x_client_custom_1",
                configured: true,
                connectionsOnOtherClient: 2,
              },
              ok: true,
            },
          );

          assert.equal(s.model.byoXConnectionsOnOtherClient, 2);
          const saveToast = s.model.toasts.at(-1);
          assert.isDefined(saveToast);
          assert.equal(saveToast.tone, "warning");
          assert.include(saveToast.title, "reconnect existing X accounts");
          assert.include(saveToast.description ?? "", "2 existing X accounts");

          // Stale BYO response from background workspace B does not overwrite active workspace A banner.
          s.send(
            AppMessage.ByoXAppUpdatedRemote({
              clientId: "x_client_b",
              configured: true,
              connectionsOnOtherClient: 0,
              error: null,
              ok: true,
              workspaceId: wsB.id,
            }),
          );
          assert.equal(s.model.byoXConnectionsOnOtherClient, 2);

          // Removing BYO X app clears connectionsOnOtherClient and reminds user to reconnect.
          s.send(AppMessage.RemovedByoXApp());
          s.resolve(DeleteByoXAppCommand.make({ workspaceId: wsA.id }), {
            data: { configured: false },
            ok: true,
          });
          assert.equal(s.model.byoXConnectionsOnOtherClient, 0);
          const removeToast = s.model.toasts.at(-1);
          assert.isDefined(removeToast);
          assert.include(removeToast.description ?? "", "Reconnect");

          // Re-save with connectionsOnOtherClient: 0 -> standard success toast, count stays 0.
          s.send(AppMessage.ChangedByoXClientId({ value: "x_client_custom_2" }));
          s.send(AppMessage.ChangedByoXClientSecret({ value: "secret_synthetic_value_5678" }));
          s.send(AppMessage.SavedByoXApp());
          s.resolve(
            SaveByoXAppCommand.make({
              clientId: "x_client_custom_2",
              clientSecret: "secret_synthetic_value_5678",
              workspaceId: wsA.id,
            }),
            {
              data: {
                clientId: "x_client_custom_2",
                configured: true,
                connectionsOnOtherClient: 0,
              },
              ok: true,
            },
          );
          assert.equal(s.model.byoXConnectionsOnOtherClient, 0);
          assert.equal(s.model.toasts.at(-1)?.tone, "success");

          // Workspace switch and sign-out both reset byoXConnectionsOnOtherClient to 0.
          s.send(
            AppMessage.ByoXAppUpdatedRemote({
              clientId: "x_client_custom_2",
              configured: true,
              connectionsOnOtherClient: 3,
              error: null,
              ok: true,
              workspaceId: wsA.id,
            }),
          );
          assert.equal(s.model.byoXConnectionsOnOtherClient, 3);
          s.send(AppMessage.SelectedWorkspace({ workspaceId: wsB.id }));
          s.loaded("persistedWorkspace", s.model.snapshot);
          s.resolve(
            AppNavigation.Publish.push({
              params: { workspace: wsB.slug },
              search: { view: s.model.publishViewMode },
            }),
            "navigated",
          );
          s.resolve(HydrateWorkspaceCommand, {
            failedSections: [],
            loadedSections: [],
            workspace: wsB,
          });
          assert.equal(s.model.byoXConnectionsOnOtherClient, 0);

          s.send(
            AppMessage.ByoXAppUpdatedRemote({
              clientId: "x_client_b_2",
              configured: true,
              connectionsOnOtherClient: 1,
              error: null,
              ok: true,
              workspaceId: wsB.id,
            }),
          );
          assert.equal(s.model.byoXConnectionsOnOtherClient, 1);
          s.send(AppMessage.SignedOut());
          s.resolve(SignOutSessionCommand.make({}), { data: {}, ok: true });
          s.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
          s.resolve(AppNavigation.Login.replace(), "navigated");
          assert.equal(s.model.byoXConnectionsOnOtherClient, 0);
        }, `/${wsA.slug}/settings/billing`);
      }).pipe(Effect.scoped),
  );
});
