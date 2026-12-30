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
  ConfigureXGuardrailCommand,
  DeleteByoXAppCommand,
  HydrateWorkspaceCommand,
  RegisterWebhookCommand,
  RevokeWebhookCommand,
  SaveByoXAppCommand,
  SignOutSessionCommand,
} from "../src/app/AppCommands.ts";
import { activeWorkspaceOf, AppNavigation } from "../src/app/AppHelpers.ts";
import { workspaceToastAction, workspaceToastsOf } from "../src/app/WorkspaceToasts.ts";
import {
  allWebhookEvents,
  appModals,
  webhookEventGroups,
} from "../src/features/modals/AppModals.ts";
import { developerWebhooksSettingsView } from "../src/features/settings/DeveloperSettingsViews.ts";
import {
  defaultWebhookEvents,
  webhookEventLabel,
} from "../src/features/settings/WebhookEventCatalog.ts";
import { workspaceBillingSettingsView } from "../src/features/settings/WorkspaceSettingsViews.ts";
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
    makeAppPersistenceLayer({ userId: "user_test", workspaceId: "ws_northstar" }),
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
    const restore = (key: string, descriptor: PropertyDescriptor | undefined) => {
      Object.defineProperty(
        globalThis,
        key,
        descriptor ?? {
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
              appModals(h, {
                activeModal: "createWebhook",
                apiKeyName: "",
                apiKeyPreset: "all",
                apiKeyScopes: [],
                copiedFieldId: null,
                deleteAccountConfirm: "",
                deleteWorkspaceSlugConfirm: "",
                inviteEmail: "",
                inviteRole: "editor",
                newWorkspaceName: "",
                newWorkspaceSlug: "",
                oauthAppName: "",
                oauthRedirectUri: "",
                onChangeApiKeyName: () => ProbeMessage.Noop(),
                onChangeDeleteAccountConfirm: () => ProbeMessage.Noop(),
                onChangeDeleteWorkspaceSlug: () => ProbeMessage.Noop(),
                onChangeInviteEmail: () => ProbeMessage.Noop(),
                onChangeInviteRole: () => ProbeMessage.Noop(),
                onChangeNewWorkspaceName: () => ProbeMessage.Noop(),
                onChangeNewWorkspaceSlug: () => ProbeMessage.Noop(),
                onChangeOAuthAppName: () => ProbeMessage.Noop(),
                onChangeOAuthRedirectUri: () => ProbeMessage.Noop(),
                onChangeUploadAltText: () => ProbeMessage.Noop(),
                onChangeWebhookUrl: () => ProbeMessage.Noop(),
                onClose: ProbeMessage.Noop(),
                onConfirmCancelPlan: ProbeMessage.Noop(),
                onConfirmDeleteAccount: ProbeMessage.Noop(),
                onConfirmDeleteWorkspace: ProbeMessage.Noop(),
                onConnectPlatform: () => ProbeMessage.Noop(),
                onCopyValue: () => ProbeMessage.Noop(),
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
          scene.expect(Locator.attr("title", eventName)).toExist();
        }

        scene.expect(Locator.attr("title", "connection.connected")).toBeAbsent();
        scene.expect(Locator.attr("title", "connection.revoked")).toBeAbsent();
        scene.expect(Locator.attr("title", "connection.reauth_required")).toBeAbsent();

        for (const targetEvent of [
          "review.decision_recorded",
          "ad_change.approved",
          "analytics.synced",
          "media.ready",
        ] as const) {
          const checkbox = Locator.attr("title", targetEvent);
          scene.expect(checkbox).toHaveAttribute("aria-checked", "false");
          scene.click(checkbox);
          scene.expect(checkbox).toHaveAttribute("aria-checked", "true");
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "submits newly added canonical webhook events through RegisterWebhookCommand in live mode",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const workspace = snapshot.workspaces[0];
        assert.isDefined(workspace);

        const story = yield* Story.make(App, {
          route: AppRoute.SettingsWebhooks({ params: { workspace: workspace.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${workspace.slug}/settings/webhooks`)));
        story.loaded("persistedWorkspace", snapshot);

        withMockLiveBrowser(() => {
          // Authenticate into live mode.
          story.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: true,
              email: "owner@acme.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Owner",
              oauthProviders: null,
              sessionEpoch: story.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: "usr_owner",
              workspaces: [{ ...workspace, sampleDataActive: false }],
            }),
          );
          story.send(AppMessage.OpenedModal({ modal: "createWebhook" }));
          story.send(AppMessage.ChangedNewWebhookUrl({ url: "https://hooks.acme.example/v2" }));

          // Deselect defaults and pick new event types.
          const initialEvents = story.model.newWebhookEvents;
          for (const defaultEvent of initialEvents) {
            story.send(AppMessage.ToggledWebhookEvent({ eventName: defaultEvent }));
          }
          for (const eventName of [
            "review.decision_recorded",
            "ad_change.approved",
            "analytics.synced",
            "media.ready",
          ] as const) {
            story.send(AppMessage.ToggledWebhookEvent({ eventName }));
          }

          story.send(AppMessage.CreatedWebhookEndpoint());
          story.resolve(
            RegisterWebhookCommand.make({
              events: [
                "review.decision_recorded",
                "ad_change.approved",
                "analytics.synced",
                "media.ready",
              ],
              url: "https://hooks.acme.example/v2",
              workspaceId: workspace.id,
            }),
            {
              data: {
                endpointId: "wh_live_new_1",
                secret: "whsec_synthetic_12345678",
              },
              ok: true,
            },
          );

          const hydratedWorkspace = story.model.snapshot.workspaces[0];
          assert.isDefined(hydratedWorkspace);
          const created = hydratedWorkspace.webhooks.find((hook) => hook.id === "wh_live_new_1");
          assert.isDefined(created);
          assert.deepStrictEqual(created.events, [
            "review.decision_recorded",
            "ad_change.approved",
            "analytics.synced",
            "media.ready",
          ]);
          story.resolve(HydrateWorkspaceCommand, {
            failedSections: [],
            loadedSections: [],
            workspace: hydratedWorkspace,
          });
        }, `/${workspace.slug}/settings/webhooks`);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "renders legacy connection.* event badges cleanly on existing endpoints in developerWebhooksSettingsView",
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
            developerWebhooksSettingsView(h, {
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
        scene
          .expect(Locator.attr("title", workspace.webhooks[0]?.events.join(", ") ?? ""))
          .toExist();
        scene.expect(Locator.text("+2", { exact: false })).toExist();
      }).pipe(Effect.scoped),
  );
  it.effect("keeps an old endpoint that is still active in the list, and offers to delete it", () =>
    Effect.gen(function* () {
      const snapshot = makeInitialWorkspaceSnapshot();
      const initialWorkspace = snapshot.workspaces[0];
      const old = initialWorkspace?.webhooks[0];
      assert.isDefined(initialWorkspace);
      assert.isDefined(old);
      const story = yield* Story.make(App, {
        route: AppRoute.SettingsWebhooks({ params: { workspace: initialWorkspace.slug } }),
      }).pipe(Effect.provide(makeTestAppLayer(`/${initialWorkspace.slug}/settings/webhooks`)));
      story.loaded("persistedWorkspace", snapshot);
      story.send(
        AppMessage.WebhookRotatedRemote({
          error: null,
          newEndpointId: "wh_new",
          ok: true,
          oldEndpointId: old.id,
          oldEndpointRevoked: false,
          secret: "whsec_synthetic_rotated_1234",
          workspaceId: initialWorkspace.id,
        }),
      );
      assert.equal(story.model.revealTokenValue, "whsec_synthetic_rotated_1234");
      assert.deepEqual(
        story.model.toasts.map(({ title }) => title),
        [],
      );

      // The list loads again right away, from a server that knows nothing about the warning.
      const listed = activeWorkspaceOf(story.model.snapshot);
      story.resolve(HydrateWorkspaceCommand, {
        failedSections: [],
        loadedSections: ["webhooks"],
        workspace: {
          ...listed,
          webhooks: listed.webhooks.map(({ replaced: _replaced, ...hook }) => hook),
          webhooksSynced: true,
        },
      });
      const workspace = activeWorkspaceOf(story.model.snapshot);
      assert.deepEqual(
        workspace.webhooks.slice(0, 2).map((hook) => hook.id),
        ["wh_new", old.id],
      );

      const [toast] = workspaceToastsOf(story.model, workspace);
      assert.deepInclude(toast, { actionLabel: "Delete old endpoint", tone: "warning" });
      assert.isDefined(toast);

      // Dismissing it keeps the endpoint, which the row menu can still delete.
      story.send(AppMessage.DismissedToast({ id: toast.id }));
      assert.isEmpty(workspaceToastsOf(story.model, activeWorkspaceOf(story.model.snapshot)));
      assert.lengthOf(activeWorkspaceOf(story.model.snapshot).webhooks, workspace.webhooks.length);
      assert.deepEqual(
        workspaceToastAction(toast.id),
        AppMessage.DeletedWebhook({ webhookId: old.id }),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the old endpoint and its warning until the server has deleted it", () =>
    Effect.gen(function* () {
      const snapshot = makeInitialWorkspaceSnapshot();
      const [initialWorkspace] = snapshot.workspaces;
      const [old] = initialWorkspace?.webhooks ?? [];
      assert.isDefined(initialWorkspace);
      assert.isDefined(old);
      const path = `/${initialWorkspace.slug}/settings/webhooks`;
      const story = yield* Story.make(App, {
        route: AppRoute.SettingsWebhooks({ params: { workspace: initialWorkspace.slug } }),
      }).pipe(Effect.provide(makeTestAppLayer(path)));
      story.loaded("persistedWorkspace", snapshot);
      story.send(
        AppMessage.WebhookRotatedRemote({
          error: null,
          newEndpointId: "wh_new",
          ok: true,
          oldEndpointId: old.id,
          oldEndpointRevoked: false,
          secret: "whsec_synthetic_rotated_1234",
          workspaceId: initialWorkspace.id,
        }),
      );
      const load = () => {
        const workspace = activeWorkspaceOf(story.model.snapshot);
        story.resolve(HydrateWorkspaceCommand, {
          failedSections: [],
          loadedSections: ["webhooks"],
          workspace: { ...workspace, webhooksSynced: true },
        });
      };
      load();

      withMockLiveBrowser(() => {
        const listed = () =>
          activeWorkspaceOf(story.model.snapshot)
            .webhooks.filter(({ id }) => id === old.id)
            .map(({ id, replaced }) => ({ id, replaced }));
        const shown = () =>
          [
            ...workspaceToastsOf(story.model, activeWorkspaceOf(story.model.snapshot)),
            ...story.model.toasts,
          ].map(({ title }) => title);
        const command = RevokeWebhookCommand.make({
          endpointId: old.id,
          workspaceId: initialWorkspace.id,
        });
        const kept = [{ id: old.id, replaced: true }];
        assert.deepEqual(shown(), ["The old endpoint is still active"]);

        story.send(AppMessage.DeletedWebhook({ webhookId: old.id }));
        assert.deepEqual(listed(), kept);
        assert.isEmpty(shown());
        story.resolve(command, { error: "Network offline", ok: false, status: 0 });
        assert.deepEqual(listed(), kept);
        assert.deepEqual(shown(), ["The old endpoint is still active"]);

        // Someone else deleted it in the meantime.
        story.send(AppMessage.DeletedWebhook({ webhookId: old.id }));
        story.resolve(command, { error: "WebhookNotFound", ok: false, status: 404 });
        assert.isEmpty(listed());
        assert.deepEqual(shown(), ["Old endpoint deleted"]);
        load();
      }, path);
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
                workspaceBillingSettingsView(h, {
                  byoXClientIdDraft: options.clientIdDraft,
                  byoXClientSecretDraft: "",
                  byoXConnectionsOnOtherClient: options.otherClientCount,
                  onChangeByoXClientId: () => ProbeMessage.Noop(),
                  onChangeByoXClientSecret: () => ProbeMessage.Noop(),
                  onChangePlanTier: () => ProbeMessage.Noop(),
                  onChangeXBillingMode: () => ProbeMessage.Noop(),
                  onOpenCancelPlanModal: ProbeMessage.Noop(),
                  onOpenConnectionsSettings: ProbeMessage.OpenConnections(),
                  onRemoveByoXApp: ProbeMessage.Noop(),
                  onRemovePaymentMethod: ProbeMessage.Noop(),
                  onSaveByoXApp: ProbeMessage.Noop(),
                  serverBillingEnabled: true,
                  workspace: options.workspace,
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
        configuredScene
          .expect(Locator.text("Reconnect 1 existing X account", { exact: false }))
          .toBeAbsent();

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

        const story = yield* Story.make(App, {
          route: AppRoute.SettingsBilling({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/settings/billing`)));
        story.loaded("persistedWorkspace", snapshot);

        withMockLiveBrowser(() => {
          story.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: true,
              email: "owner@acme.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Owner",
              oauthProviders: null,
              sessionEpoch: story.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: "usr_owner",
              workspaces: [
                { ...wsA, sampleDataActive: false },
                { ...wsB, byoXAppConfigured: true, sampleDataActive: false },
              ],
            }),
          );

          // Save BYO X app and receive connectionsOnOtherClient: 2 from server.
          story.send(AppMessage.ChangedByoXClientId({ value: "x_client_custom_1" }));
          story.send(AppMessage.ChangedByoXClientSecret({ value: "secret_synthetic_value_1234" }));
          story.send(AppMessage.SavedByoXApp());
          story.resolve(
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

          assert.equal(
            activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient ?? 0,
            2,
          );
          const saveToast = story.model.toasts.at(-1);
          assert.isDefined(saveToast);
          assert.equal(saveToast.tone, "warning");
          assert.include(saveToast.title, "Reconnect your X accounts");
          assert.include(saveToast.description ?? "", "2 X accounts");
          story.resolve(ConfigureXGuardrailCommand, { data: undefined, ok: true });
          story.resolve(HydrateWorkspaceCommand, {
            failedSections: [],
            loadedSections: [],
            workspace: activeWorkspaceOf(story.model.snapshot),
          });

          // Stale BYO response from background workspace B does not overwrite active workspace A banner.
          story.send(
            AppMessage.ByoXAppUpdatedRemote({
              clientId: "x_client_b",
              configured: true,
              connectionsOnOtherClient: 0,
              error: null,
              ok: true,
              workspaceId: wsB.id,
            }),
          );
          assert.equal(
            activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient ?? 0,
            2,
          );

          // Removing BYO X app clears connectionsOnOtherClient and reminds user to reconnect.
          story.send(AppMessage.RemovedByoXApp());
          story.resolve(DeleteByoXAppCommand.make({ workspaceId: wsA.id }), {
            data: { configured: false },
            ok: true,
          });
          assert.equal(
            activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient ?? 0,
            0,
          );
          const removeToast = story.model.toasts.at(-1);
          assert.isDefined(removeToast);
          assert.include(removeToast.description ?? "", "Reconnect");

          // Re-save with connectionsOnOtherClient: 0 -> standard success toast, count stays 0.
          story.send(AppMessage.ChangedByoXClientId({ value: "x_client_custom_2" }));
          story.send(AppMessage.ChangedByoXClientSecret({ value: "secret_synthetic_value_5678" }));
          story.send(AppMessage.SavedByoXApp());
          story.resolve(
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
          assert.equal(
            activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient ?? 0,
            0,
          );
          assert.equal(story.model.toasts.at(-1)?.tone, "success");
          story.resolve(ConfigureXGuardrailCommand, { data: undefined, ok: true });
          story.resolve(HydrateWorkspaceCommand, {
            failedSections: [],
            loadedSections: [],
            workspace: activeWorkspaceOf(story.model.snapshot),
          });

          // Workspace switch shows each workspace's own count and sign-out clears the active snapshot.
          story.send(
            AppMessage.ByoXAppUpdatedRemote({
              clientId: "x_client_custom_2",
              configured: true,
              connectionsOnOtherClient: 3,
              error: null,
              ok: true,
              workspaceId: wsA.id,
            }),
          );
          assert.equal(
            activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient ?? 0,
            3,
          );
          story.send(AppMessage.SelectedWorkspace({ workspaceId: wsB.id }));
          story.loaded("persistedWorkspace", story.model.snapshot);
          story.resolve(
            AppNavigation.WorkspaceIndex.push({
              params: { workspace: wsB.slug },
            }),
            "navigated",
          );
          story.resolve(HydrateWorkspaceCommand, {
            failedSections: [],
            loadedSections: [],
            workspace: wsB,
          });
          assert.equal(
            activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient ?? 0,
            0,
          );

          story.send(
            AppMessage.ByoXAppUpdatedRemote({
              clientId: "x_client_b_2",
              configured: true,
              connectionsOnOtherClient: 1,
              error: null,
              ok: true,
              workspaceId: wsB.id,
            }),
          );
          assert.equal(
            activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient ?? 0,
            1,
          );
          story.send(AppMessage.SignedOut());
          story.resolve(SignOutSessionCommand.make({}), { data: undefined, ok: true });
          story.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
          story.resolve(AppNavigation.Login.replace(), "navigated");
          assert.equal(
            activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient ?? 0,
            0,
          );
        }, `/${wsA.slug}/settings/billing`);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "preserves BYO X reconnect count across route navigation and per-workspace switches",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const wsA = snapshot.workspaces[0];
        const wsB = snapshot.workspaces[1];
        assert.isDefined(wsA);
        assert.isDefined(wsB);

        const story = yield* Story.make(App, {
          route: AppRoute.SettingsBilling({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/settings/billing`)));
        story.loaded("persistedWorkspace", snapshot);

        withMockLiveBrowser(() => {
          story.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: true,
              email: "owner@acme.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Owner",
              oauthProviders: null,
              sessionEpoch: story.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: "usr_owner",
              workspaces: [
                {
                  ...wsA,
                  byoXAppConfigured: true,
                  sampleDataActive: false,
                  summaryOnly: false,
                },
                {
                  ...wsB,
                  byoXAppConfigured: true,
                  sampleDataActive: false,
                  summaryOnly: false,
                },
              ],
            }),
          );

          // Set count 2 on workspace A and count 1 on workspace B.
          story.send(
            AppMessage.ByoXAppUpdatedRemote({
              clientId: "x_client_a",
              configured: true,
              connectionsOnOtherClient: 2,
              error: null,
              ok: true,
              workspaceId: wsA.id,
            }),
          );
          story.send(
            AppMessage.ByoXAppUpdatedRemote({
              clientId: "x_client_b",
              configured: true,
              connectionsOnOtherClient: 1,
              error: null,
              ok: true,
              workspaceId: wsB.id,
            }),
          );
          assert.equal(activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient, 2);

          // Navigate Billing -> Connections -> Publish -> Billing (including ChangedRoute / syncDraftsForWorkspace); count stays 2 throughout.
          const connectionsRoute = AppRoute.SettingsConnections({
            params: { workspace: wsA.slug },
          });
          story.send(AppMessage.NavigatedToSettings({ page: "connections" }));
          story.resolve(
            AppNavigation.SettingsConnections.push({ params: { workspace: wsA.slug } }),
            "navigated",
          );
          story.send(AppMessage.ChangedRoute({ route: connectionsRoute }));
          assert.equal(activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient, 2);

          const publishRoute = AppRoute.Publish({
            params: { workspace: wsA.slug },
            search: {},
          });
          story.send(AppMessage.NavigatedToSection({ section: "publish" }));
          story.resolve(
            AppNavigation.Publish.push({
              params: { workspace: wsA.slug },
              search: {},
            }),
            "navigated",
          );
          story.send(AppMessage.ChangedRoute({ route: publishRoute }));
          assert.equal(activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient, 2);

          const billingRoute = AppRoute.SettingsBilling({ params: { workspace: wsA.slug } });
          story.send(AppMessage.NavigatedToSettings({ page: "billing" }));
          story.resolve(
            AppNavigation.SettingsBilling.push({ params: { workspace: wsA.slug } }),
            "navigated",
          );
          story.send(AppMessage.ChangedRoute({ route: billingRoute }));
          assert.equal(activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient, 2);

          // Switch to workspace B -> shows B's own value (1).
          story.send(AppMessage.SelectedWorkspace({ workspaceId: wsB.id }));
          story.loaded("persistedWorkspace", story.model.snapshot);
          story.resolve(
            AppNavigation.WorkspaceIndex.push({
              params: { workspace: wsB.slug },
            }),
            "navigated",
          );
          story.resolve(HydrateWorkspaceCommand, {
            failedSections: [],
            loadedSections: ["byoXApp"],
            workspace: {
              ...wsB,
              byoXAppClientId: "x_client_b",
              byoXAppConfigured: true,
            },
          });
          assert.equal(activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient, 1);

          // Switch back to workspace A -> restores A's value (2).
          story.send(AppMessage.SelectedWorkspace({ workspaceId: wsA.id }));
          story.loaded("persistedWorkspace", story.model.snapshot);
          story.resolve(
            AppNavigation.WorkspaceIndex.push({
              params: { workspace: wsA.slug },
            }),
            "navigated",
          );
          story.resolve(HydrateWorkspaceCommand, {
            failedSections: [],
            loadedSections: ["byoXApp"],
            workspace: {
              ...wsA,
              byoXAppClientId: "x_client_a",
              byoXAppConfigured: true,
            },
          });
          assert.equal(activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient, 2);
        }, `/${wsA.slug}/settings/billing`);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "replaces BYO X reconnect count when hydration returns one, and preserves it when omitted for the same client",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const wsA = snapshot.workspaces[0];
        assert.isDefined(wsA);

        const story = yield* Story.make(App, {
          route: AppRoute.SettingsBilling({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/settings/billing`)));
        story.loaded("persistedWorkspace", snapshot);

        withMockLiveBrowser(() => {
          story.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: true,
              email: "owner@acme.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Owner",
              oauthProviders: null,
              sessionEpoch: story.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: "usr_owner",
              workspaces: [
                {
                  ...wsA,
                  byoXAppConfigured: true,
                  sampleDataActive: false,
                  summaryOnly: false,
                },
              ],
            }),
          );

          story.send(
            AppMessage.ByoXAppUpdatedRemote({
              clientId: "x_client_same",
              configured: true,
              connectionsOnOtherClient: 2,
              error: null,
              ok: true,
              workspaceId: wsA.id,
            }),
          );
          assert.equal(activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient, 2);

          // Hydration omitting connectionsOnOtherClient for the same client ID keeps 2.
          const seq1 = story.model.workspaceHydrationSeq[wsA.id] ?? 0;
          story.send(
            AppMessage.WorkspaceHydratedRemote({
              error: null,
              failedSections: [],
              hydrationSeq: seq1,
              loadedSections: ["byoXApp"],
              syncDrafts: false,
              workspace: {
                ...wsA,
                byoXAppClientId: "x_client_same",
                byoXAppConfigured: true,
              },
            }),
          );
          assert.equal(activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient, 2);

          // Hydration returning 1 replaces 2.
          story.send(
            AppMessage.WorkspaceHydratedRemote({
              error: null,
              failedSections: [],
              hydrationSeq: seq1,
              loadedSections: ["byoXApp"],
              syncDrafts: false,
              workspace: {
                ...wsA,
                byoXAppClientId: "x_client_same",
                byoXAppConfigured: true,
                byoXConnectionsOnOtherClient: 1,
              },
            }),
          );
          assert.equal(activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient, 1);

          // Hydration with a different client ID and no count clears it to 0.
          story.send(
            AppMessage.WorkspaceHydratedRemote({
              error: null,
              failedSections: [],
              hydrationSeq: seq1,
              loadedSections: ["byoXApp"],
              syncDrafts: false,
              workspace: {
                ...wsA,
                byoXAppClientId: "x_client_different",
                byoXAppConfigured: true,
              },
            }),
          );
          assert.equal(activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient, 0);
        }, `/${wsA.slug}/settings/billing`);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "lets a Free workspace set up its own X app: the mode waits for credentials, saving turns it on, removing turns it off",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const base = snapshot.workspaces[0];
        assert.isDefined(base);
        const free = {
          ...base,
          byoXAppConfigured: false,
          planTier: "free" as const,
          sampleDataActive: false,
          xMonthlyCapCents: 0,
        };

        const story = yield* Story.make(App, {
          route: AppRoute.SettingsBilling({ params: { workspace: free.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${free.slug}/settings/billing`)));
        story.loaded("persistedWorkspace", snapshot);

        withMockLiveBrowser(() => {
          story.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: true,
              email: "owner@acme.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Owner",
              oauthProviders: null,
              sessionEpoch: story.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: "usr_owner",
              workspaces: [free],
            }),
          );
          const mode = () => activeWorkspaceOf(story.model.snapshot).xBillingMode;

          // The server would reject this, so nothing is sent and the mode doesn't move.
          story.send(AppMessage.ChangedXBillingMode({ mode: "byoApp" }));
          assert.equal(mode(), "includedAllowance");
          assert.include(
            story.model.toasts.at(-1)?.title ?? "",
            "Client ID and Client Secret first",
          );

          story.send(AppMessage.ChangedByoXClientId({ value: "x_client_free" }));
          story.send(AppMessage.ChangedByoXClientSecret({ value: "secret_synthetic_value_1234" }));
          story.send(AppMessage.SavedByoXApp());
          story.resolve(SaveByoXAppCommand, {
            data: { clientId: "x_client_free", configured: true, connectionsOnOtherClient: 0 },
            ok: true,
          });
          assert.equal(mode(), "byoApp");
          story.resolve(
            ConfigureXGuardrailCommand.make({
              mode: "byoApp",
              monthlyCapCents: 0,
              workspaceId: free.id,
            }),
            { data: undefined, ok: true },
          );
          story.resolve(HydrateWorkspaceCommand, {
            failedSections: [],
            loadedSections: [],
            workspace: activeWorkspaceOf(story.model.snapshot),
          });

          // Rotating the secret must not send the mode again.
          story.send(AppMessage.ChangedByoXClientSecret({ value: "secret_synthetic_value_5678" }));
          story.send(AppMessage.SavedByoXApp());
          story.resolve(SaveByoXAppCommand, {
            data: { clientId: "x_client_free", configured: true, connectionsOnOtherClient: 0 },
            ok: true,
          });
          assert.equal(mode(), "byoApp");

          story.send(AppMessage.RemovedByoXApp());
          story.resolve(DeleteByoXAppCommand.make({ workspaceId: free.id }), {
            data: { configured: false },
            ok: true,
          });
          assert.equal(mode(), "includedAllowance");
        }, `/${free.slug}/settings/billing`);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "preserves demo BYO X count on same-client secret rotation and updates it on X reconnect or disconnect",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const wsBase = snapshot.workspaces[0];
        assert.isDefined(wsBase);
        const xConn = wsBase.connections.find((connection) => connection.platform === "x");
        assert.isDefined(xConn);
        const singleXWs = {
          ...wsBase,
          connections: [xConn],
        };
        const singleXSnapshot = {
          ...snapshot,
          workspaces: [singleXWs, ...snapshot.workspaces.slice(1)],
        };

        const story = yield* Story.make(App, {
          route: AppRoute.SettingsBilling({ params: { workspace: singleXWs.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${singleXWs.slug}/settings/billing`)));
        story.loaded("persistedWorkspace", singleXSnapshot);

        // Save BYO X with 1 X connection -> count 1.
        story.send(AppMessage.ChangedByoXClientId({ value: "x_demo_client_1" }));
        story.send(AppMessage.ChangedByoXClientSecret({ value: "demo_secret_synthetic_v1" }));
        story.send(AppMessage.SavedByoXApp());
        assert.equal(activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient, 1);

        // Rotate secret with the same client ID -> count stays 1.
        story.send(AppMessage.ChangedByoXClientSecret({ value: "demo_secret_synthetic_v2" }));
        story.send(AppMessage.SavedByoXApp());
        assert.equal(activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient, 1);

        // Reconnect the X account -> count drops to 0.
        story.send(AppMessage.ReconnectedConnection({ connectionId: xConn.id }));
        assert.equal(activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient, 0);

        // Switch to a new client ID -> count becomes 1 again; reconnecting via ConnectedClientPlatform drops to 0.
        story.send(AppMessage.ChangedByoXClientId({ value: "x_demo_client_2" }));
        story.send(AppMessage.ChangedByoXClientSecret({ value: "demo_secret_synthetic_v3" }));
        story.send(AppMessage.SavedByoXApp());
        assert.equal(activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient, 1);
        story.send(AppMessage.ConnectedClientPlatform({ platform: "x" }));
        assert.equal(activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient, 0);

        // Switch to a third client ID -> count becomes 1; disconnecting the X account drops to 0.
        story.send(AppMessage.ChangedByoXClientId({ value: "x_demo_client_3" }));
        story.send(AppMessage.ChangedByoXClientSecret({ value: "demo_secret_synthetic_v4" }));
        story.send(AppMessage.SavedByoXApp());
        assert.equal(activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient, 1);
        story.send(AppMessage.DisconnectedConnection({ connectionId: xConn.id }));
        assert.equal(activeWorkspaceOf(story.model.snapshot).byoXConnectionsOnOtherClient, 0);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "resets Create Webhook URL and events on close, Escape, and sign-out, but keeps them on failed submit",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const workspace = snapshot.workspaces[0];
        assert.isDefined(workspace);

        const story = yield* Story.make(App, {
          route: AppRoute.SettingsWebhooks({ params: { workspace: workspace.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${workspace.slug}/settings/webhooks`)));
        story.loaded("persistedWorkspace", snapshot);

        withMockLiveBrowser(() => {
          story.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: true,
              email: "owner@acme.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Owner",
              oauthProviders: null,
              sessionEpoch: story.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: "usr_owner",
              workspaces: [{ ...workspace, sampleDataActive: false }],
            }),
          );

          const dirtyForm = () => {
            story.send(AppMessage.OpenedModal({ modal: "createWebhook" }));
            story.send(AppMessage.ChangedNewWebhookUrl({ url: "https://hooks.dirty.example/wh" }));
            story.send(AppMessage.ToggledWebhookEvent({ eventName: "post.published" }));
            story.send(AppMessage.ToggledWebhookEvent({ eventName: "analytics.synced" }));
            assert.equal(story.model.newWebhookUrl, "https://hooks.dirty.example/wh");
            assert.include(story.model.newWebhookEvents, "analytics.synced");
            assert.notInclude(story.model.newWebhookEvents, "post.published");
          };

          // 1. Close button resets both fields.
          dirtyForm();
          story.send(AppMessage.ClosedModal());
          assert.equal(story.model.activeModal, "none");
          assert.equal(story.model.newWebhookUrl, "");
          assert.deepStrictEqual(story.model.newWebhookEvents, [...defaultWebhookEvents]);

          // 2. Escape key resets both fields.
          dirtyForm();
          story.send(AppMessage.PressedEscape());
          assert.equal(story.model.activeModal, "none");
          assert.equal(story.model.newWebhookUrl, "");
          assert.deepStrictEqual(story.model.newWebhookEvents, [...defaultWebhookEvents]);

          // 3. Failed submit keeps the modal open and preserves both fields.
          dirtyForm();
          story.send(AppMessage.CreatedWebhookEndpoint());
          story.resolve(
            RegisterWebhookCommand.make({
              events: ["post.failed", "social_account.reconnect_required", "analytics.synced"],
              url: "https://hooks.dirty.example/wh",
              workspaceId: workspace.id,
            }),
            {
              error: "Webhook endpoint unreachable",
              ok: false,
              status: 422,
            },
          );
          assert.equal(story.model.activeModal, "createWebhook");
          assert.equal(story.model.newWebhookUrl, "https://hooks.dirty.example/wh");
          assert.deepStrictEqual(story.model.newWebhookEvents, [
            "post.failed",
            "social_account.reconnect_required",
            "analytics.synced",
          ]);

          // 4. Sign-out resets both fields.
          story.send(AppMessage.SignedOut());
          story.resolve(SignOutSessionCommand.make({}), { data: undefined, ok: true });
          story.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
          story.resolve(AppNavigation.Login.replace(), "navigated");
          assert.equal(story.model.activeModal, "none");
          assert.equal(story.model.newWebhookUrl, "");
          assert.deepStrictEqual(story.model.newWebhookEvents, [...defaultWebhookEvents]);
        }, `/${workspace.slug}/settings/webhooks`);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "deduplicates RemoteWebhookCreated by endpoint ID while preserving lastDeliveryStatus and showing the secret",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const workspace = snapshot.workspaces[0];
        assert.isDefined(workspace);

        const story = yield* Story.make(App, {
          route: AppRoute.SettingsWebhooks({ params: { workspace: workspace.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${workspace.slug}/settings/webhooks`)));
        story.loaded("persistedWorkspace", snapshot);

        withMockLiveBrowser(() => {
          story.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: true,
              email: "owner@acme.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Owner",
              oauthProviders: null,
              sessionEpoch: story.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: "usr_owner",
              workspaces: [{ ...workspace, sampleDataActive: false, summaryOnly: false }],
            }),
          );

          // 1. Receiving RemoteWebhookCreated twice with the same ID produces one row with the latest secret.
          story.send(
            AppMessage.RemoteWebhookCreated({
              endpointId: "wh_dup_1",
              error: null,
              events: ["post.published"],
              ok: true,
              secret: "whsec_first_synthetic_1111",
              url: "https://hooks.acme.example/dup",
              workspaceId: workspace.id,
            }),
          );
          story.resolve(HydrateWorkspaceCommand, {
            failedSections: [],
            loadedSections: [],
            workspace: activeWorkspaceOf(story.model.snapshot),
          });
          story.send(
            AppMessage.RemoteWebhookCreated({
              endpointId: "wh_dup_1",
              error: null,
              events: ["post.published", "analytics.synced"],
              ok: true,
              secret: "whsec_second_synthetic_2222",
              url: "https://hooks.acme.example/dup",
              workspaceId: workspace.id,
            }),
          );
          story.resolve(HydrateWorkspaceCommand, {
            failedSections: [],
            loadedSections: [],
            workspace: activeWorkspaceOf(story.model.snapshot),
          });

          const dupMatches = activeWorkspaceOf(story.model.snapshot).webhooks.filter(
            (hook) => hook.id === "wh_dup_1",
          );
          assert.equal(dupMatches.length, 1);
          assert.equal(dupMatches[0]?.signingSecret, "whsec_second_synthetic_2222");
          assert.equal(story.model.activeModal, "tokenReveal");
          assert.equal(story.model.revealTokenValue, "whsec_second_synthetic_2222");

          // 2. When hydration already added the row without a secret, RemoteWebhookCreated keeps one row,
          // preserves its lastDeliveryStatus, and still reveals the signing secret.
          const currentWs = activeWorkspaceOf(story.model.snapshot);
          const hydrationSeq = story.model.workspaceHydrationSeq[workspace.id] ?? 0;
          story.send(
            AppMessage.WorkspaceHydratedRemote({
              error: null,
              failedSections: [],
              hydrationSeq,
              loadedSections: ["webhooks"],
              syncDrafts: false,
              workspace: {
                ...currentWs,
                webhooks: [
                  {
                    active: true,
                    events: ["post.published"],
                    id: "wh_hydr_1",
                    lastDeliveryStatus: "200 OK · 1m ago",
                    signingSecret: "",
                    url: "https://hooks.acme.example/hydrated",
                  },
                  ...currentWs.webhooks,
                ],
                webhooksSynced: true,
              },
            }),
          );

          story.send(
            AppMessage.RemoteWebhookCreated({
              endpointId: "wh_hydr_1",
              error: null,
              events: ["post.published"],
              ok: true,
              secret: "whsec_revealed_synthetic_9999",
              url: "https://hooks.acme.example/hydrated",
              workspaceId: workspace.id,
            }),
          );
          story.resolve(HydrateWorkspaceCommand, {
            failedSections: [],
            loadedSections: [],
            workspace: activeWorkspaceOf(story.model.snapshot),
          });

          const hydrMatches = activeWorkspaceOf(story.model.snapshot).webhooks.filter(
            (hook) => hook.id === "wh_hydr_1",
          );
          assert.equal(hydrMatches.length, 1);
          assert.equal(hydrMatches[0]?.lastDeliveryStatus, "200 OK · 1m ago");
          assert.equal(hydrMatches[0]?.signingSecret, "whsec_revealed_synthetic_9999");
          assert.equal(story.model.activeModal, "tokenReveal");
          assert.equal(story.model.revealTokenValue, "whsec_revealed_synthetic_9999");
        }, `/${workspace.slug}/settings/webhooks`);
      }).pipe(Effect.scoped),
  );
});
