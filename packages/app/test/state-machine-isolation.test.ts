import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Router } from "effect/ui";
import { Story } from "effect/ui/testing";
import { isApiOriginUrl } from "../src/api/PealBackendClient.ts";
import { App, AppMessage } from "../src/App.ts";
import {
  CreateApiKeyCommand,
  HydrateWorkspaceCommand,
  LoadBrowserSessionCommand,
  LoadPublicConnectCommand,
  StartPublicConnectSocialCommand,
  StartSocialOAuthCommand,
  VerifySamlDomainCommand,
} from "../src/app/AppCommands.ts";
import {
  allApiKeyScopes,
  AppNavigation,
  isSafeBrowserRedirect,
  isSafeRelativeRedirect,
} from "../src/app/AppHelpers.ts";
import {
  makeAppPersistenceLayer,
  readPersistedSessionScope,
  readWorkspaceLocalMeta,
  savePersistedSessionScope,
  saveWorkspaceLocalMeta,
} from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeEmptyWorkspaceRecord,
  makeEmptyWorkspaceSnapshot,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";
import type { PostHogSdk } from "../src/telemetry/PostHogClient.ts";
import {
  configurePostHog,
  resetPostHogOnSignOut,
  startPostHog,
} from "../src/telemetry/PostHogClient.ts";

const makeTestAppLayer = (initialPath: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: initialPath }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer({ userId: "user_test", workspaceId: "ws_northstar" }),
  );

const withMockBrowserWindow = <A>(
  location: {
    readonly origin: string;
    readonly pathname?: string;
    readonly protocol: string;
    readonly search?: string;
  },
  run: () => A,
): A => {
  const previousWindow = globalThis.window;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      location: {
        assign: () => undefined,
        origin: location.origin,
        pathname: location.pathname ?? "/",
        protocol: location.protocol,
        search: location.search ?? "",
      },
    },
  });

  try {
    return run();
  } finally {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: previousWindow,
    });
  }
};

describe("App state-machine isolation, epoch, token, and origin guards", () => {
  it.effect(
    "isolates ApiKeyCreatedRemote, PostSavedRemote, and MediaFileUploaded to the initiating workspace",
    () =>
      Effect.gen(function* () {
        const wsA = makeInitialWorkspaceSnapshot().workspaces[0];
        assert.isDefined(wsA);
        const wsB = makeEmptyWorkspaceRecord({
          id: "ws_beta",
          name: "Beta Studio",
          slug: "beta",
        });

        const story = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
        story.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        // Inject a second workspace so we can switch A -> B cleanly.
        story.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: true,
            email: "maya@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Maya Chen",
            oauthProviders: null,
            sessionEpoch: story.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "user_maya",
            workspaces: [wsA, wsB],
          }),
        );

        // User switches to B, then starts typing a new API key + upload alt text in B.
        story.send(AppMessage.SelectedWorkspace({ workspaceId: wsB.id }));
        story.loaded("persistedWorkspace", story.model.snapshot);
        story.resolve(
          AppNavigation.WorkspaceIndex.push({
            params: { workspace: wsB.slug },
          }),
          "navigated",
        );
        story.send(AppMessage.ChangedNewApiKeyName({ name: "Key for B" }));
        story.send(AppMessage.ChangedUploadAltText({ value: "Live B alt text" }));

        const modalBefore = story.model.activeModal;
        const secretBefore = story.model.revealTokenValue;
        const toastsBefore = story.model.toasts.length;
        const composerTitleBefore = story.model.composerDraft.title;

        // 1. Late ApiKeyCreatedRemote for A lands ONLY in A; B's UI/modal/secret/toasts stay untouched.
        story.send(
          AppMessage.ApiKeyCreatedRemote({
            createdAt: "2026-12-19T08:00:00Z",
            error: null,
            id: "key_late_a",
            name: "Late CI Key",
            ok: true,
            prefix: "peal_live_a",
            scopes: ["workspace:read"],
            secret: "peal_live_a_secret_value",
            workspaceId: wsA.id,
          }),
        );

        const afterKeyA = story.model.snapshot.workspaces.find(
          (workspace) => workspace.id === wsA.id,
        );
        const afterKeyB = story.model.snapshot.workspaces.find(
          (workspace) => workspace.id === wsB.id,
        );
        assert.isTrue(afterKeyA?.apiKeys.some((key) => key.id === "key_late_a") === true);
        assert.isFalse(afterKeyB?.apiKeys.some((key) => key.id === "key_late_a") === true);
        assert.equal(story.model.activeModal, modalBefore);
        assert.equal(story.model.revealTokenValue, secretBefore);
        assert.equal(story.model.newApiKeyName, "Key for B");
        assert.equal(story.model.toasts.length, toastsBefore);

        // The other replies that carry a secret of A must not show it in B either.
        for (const late of [
          AppMessage.ScimTokenRotatedRemote({
            error: null,
            ok: true,
            token: "peal_scim_a_secret_value",
            tokenPrefix: "peal_scim_a",
            workspaceId: wsA.id,
          }),
          AppMessage.OAuthAppRegisteredRemote({
            clientId: "client_late_a",
            clientSecret: "oauth_a_secret_value",
            error: null,
            id: "app_late_a",
            name: "Late app",
            ok: true,
            redirectUri: "https://a.example/callback",
            scopes: ["workspace:read"],
            workspaceId: wsA.id,
          }),
        ]) {
          story.send(late);
          assert.equal(story.model.activeModal, modalBefore);
          assert.equal(story.model.revealTokenValue, secretBefore);
          assert.equal(story.model.toasts.length, toastsBefore);
        }

        // A new webhook secret also reloads A, so that reply is settled before the check.
        story.send(
          AppMessage.WebhookRotatedRemote({
            error: null,
            newEndpointId: "wh_late_a",
            ok: true,
            oldEndpointId: wsA.webhooks[0]?.id ?? "",
            oldEndpointRevoked: true,
            secret: "whsec_a_secret_value",
            workspaceId: wsA.id,
          }),
        );
        story.resolve(
          HydrateWorkspaceCommand.make({
            billingEnabled: true,
            userEmail: "maya@northstar.example",
            userId: "user_maya",
            userName: "Maya Chen",
            userTwoFactorEnabled: false,
            workspaceId: wsA.id,
            workspaceName: wsA.name,
            workspaceSlug: wsA.slug,
          }),
          { error: null, failedSections: [], loadedSections: [], workspace: wsA },
        );
        assert.equal(story.model.activeModal, modalBefore);
        assert.equal(story.model.revealTokenValue, secretBefore);
        assert.equal(story.model.toasts.length, toastsBefore);

        // 2. Late PostSavedRemote for A lands ONLY in A; B's composerDraft and toasts stay untouched.
        story.send(
          AppMessage.PostSavedRemote({
            draft: {
              ...story.model.composerDraft,
              editingPostId: null,
              text: "Workspace A launch note",
              title: "WS A Launch",
            },
            error: null,
            ok: true,
            postId: "post_late_a",
            status: "draft",
            workspaceId: wsA.id,
          }),
        );

        const afterPostA = story.model.snapshot.workspaces.find(
          (workspace) => workspace.id === wsA.id,
        );
        const afterPostB = story.model.snapshot.workspaces.find(
          (workspace) => workspace.id === wsB.id,
        );
        assert.isTrue(afterPostA?.posts.some((post) => post.id === "post_late_a") === true);
        assert.isFalse(afterPostB?.posts.some((post) => post.id === "post_late_a") === true);
        assert.equal(story.model.composerDraft.title, composerTitleBefore);
        assert.equal(story.model.toasts.length, toastsBefore);

        // 3. Late MediaFileUploaded for A uses dispatched altText, NOT live B uploadAltText.
        story.send(
          AppMessage.MediaFileUploaded({
            altText: "Captured A alt text",
            byteSize: 2048,
            filename: "a-banner.png",
            mediaAssetId: "med_late_a",
            mimeType: "image/png",
            publicUrl: "",
            workspaceId: wsA.id,
          }),
        );

        const afterMediaA = story.model.snapshot.workspaces
          .find((workspace) => workspace.id === wsA.id)
          ?.mediaAssets.find((asset) => asset.id === "med_late_a");
        const afterMediaB = story.model.snapshot.workspaces
          .find((workspace) => workspace.id === wsB.id)
          ?.mediaAssets.find((asset) => asset.id === "med_late_a");
        assert.equal(afterMediaA?.altText, "Captured A alt text");
        assert.isUndefined(afterMediaB);
        assert.equal(story.model.uploadAltText, "Live B alt text");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "increments sessionEpoch on sign-out and rejects stale BrowserSessionHydrated payloads",
    () =>
      Effect.gen(function* () {
        const wsA = makeInitialWorkspaceSnapshot().workspaces[0];
        assert.isDefined(wsA);

        const story = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
        story.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        const initialEpoch = story.model.sessionEpoch;
        story.send(AppMessage.ToggledAccountNotification({ enabled: true, key: "weeklyDigest" }));
        assert.isTrue(story.model.snapshot.account.notifications.weeklyDigest);

        story.send(AppMessage.SignedOut());
        story.resolve(AppNavigation.OnboardingWelcome.push(), "navigated");
        assert.equal(story.model.authStatus, "unauthenticated");
        assert.isAbove(story.model.sessionEpoch, initialEpoch);

        // Stale hydration from the pre-signout epoch must be dropped completely.
        story.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: true,
            email: "stale@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Stale User",
            oauthProviders: null,
            sessionEpoch: initialEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "user_stale",
            workspaces: [wsA],
          }),
        );

        assert.equal(story.model.authStatus, "unauthenticated");
        assert.notEqual(story.model.snapshot.account.email, "stale@northstar.example");

        // Current epoch hydration succeeds and resets notifications to defaults (weeklyDigest: false).
        story.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: true,
            email: "fresh@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Fresh User",
            oauthProviders: null,
            sessionEpoch: story.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "user_fresh",
            workspaces: [wsA],
          }),
        );

        assert.equal(story.model.authStatus, "authenticated");
        assert.equal(story.model.snapshot.account.email, "fresh@northstar.example");
        assert.isFalse(story.model.snapshot.account.notifications.weeklyDigest);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "drops PublicReviewLoaded and PublicConnectLoaded responses when the route token mismatches",
    () =>
      Effect.gen(function* () {
        const reviewStory = yield* Story.make(App, {
          route: AppRoute.Review({ params: { token: "tok_expected" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/review/tok_expected")));
        reviewStory.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        reviewStory.send(
          AppMessage.PublicReviewLoaded({
            error: null,
            ok: true,
            posts: [
              {
                id: "post_wrong",
                platforms: ["x"],
                scheduledAtLabel: "Mon · 10:00",
                text: "Wrong review batch",
                title: "Wrong",
              },
            ],
            reviewBatchId: "rb_wrong",
            title: "Wrong Batch",
            token: "tok_other",
          }),
        );
        const readReview = () => reviewStory.model.publicReview;
        assert.isNull(readReview());

        reviewStory.send(
          AppMessage.PublicReviewLoaded({
            error: null,
            ok: true,
            posts: [
              {
                id: "post_ok",
                platforms: ["x"],
                scheduledAtLabel: "Tue · 10:00",
                text: "Expected review batch",
                title: "Expected",
              },
            ],
            reviewBatchId: "rb_ok",
            title: "Expected Batch",
            token: "tok_expected",
          }),
        );
        assert.equal(readReview()?.reviewBatchId, "rb_ok");

        const connectStory = yield* Story.make(App, {
          route: AppRoute.Connect({ params: { token: "conn_expected" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/connect/conn_expected")));
        connectStory.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        connectStory.send(
          AppMessage.PublicConnectLoaded({
            allowedAdNetworks: ["meta"],
            allowedPlatforms: ["x"],
            error: null,
            label: "Wrong Client",
            ok: true,
            token: "conn_other",
          }),
        );
        const readConnect = () => connectStory.model.publicConnect;
        assert.isNull(readConnect());

        connectStory.send(
          AppMessage.PublicConnectLoaded({
            allowedAdNetworks: ["meta"],
            allowedPlatforms: ["x"],
            error: null,
            label: "Expected Client",
            ok: true,
            token: "conn_expected",
          }),
        );
        assert.equal(readConnect()?.label, "Expected Client");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "clears all secrets, drafts, flags, public payloads, and toasts on SignedOut and AccountDeletedRemote",
    () =>
      Effect.gen(function* () {
        const wsA = makeInitialWorkspaceSnapshot().workspaces[0];
        assert.isDefined(wsA);

        const story = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
        story.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        story.send(AppMessage.ChangedAuthPassword({ value: "super-secret-password" }));
        story.send(AppMessage.ChangedAccountNameDraft({ name: "Sensitive Name" }));
        story.send(AppMessage.ChangedWorkspaceNameDraft({ name: "Sensitive WS" }));
        story.send(AppMessage.ChangedSamlCertificateDraft({ value: "-----BEGIN CERT-----" }));
        story.send(AppMessage.ChangedByoXClientId({ value: "x-client-id" }));
        story.send(AppMessage.ChangedByoXClientSecret({ value: "x-client-secret" }));
        story.send(AppMessage.ChangedAdAccountDailyCap({ accountId: "ad_1", dollars: "500" }));
        story.send(
          AppMessage.ChangedAdAccountMonthlyCeiling({ accountId: "ad_1", dollars: "5000" }),
        );
        story.send(AppMessage.ChangedComposerTitle({ value: "Secret draft post" }));
        story.send(AppMessage.RegeneratedRecoveryCodes());
        assert.isAbove(story.model.recoveryCodes.length, 0);
        assert.isAbove(story.model.toasts.length, 0);

        story.send(AppMessage.SignedOut());
        story.resolve(AppNavigation.OnboardingWelcome.push(), "navigated");

        assert.equal(story.model.authPassword, "");
        assert.equal(story.model.acctNameDraft, "");
        assert.equal(story.model.wsNameDraft, "");
        assert.equal(story.model.samlCertificateDraft, "");
        assert.equal(story.model.byoXClientIdDraft, "");
        assert.equal(story.model.byoXClientSecretDraft, "");
        assert.deepStrictEqual(story.model.adDailyCapDrafts, {});
        assert.deepStrictEqual(story.model.adMonthlyCeilingDrafts, {});
        assert.equal(story.model.composerDraft.title, "");
        assert.deepStrictEqual(story.model.recoveryCodes, []);
        assert.deepStrictEqual(story.model.pendingMfaBackupCodes, []);
        assert.equal(story.model.pendingMfaTotpUri, "");
        assert.equal(story.model.revealTokenValue, "");
        assert.equal(story.model.pendingOAuthQuery, "");
        assert.isNull(story.model.publicConnect);
        assert.isNull(story.model.publicReview);
        assert.isFalse(story.model.authSubmitting);
        assert.isFalse(story.model.modalSubmitting);
        assert.isFalse(story.model.samlVerifyingDomain);
        assert.isFalse(story.model.accountDeleted);
        assert.isFalse(story.model.erasureCompleted);
        assert.deepStrictEqual(story.model.toasts, []);

        // AccountDeletedRemote clears secrets/drafts too and emits only the fresh deletion warning toast.
        story.send(AppMessage.ChangedAuthPassword({ value: "delete-pass" }));
        story.send(AppMessage.ChangedByoXClientSecret({ value: "delete-secret" }));
        story.send(AppMessage.AccountDeletedRemote({ error: null, ok: true }));
        story.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
        story.resolve(AppNavigation.Login.replace(), "navigated");
        assert.equal(story.model.authPassword, "");
        assert.equal(story.model.byoXClientSecretDraft, "");
        assert.isTrue(story.model.accountDeleted);
        assert.equal(story.model.toasts.length, 1);
        assert.equal(story.model.toasts[0]?.title, "Account deleted");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "clears persisted user localStorage metadata, session scope, and in-memory secrets on SwitchedWelcomeAccount",
    () =>
      Effect.gen(function* () {
        const localMap = new Map<string, string>();
        const sessionMap = new Map<string, string>();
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

        const memoryLocal = makeMemoryStorage(localMap);
        const memorySession = makeMemoryStorage(sessionMap);
        const origLocalStorage = globalThis.localStorage;
        const origSessionStorage = globalThis.sessionStorage;

        Object.defineProperty(globalThis, "localStorage", {
          configurable: true,
          value: memoryLocal,
          writable: true,
        });
        Object.defineProperty(globalThis, "sessionStorage", {
          configurable: true,
          value: memorySession,
          writable: true,
        });

        try {
          const snapshot = makeInitialWorkspaceSnapshot();
          const wsA = snapshot.workspaces[0];
          assert.isDefined(wsA);
          const userId = snapshot.account.id ?? "usr_welcome_switch";

          savePersistedSessionScope(userId, wsA.id);
          saveWorkspaceLocalMeta(
            { userId, workspaceId: wsA.id },
            {
              logoColor: "#415eee",
            },
          );
          assert.isNotNull(readWorkspaceLocalMeta({ userId, workspaceId: wsA.id }));

          const story = yield* Story.make(App, {
            route: AppRoute.OnboardingWelcome({ search: {} }),
          }).pipe(Effect.provide(makeTestAppLayer("/onboarding/welcome")));
          story.loaded("persistedWorkspace", snapshot);

          story.send(AppMessage.ChangedAuthPassword({ value: "switch-account-secret-pass" }));
          story.send(AppMessage.ChangedByoXClientSecret({ value: "switch-x-secret" }));
          story.send(AppMessage.ChangedSamlCertificateDraft({ value: "-----BEGIN CERT-----" }));
          story.send(AppMessage.RegeneratedRecoveryCodes());
          assert.isAbove(story.model.recoveryCodes.length, 0);

          story.send(AppMessage.SwitchedWelcomeAccount());

          assert.isTrue(story.model.welcomeSwitchNotice);
          assert.equal(story.model.authPassword, "");
          assert.equal(story.model.byoXClientSecretDraft, "");
          assert.equal(story.model.samlCertificateDraft, "");
          assert.equal(story.model.revealTokenValue, "");
          assert.deepStrictEqual(story.model.recoveryCodes, []);
          assert.deepStrictEqual(story.model.toasts, []);
          assert.isNull(readWorkspaceLocalMeta({ userId, workspaceId: wsA.id }));
          assert.deepStrictEqual(readPersistedSessionScope(), {
            userId: "anonymous",
            workspaceId: "pending",
          });
        } finally {
          Object.defineProperty(globalThis, "localStorage", {
            configurable: true,
            value: origLocalStorage,
            writable: true,
          });
          Object.defineProperty(globalThis, "sessionStorage", {
            configurable: true,
            value: origSessionStorage,
            writable: true,
          });
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ignores stale WorkspaceHydratedRemote sequences and preserves unsaved drafts when syncDrafts is false",
    () =>
      Effect.gen(function* () {
        const wsA = makeInitialWorkspaceSnapshot().workspaces[0];
        assert.isDefined(wsA);

        const story = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
        story.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        story.send(AppMessage.ChangedWorkspaceNameDraft({ name: "Unsaved Edit" }));

        // Stale hydrationSeq (99 != 0) is dropped completely.
        story.send(
          AppMessage.WorkspaceHydratedRemote({
            hydrationSeq: 99,
            syncDrafts: true,
            workspace: { ...wsA, name: "Stale Remote Name" },
          }),
        );
        assert.equal(story.model.wsNameDraft, "Unsaved Edit");
        assert.equal(story.model.snapshot.workspaces[0]?.name, wsA.name);

        // Current hydrationSeq (0) with syncDrafts: false updates workspace data without clobbering drafts.
        story.send(
          AppMessage.WorkspaceHydratedRemote({
            hydrationSeq: 0,
            syncDrafts: false,
            workspace: { ...wsA, name: "Refreshed Remote Name" },
          }),
        );
        assert.equal(story.model.snapshot.workspaces[0]?.name, "Refreshed Remote Name");
        assert.equal(story.model.wsNameDraft, "Unsaved Edit");
      }).pipe(Effect.scoped),
  );

  it("validates API origin URLs and relative redirects strictly, rejecting backslashes and lookalikes", () => {
    withMockBrowserWindow(
      {
        origin: "https://api.peal.social",
        protocol: "https:",
      },
      () => {
        assert.isTrue(isApiOriginUrl("/api/media/upload"));
        assert.isTrue(isApiOriginUrl("https://api.peal.social/api/media/upload"));
        assert.isFalse(isApiOriginUrl("//evil.com/upload"));
        assert.isFalse(isApiOriginUrl("/\\evil.com/upload"));
        assert.isFalse(isApiOriginUrl("/\t/evil.com/upload"));
        assert.isFalse(isApiOriginUrl("https://api.peal.social.evil.com/upload"));
        assert.isFalse(isApiOriginUrl("https://api.peal.social:8443/upload"));
        assert.isFalse(isApiOriginUrl("https://evil.com/upload"));
        assert.isFalse(isApiOriginUrl("not a url"));

        assert.isTrue(isSafeRelativeRedirect("/northstar/publish?view=calendar"));
        assert.isFalse(isSafeRelativeRedirect("//evil.com"));
        assert.isFalse(isSafeRelativeRedirect("/\\evil.com"));
        assert.isFalse(isSafeRelativeRedirect("/\t/evil.com"));
        assert.isFalse(isSafeRelativeRedirect("https://evil.com"));
        assert.isFalse(isSafeRelativeRedirect(""));

        assert.isTrue(isSafeBrowserRedirect("/northstar/publish"));
        assert.isTrue(isSafeBrowserRedirect("https://app.peal.social/oauth"));
        assert.isFalse(isSafeBrowserRedirect("/\\evil.com"));
        assert.isFalse(isSafeBrowserRedirect("//evil.com"));
        assert.isFalse(isSafeBrowserRedirect("javascript:alert(1)"));
      },
    );
  });

  it.effect(
    "prevents modalSubmitting and samlVerifyingDomain from trapping UI across workspace switch, route change, unauth hydration, and late remote responses",
    () =>
      Effect.gen(function* () {
        const wsA = makeInitialWorkspaceSnapshot().workspaces[0];
        assert.isDefined(wsA);
        const wsB = makeEmptyWorkspaceRecord({
          id: "ws_beta",
          name: "Beta Studio",
          slug: "beta",
        });

        const story = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
        story.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        story.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: true,
            email: "maya@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Maya Chen",
            oauthProviders: null,
            sessionEpoch: story.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "user_maya",
            workspaces: [wsA, wsB],
          }),
        );

        // Start in-flight API key creation and SAML DNS check in WS A under live mode.
        withMockBrowserWindow({ origin: "https://app.peal.social", protocol: "https:" }, () => {
          const apiKeyCmdA = CreateApiKeyCommand.make({
            name: "WS A key",
            scopes: [...allApiKeyScopes],
            workspaceId: wsA.id,
          });
          const verifySamlCmdA = VerifySamlDomainCommand.make({ workspaceId: wsA.id });
          const hydrateCmdB = HydrateWorkspaceCommand.make({
            billingEnabled: true,
            userEmail: "maya@northstar.example",
            userId: "user_maya",
            userName: "Maya Chen",
            userTwoFactorEnabled: false,
            workspaceId: wsB.id,
            workspaceName: wsB.name,
            workspaceSlug: wsB.slug,
          });
          const apiKeyCmdB = CreateApiKeyCommand.make({
            name: "WS B key",
            scopes: [...allApiKeyScopes],
            workspaceId: wsB.id,
          });
          const verifySamlCmdB = VerifySamlDomainCommand.make({ workspaceId: wsB.id });
          const routeKeyCmd = CreateApiKeyCommand.make({
            name: "Route key",
            scopes: [...allApiKeyScopes],
            workspaceId: wsB.id,
          });
          const expiredKeyCmd = CreateApiKeyCommand.make({
            name: "Expired key",
            scopes: [...allApiKeyScopes],
            workspaceId: wsB.id,
          });

          story.send(AppMessage.OpenedModal({ modal: "createApiKey" }));
          story.send(AppMessage.ChangedNewApiKeyName({ name: "WS A key" }));
          story.send(AppMessage.CreatedApiKey());
          story.keepPending(apiKeyCmdA);
          assert.isTrue(story.model.modalSubmitting);
          assert.equal(story.model.submittingModalWorkspaceId, wsA.id);

          story.send(AppMessage.VerifiedSamlDomain());
          story.keepPending(verifySamlCmdA);
          assert.isTrue(story.model.samlVerifyingDomain);
          assert.equal(story.model.samlVerifyingDomainWorkspaceId, wsA.id);

          // Switching workspace resets modal, modalSubmitting, and samlVerifyingDomain immediately.
          story.send(AppMessage.SelectedWorkspace({ workspaceId: wsB.id }));
          story.loaded("persistedWorkspace", story.model.snapshot);
          story.resolve(
            AppNavigation.WorkspaceIndex.push({
              params: { workspace: wsB.slug },
            }),
            "navigated",
          );
          story.resolve(hydrateCmdB, { workspace: wsB });
          assert.equal(story.model.activeModal, "none");
          assert.isFalse(story.model.modalSubmitting);
          assert.isNull(story.model.submittingModalWorkspaceId);
          assert.isFalse(story.model.samlVerifyingDomain);
          assert.isNull(story.model.samlVerifyingDomainWorkspaceId);

          // Start a fresh submission & SAML check in WS B; late WS A completions must NOT clear WS B's active flags.
          story.send(AppMessage.OpenedModal({ modal: "createApiKey" }));
          story.send(AppMessage.ChangedNewApiKeyName({ name: "WS B key" }));
          story.send(AppMessage.CreatedApiKey());
          story.keepPending(apiKeyCmdB);
          story.send(AppMessage.VerifiedSamlDomain());
          story.keepPending(verifySamlCmdB);
          assert.isTrue(story.model.modalSubmitting);
          assert.equal(story.model.submittingModalWorkspaceId, wsB.id);
          assert.isTrue(story.model.samlVerifyingDomain);
          assert.equal(story.model.samlVerifyingDomainWorkspaceId, wsB.id);

          story.resolve(apiKeyCmdA, {
            apiKey: null,
            error: "timeout",
            ok: false,
            secret: "",
          });
          story.resolve(verifySamlCmdA, {
            error: "timeout",
            ok: false,
            reason: "timeout",
            state: null,
            txtHost: null,
            verificationToken: null,
            verified: false,
          });
          assert.isTrue(story.model.modalSubmitting);
          assert.equal(story.model.submittingModalWorkspaceId, wsB.id);
          assert.isTrue(story.model.samlVerifyingDomain);
          assert.equal(story.model.samlVerifyingDomainWorkspaceId, wsB.id);

          // Matching WS B completions clear WS B's flags cleanly.
          story.resolve(apiKeyCmdB, {
            apiKey: null,
            error: "failed",
            ok: false,
            secret: "",
          });
          story.resolve(verifySamlCmdB, {
            error: "not found",
            ok: false,
            reason: "not found",
            state: null,
            txtHost: null,
            verificationToken: null,
            verified: false,
          });
          assert.isFalse(story.model.modalSubmitting);
          assert.isNull(story.model.submittingModalWorkspaceId);
          assert.isFalse(story.model.samlVerifyingDomain);
          assert.isNull(story.model.samlVerifyingDomainWorkspaceId);

          // Route change resets modalSubmitting and samlVerifyingDomain so modals are never trapped.
          story.send(AppMessage.OpenedModal({ modal: "createApiKey" }));
          story.send(AppMessage.ChangedNewApiKeyName({ name: "Route key" }));
          story.send(AppMessage.CreatedApiKey());
          story.keepPending(routeKeyCmd);
          story.send(AppMessage.VerifiedSamlDomain());
          story.keepPending(verifySamlCmdB);
          assert.isTrue(story.model.modalSubmitting);
          assert.isTrue(story.model.samlVerifyingDomain);

          story.send(
            AppMessage.ChangedRoute({
              route: AppRoute.SettingsGeneral({ params: { workspace: wsB.slug } }),
            }),
          );
          assert.equal(story.model.activeModal, "none");
          assert.isFalse(story.model.modalSubmitting);
          assert.isNull(story.model.submittingModalWorkspaceId);
          assert.isFalse(story.model.samlVerifyingDomain);
          assert.isNull(story.model.samlVerifyingDomainWorkspaceId);
          story.resolve(routeKeyCmd, {
            apiKey: null,
            error: "cancelled",
            ok: false,
            secret: "",
          });
          story.resolve(verifySamlCmdB, {
            error: "cancelled",
            ok: false,
            reason: "cancelled",
            state: null,
            txtHost: null,
            verificationToken: null,
            verified: false,
          });

          // Unauthenticated hydration also clears both flags and redirects to Login cleanly.
          story.send(AppMessage.OpenedModal({ modal: "createApiKey" }));
          story.send(AppMessage.ChangedNewApiKeyName({ name: "Expired key" }));
          story.send(AppMessage.CreatedApiKey());
          story.keepPending(expiredKeyCmd);
          story.send(AppMessage.VerifiedSamlDomain());
          story.keepPending(verifySamlCmdB);
          story.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: false,
              billingEnabled: true,
              email: null,
              githubEnabled: false,
              googleEnabled: false,
              name: null,
              oauthProviders: null,
              sessionEpoch: story.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: null,
              workspaces: [],
            }),
          );
          story.loaded("persistedWorkspace", story.model.snapshot);
          story.resolve(AppNavigation.Login.replace({}), "navigated");
          assert.equal(story.model.activeModal, "none");
          assert.isFalse(story.model.modalSubmitting);
          assert.isNull(story.model.submittingModalWorkspaceId);
          assert.isFalse(story.model.samlVerifyingDomain);
          assert.isNull(story.model.samlVerifyingDomainWorkspaceId);
          story.resolve(expiredKeyCmd, {
            apiKey: null,
            error: "unauth",
            ok: false,
            secret: "",
          });
          story.resolve(verifySamlCmdB, {
            error: "unauth",
            ok: false,
            reason: "unauth",
            state: null,
            txtHost: null,
            verificationToken: null,
            verified: false,
          });
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "isolates non-active WorkspaceErasedRemote and syncs drafts when erasing the active workspace",
    () =>
      Effect.gen(function* () {
        const wsA = makeInitialWorkspaceSnapshot().workspaces[0];
        assert.isDefined(wsA);
        const wsB = {
          ...makeEmptyWorkspaceRecord({
            id: "ws_beta",
            name: "Beta Studio",
            slug: "beta",
          }),
          samlSso: {
            ...makeEmptyWorkspaceRecord({ id: "ws_beta", name: "Beta Studio", slug: "beta" })
              .samlSso,
            domain: "beta.example",
          },
        };

        const story = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
        story.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        story.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: true,
            email: "maya@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Maya Chen",
            oauthProviders: null,
            sessionEpoch: story.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "user_maya",
            workspaces: [wsA, wsB],
          }),
        );

        // Switch to WS B and open a modal; late failure and success erasures for WS A must NOT hijack B.
        story.send(AppMessage.SelectedWorkspace({ workspaceId: wsB.id }));
        story.loaded("persistedWorkspace", story.model.snapshot);
        story.resolve(
          AppNavigation.WorkspaceIndex.push({
            params: { workspace: wsB.slug },
          }),
          "navigated",
        );
        story.send(AppMessage.OpenedModal({ modal: "createApiKey" }));
        const toastsBefore = story.model.toasts.length;

        story.send(
          AppMessage.WorkspaceErasedRemote({
            error: "conflict",
            ok: false,
            workspaceId: wsA.id,
          }),
        );
        assert.equal(story.model.snapshot.activeWorkspaceId, wsB.id);
        assert.equal(story.model.activeModal, "createApiKey");
        assert.equal(story.model.toasts.length, toastsBefore);

        story.send(
          AppMessage.WorkspaceErasedRemote({
            error: null,
            ok: true,
            workspaceId: wsA.id,
          }),
        );
        story.loaded("persistedWorkspace", story.model.snapshot);
        assert.equal(story.model.snapshot.activeWorkspaceId, wsB.id);
        assert.deepStrictEqual(
          story.model.snapshot.workspaces.map((workspace) => workspace.id),
          [wsB.id],
        );
        assert.equal(story.model.activeModal, "createApiKey");
        assert.isFalse(story.model.erasureCompleted);
        assert.equal(story.model.toasts.length, toastsBefore);

        // Re-hydrate [wsA, wsB] with wsA active and dirty drafts, then erase active wsA.
        story.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: true,
            email: "maya@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Maya Chen",
            oauthProviders: null,
            sessionEpoch: story.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "user_maya",
            workspaces: [wsA, wsB],
          }),
        );
        story.loaded("persistedWorkspace", story.model.snapshot);
        story.send(AppMessage.SelectedWorkspace({ workspaceId: wsA.id }));
        story.loaded("persistedWorkspace", story.model.snapshot);
        story.resolve(
          AppNavigation.WorkspaceIndex.push({
            params: { workspace: wsA.slug },
          }),
          "navigated",
        );
        story.send(AppMessage.ChangedWorkspaceNameDraft({ name: "Stale A Name" }));
        story.send(AppMessage.ChangedComposerTitle({ value: "Stale A Post" }));
        story.send(AppMessage.ChangedAdAccountDailyCap({ accountId: "ad_1", dollars: "999" }));

        story.send(
          AppMessage.WorkspaceErasedRemote({
            error: null,
            ok: true,
            workspaceId: wsA.id,
          }),
        );
        story.loaded("persistedWorkspace", story.model.snapshot);
        story.resolve(
          AppNavigation.WorkspaceIndex.replace({ params: { workspace: wsB.slug } }),
          "navigated",
        );
        assert.isTrue(story.model.erasureCompleted);
        assert.equal(story.model.snapshot.activeWorkspaceId, wsB.id);
        assert.equal(story.model.activeModal, "none");
        assert.equal(story.model.wsNameDraft, "Beta Studio");
        assert.equal(story.model.wsSlugDraft, "beta");
        assert.equal(story.model.samlDomainDraft, "beta.example");
        assert.equal(story.model.composerDraft.title, "");
        assert.deepStrictEqual(story.model.adDailyCapDrafts, {});
      }).pipe(Effect.scoped),
  );

  it.effect(
    "resets secrets, drafts, and workspaceHydrationSeq across unauth hydration, demo exit, and EmailAuthCompleted",
    () =>
      Effect.gen(function* () {
        const wsA = makeInitialWorkspaceSnapshot().workspaces[0];
        assert.isDefined(wsA);

        const story = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
        story.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        // 1. Unauth BrowserSessionHydrated wipes secrets/drafts/toasts/hydrationSeq and advances epoch.
        story.send(AppMessage.ChangedSamlCertificateDraft({ value: "-----BEGIN CERT-----" }));
        story.send(AppMessage.ChangedByoXClientSecret({ value: "secret-x" }));
        story.send(AppMessage.ChangedAdAccountDailyCap({ accountId: "ad_1", dollars: "250" }));
        story.send(
          AppMessage.ChangedAdAccountMonthlyCeiling({ accountId: "ad_1", dollars: "2500" }),
        );
        story.send(AppMessage.ChangedComposerTitle({ value: "Private Draft" }));
        story.send(AppMessage.RegeneratedRecoveryCodes());
        const epochBeforeUnauth = story.model.sessionEpoch;

        story.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: false,
            billingEnabled: false,
            email: null,
            githubEnabled: true,
            googleEnabled: true,
            name: null,
            oauthProviders: null,
            sessionEpoch: epochBeforeUnauth,
            sessions: [],
            twoFactorEnabled: false,
            userId: null,
            workspaces: [],
          }),
        );
        assert.equal(story.model.authStatus, "unauthenticated");
        assert.isAbove(story.model.sessionEpoch, epochBeforeUnauth);
        assert.isTrue(story.model.githubAuthEnabled);
        assert.isTrue(story.model.googleAuthEnabled);
        assert.equal(story.model.serverBillingEnabled, false);
        assert.equal(story.model.samlCertificateDraft, "");
        assert.equal(story.model.byoXClientSecretDraft, "");
        assert.deepStrictEqual(story.model.adDailyCapDrafts, {});
        assert.deepStrictEqual(story.model.adMonthlyCeilingDrafts, {});
        assert.equal(story.model.composerDraft.title, "");
        assert.deepStrictEqual(story.model.recoveryCodes, []);
        assert.deepStrictEqual(story.model.toasts, []);
        assert.deepStrictEqual(story.model.workspaceHydrationSeq, {});

        // 2. Leaving /demo to a live route wipes demo secrets/drafts/toasts/flags.
        story.loaded("persistedWorkspace", story.model.snapshot);
        story.send(AppMessage.EnteredDemoMode());
        story.loaded("persistedWorkspace", story.model.snapshot);
        story.resolve(AppNavigation.Demo.push(), "navigated");
        story.send(AppMessage.ChangedComposerTitle({ value: "Demo draft title" }));
        story.send(AppMessage.ChangedAdAccountDailyCap({ accountId: "ad_demo", dollars: "777" }));
        story.send(
          AppMessage.ChangedAdAccountMonthlyCeiling({ accountId: "ad_demo", dollars: "7777" }),
        );
        story.send(AppMessage.RegeneratedRecoveryCodes());
        assert.isTrue(story.model.isDemoMode);
        assert.isAbove(story.model.recoveryCodes.length, 0);
        assert.isAbove(story.model.toasts.length, 0);
        const epochBeforeLeaveDemo = story.model.sessionEpoch;

        // Account pages have no workspace in their address: the demo carries on there.
        story.send(AppMessage.ChangedRoute({ route: AppRoute.AccountSettingsNotifications() }));
        assert.isTrue(story.model.isDemoMode);
        assert.equal(story.model.composerDraft.title, "Demo draft title");

        story.send(
          AppMessage.ChangedRoute({
            route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
          }),
        );
        story.loaded("persistedWorkspace", story.model.snapshot);
        assert.isFalse(story.model.isDemoMode);
        assert.isAbove(story.model.sessionEpoch, epochBeforeLeaveDemo);
        assert.equal(story.model.composerDraft.title, "");
        assert.deepStrictEqual(story.model.adDailyCapDrafts, {});
        assert.deepStrictEqual(story.model.adMonthlyCeilingDrafts, {});
        assert.deepStrictEqual(story.model.recoveryCodes, []);
        assert.equal(story.model.revealTokenValue, "");
        assert.deepStrictEqual(story.model.toasts, []);

        // 3. EmailAuthCompleted resets workspaceHydrationSeq and in-flight flags in both signed-in and no-workspace branches.
        const wsB = makeEmptyWorkspaceRecord({
          id: "ws_beta",
          name: "Beta Studio",
          slug: "beta",
        });
        story.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: true,
            email: "first@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "First User",
            oauthProviders: null,
            sessionEpoch: story.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "user_first",
            workspaces: [wsA, wsB],
          }),
        );
        story.loaded("persistedWorkspace", story.model.snapshot);
        withMockBrowserWindow({ origin: "https://app.peal.social", protocol: "https:" }, () => {
          const hydrateB = HydrateWorkspaceCommand.make({
            billingEnabled: true,
            userEmail: "first@northstar.example",
            userId: "user_first",
            userName: "First User",
            userTwoFactorEnabled: false,
            workspaceId: wsB.id,
            workspaceName: wsB.name,
            workspaceSlug: wsB.slug,
          });
          const keyCmd1 = CreateApiKeyCommand.make({
            name: "Stale key",
            scopes: [...allApiKeyScopes],
            workspaceId: wsB.id,
          });
          const keyCmd2 = CreateApiKeyCommand.make({
            name: "No WS key",
            scopes: [...allApiKeyScopes],
            workspaceId: wsB.id,
          });
          const verifyB = VerifySamlDomainCommand.make({ workspaceId: wsB.id });

          story.send(AppMessage.SelectedWorkspace({ workspaceId: wsB.id }));
          story.loaded("persistedWorkspace", story.model.snapshot);
          story.resolve(
            AppNavigation.WorkspaceIndex.push({
              params: { workspace: wsB.slug },
            }),
            "navigated",
          );
          story.keepPending(hydrateB);
          assert.isAbove(Object.keys(story.model.workspaceHydrationSeq).length, 0);
          story.send(AppMessage.OpenedModal({ modal: "createApiKey" }));
          story.send(AppMessage.ChangedNewApiKeyName({ name: "Stale key" }));
          story.send(AppMessage.CreatedApiKey());
          story.keepPending(keyCmd1);
          story.send(AppMessage.VerifiedSamlDomain());
          story.keepPending(verifyB);
          assert.isTrue(story.model.modalSubmitting);
          assert.isTrue(story.model.samlVerifyingDomain);

          story.send(
            AppMessage.EmailAuthCompleted({
              authenticated: true,
              billingEnabled: true,
              email: "second@northstar.example",
              error: null,
              githubEnabled: false,
              googleEnabled: false,
              name: "Second User",
              oauthProviders: null,
              ok: true,
              sessions: [],
              twoFactorEnabled: false,
              twoFactorRequired: false,
              userId: "user_second",
              workspaces: [wsA, wsB],
            }),
          );
          story.loaded("persistedWorkspace", story.model.snapshot);
          story.resolve(
            AppNavigation.WorkspaceIndex.replace({ params: { workspace: wsA.slug } }),
            "navigated",
          );
          assert.isFalse(story.model.modalSubmitting);
          assert.isNull(story.model.submittingModalWorkspaceId);
          assert.isFalse(story.model.samlVerifyingDomain);
          assert.isNull(story.model.samlVerifyingDomainWorkspaceId);
          assert.isNull(story.model.savingComposerWorkspaceId);
          assert.deepStrictEqual(story.model.workspaceHydrationSeq, {});

          story.resolve(hydrateB, { workspace: wsB });
          story.resolve(keyCmd1, { apiKey: null, error: "stale", ok: false, secret: "" });
          story.resolve(verifyB, {
            error: "stale",
            ok: false,
            reason: "stale",
            state: null,
            txtHost: null,
            verificationToken: null,
            verified: false,
          });

          const hydrateB2 = HydrateWorkspaceCommand.make({
            billingEnabled: true,
            userEmail: "second@northstar.example",
            userId: "user_second",
            userName: "Second User",
            userTwoFactorEnabled: false,
            workspaceId: wsB.id,
            workspaceName: wsB.name,
            workspaceSlug: wsB.slug,
          });
          story.send(AppMessage.SelectedWorkspace({ workspaceId: wsB.id }));
          story.loaded("persistedWorkspace", story.model.snapshot);
          story.resolve(
            AppNavigation.WorkspaceIndex.push({
              params: { workspace: wsB.slug },
            }),
            "navigated",
          );
          story.keepPending(hydrateB2);
          assert.isAbove(Object.keys(story.model.workspaceHydrationSeq).length, 0);
          story.send(AppMessage.OpenedModal({ modal: "createApiKey" }));
          story.send(AppMessage.ChangedNewApiKeyName({ name: "No WS key" }));
          story.send(AppMessage.CreatedApiKey());
          story.keepPending(keyCmd2);
          story.send(AppMessage.VerifiedSamlDomain());
          story.keepPending(verifyB);
          assert.isTrue(story.model.modalSubmitting);
          assert.isTrue(story.model.samlVerifyingDomain);

          story.send(
            AppMessage.EmailAuthCompleted({
              authenticated: true,
              billingEnabled: true,
              email: "third@northstar.example",
              error: null,
              githubEnabled: false,
              googleEnabled: false,
              name: "Third User",
              oauthProviders: null,
              ok: true,
              sessions: [],
              twoFactorEnabled: false,
              twoFactorRequired: false,
              userId: "user_third",
              workspaces: [],
            }),
          );
          story.loaded("persistedWorkspace", story.model.snapshot);
          story.resolve(AppNavigation.OnboardingWelcome.replace({}), "navigated");
          assert.isFalse(story.model.modalSubmitting);
          assert.isNull(story.model.submittingModalWorkspaceId);
          assert.isFalse(story.model.samlVerifyingDomain);
          assert.isNull(story.model.samlVerifyingDomainWorkspaceId);
          assert.isNull(story.model.savingComposerWorkspaceId);
          assert.deepStrictEqual(story.model.workspaceHydrationSeq, {});

          story.resolve(hydrateB2, { workspace: wsB });
          story.resolve(keyCmd2, { apiKey: null, error: "stale", ok: false, secret: "" });
          story.resolve(verifyB, {
            error: "stale",
            ok: false,
            reason: "stale",
            state: null,
            txtHost: null,
            verificationToken: null,
            verified: false,
          });
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "clears sensitive modal fields via modalClosePatch on ClosedOverlays and PressedEscape",
    () =>
      Effect.gen(function* () {
        const wsA = makeInitialWorkspaceSnapshot().workspaces[0];
        assert.isDefined(wsA);

        const story = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
        story.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        const seedSensitiveModal = () => {
          story.send(AppMessage.OpenedModal({ modal: "twoFactorSetup" }));
          story.send(AppMessage.ChangedBlueskyAppPassword({ value: "bsky-secret" }));
          story.send(AppMessage.ChangedDeleteAccountPassword({ value: "acct-secret" }));
          story.send(AppMessage.ChangedTwoFactorSetupCode({ value: "123456" }));
          story.send(
            AppMessage.RemoteMfaToggleCompleted({
              backupCodes: ["CODE-1", "CODE-2"],
              enabled: true,
              error: null,
              ok: true,
              pendingVerification: true,
              totpUri: "otpauth://totp/Peal:test?secret=ABCDEF",
            }),
          );
          story.send(AppMessage.ChangedTwoFactorSetupCode({ value: "123456" }));
          story.send(
            AppMessage.RemoteMfaVerifiedCompleted({
              error: "Invalid code",
              ok: false,
            }),
          );
          assert.equal(story.model.blueskyAppPassword, "bsky-secret");
          assert.equal(story.model.deleteAccountPassword, "acct-secret");
          assert.deepStrictEqual(story.model.pendingMfaBackupCodes, ["CODE-1", "CODE-2"]);
          assert.equal(story.model.pendingMfaTotpUri, "otpauth://totp/Peal:test?secret=ABCDEF");
          assert.equal(story.model.twoFactorSetupCode, "123456");
          assert.equal(story.model.twoFactorSetupError, "Invalid code");
        };

        seedSensitiveModal();
        story.send(AppMessage.ClosedOverlays());
        assert.equal(story.model.activeModal, "none");
        assert.equal(story.model.blueskyAppPassword, "");
        assert.equal(story.model.deleteAccountPassword, "");
        assert.deepStrictEqual(story.model.pendingMfaBackupCodes, []);
        assert.equal(story.model.pendingMfaTotpUri, "");
        assert.equal(story.model.twoFactorSetupCode, "");
        assert.isNull(story.model.twoFactorSetupError);

        seedSensitiveModal();
        story.send(AppMessage.PressedEscape());
        assert.equal(story.model.activeModal, "none");
        assert.equal(story.model.blueskyAppPassword, "");
        assert.equal(story.model.deleteAccountPassword, "");
        assert.deepStrictEqual(story.model.pendingMfaBackupCodes, []);
        assert.equal(story.model.pendingMfaTotpUri, "");
        assert.equal(story.model.twoFactorSetupCode, "");
        assert.isNull(story.model.twoFactorSetupError);
      }).pipe(Effect.scoped),
  );

  it.effect("closes a menu or the palette before the mobile drawer behind it", () =>
    Effect.gen(function* () {
      const wsA = makeInitialWorkspaceSnapshot().workspaces[0];
      assert.isDefined(wsA);

      const story = yield* Story.make(App, {
        route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
      }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
      story.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

      for (const close of [AppMessage.PressedEscape(), AppMessage.ClosedOverlays()]) {
        story.send(AppMessage.ToggledMobileMenu());
        story.send(AppMessage.ToggledWorkspaceMenu());
        story.send(close);
        assert.isFalse(story.model.workspaceMenuOpen);
        assert.isTrue(story.model.mobileMenuOpen);

        story.send(AppMessage.ToggledCommandPalette());
        story.send(close);
        assert.isFalse(story.model.commandPaletteOpen);
        assert.isTrue(story.model.mobileMenuOpen);

        story.send(close);
        assert.isFalse(story.model.mobileMenuOpen);
      }
    }).pipe(Effect.scoped),
  );

  it.effect(
    "forwards LinkedIn loginKind on workspace OAuth start, reconnect, Pages-only guard, and public connect",
    () =>
      Effect.gen(function* () {
        const workspace = makeEmptyWorkspaceRecord({
          id: "ws_li_live",
          name: "Acme Studio",
          slug: "acme",
        });
        const wsWithLinkedIn = {
          ...workspace,
          connections: [
            {
              expiresInDays: 5,
              handle: "@acme-corp",
              health: "expiringSoon" as const,
              id: "sa_li_page",
              loginKind: "linkedinPage" as const,
              name: "Acme Corp",
              platform: "linkedin" as const,
              xAnalyticsOptIn: false,
            },
            {
              expiresInDays: 2,
              handle: "@alex-rivera",
              health: "reconnectRequired" as const,
              id: "sa_li_profile",
              loginKind: "linkedinProfile" as const,
              name: "Alex Rivera",
              platform: "linkedin" as const,
              xAnalyticsOptIn: false,
            },
          ],
        };

        const pagesOnlyProviders = {
          ads: {
            google: { configured: false, developerTokenConfigured: false },
            meta: { configured: false, developerTokenConfigured: true },
          },
          social: {
            bluesky: { configured: true, mode: "app_password" },
            facebook: { configured: false, mode: "oauth2" },
            instagram: { configured: false, mode: "oauth2" },
            linkedin: {
              configured: true,
              mode: "oauth2",
              pagesConfigured: true,
              profileConfigured: false,
            },
            threads: { configured: false, mode: "oauth2" },
            tiktok: { configured: false, mode: "oauth2" },
            x: { configured: false, mode: "oauth2" },
            youtube: { configured: false, mode: "oauth2" },
          },
        };

        const bothLinkedInProviders = {
          ...pagesOnlyProviders,
          social: {
            ...pagesOnlyProviders.social,
            linkedin: {
              configured: true,
              mode: "oauth2",
              pagesConfigured: true,
              profileConfigured: true,
            },
          },
        };

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const previousWindow = globalThis.window;
            Object.defineProperty(globalThis, "window", {
              configurable: true,
              value: {
                location: {
                  assign: () => undefined,
                  origin: "https://app.peal.social",
                  pathname: "/acme/settings/connections",
                  protocol: "https:",
                  search: "",
                },
              },
            });
            return previousWindow;
          }),
          (previousWindow) =>
            Effect.sync(() => {
              Object.defineProperty(globalThis, "window", {
                configurable: true,
                value: previousWindow,
              });
            }),
        );

        const story = yield* Story.make(App, {
          route: AppRoute.SettingsConnections({ params: { workspace: "acme" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/acme/settings/connections")));

        story.resolve(LoadBrowserSessionCommand.make({}), {
          billingEnabled: true,
          oauthProviders: pagesOnlyProviders,
          runtimeConfig: null,
          session: {
            authenticated: true,
            user: {
              email: "alex@acme.example",
              id: "usr_alex",
              name: "Alex Rivera",
              twoFactorEnabled: false,
            },
            workspaces: [{ id: wsWithLinkedIn.id, role: "owner" }],
          },
          sessions: [],
          workspaces: [wsWithLinkedIn],
        });
        story.loaded("persistedWorkspace", story.model.snapshot);

        // 1. On Pages-only server, requesting linkedinProfile is blocked cleanly (no 503 command)
        const toastsBefore = story.model.toasts.length;
        story.send(
          AppMessage.ConnectedClientPlatform({
            loginKind: "linkedinProfile",
            platform: "linkedin",
          }),
        );
        assert.equal(story.model.toasts.length, toastsBefore + 1);
        assert.equal(story.model.toasts.at(-1)?.tone, "warning");

        const hydrateCmd = HydrateWorkspaceCommand.make({
          billingEnabled: true,
          userEmail: "alex@acme.example",
          userId: "usr_alex",
          userName: "Alex Rivera",
          userTwoFactorEnabled: false,
          workspaceId: wsWithLinkedIn.id,
          workspaceName: wsWithLinkedIn.name,
          workspaceSlug: wsWithLinkedIn.slug,
        });

        // 2. On Pages-only server, omitting loginKind defaults to linkedinPage
        story.send(AppMessage.ConnectedClientPlatform({ platform: "linkedin" }));
        story.resolve(
          StartSocialOAuthCommand.make({
            loginKind: "linkedinPage",
            platform: "linkedin",
            returnTo: "https://app.peal.social/acme/settings/connections?connected=linkedin",
            workspaceId: wsWithLinkedIn.id,
          }),
          { error: null, ok: true },
        );
        story.resolve(hydrateCmd, { workspace: wsWithLinkedIn });

        // 3. Reconnecting a LinkedIn Company Page forwards its stored loginKind: "linkedinPage"
        story.send(AppMessage.ReconnectedConnection({ connectionId: "sa_li_page" }));
        story.resolve(
          StartSocialOAuthCommand.make({
            loginKind: "linkedinPage",
            platform: "linkedin",
            returnTo: "https://app.peal.social/acme/settings/connections?connected=linkedin",
            workspaceId: wsWithLinkedIn.id,
          }),
          { error: null, ok: true },
        );
        story.resolve(hydrateCmd, { workspace: wsWithLinkedIn });

        // 4. When both Profile & Pages are configured, reconnecting a LinkedIn Profile forwards "linkedinProfile"
        story.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: true,
            email: "alex@acme.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Alex Rivera",
            oauthProviders: bothLinkedInProviders,
            sessionEpoch: story.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "usr_alex",
            workspaces: [wsWithLinkedIn],
          }),
        );
        story.loaded("persistedWorkspace", story.model.snapshot);
        story.send(AppMessage.ReconnectedConnection({ connectionId: "sa_li_profile" }));
        story.resolve(
          StartSocialOAuthCommand.make({
            loginKind: "linkedinProfile",
            platform: "linkedin",
            returnTo: "https://app.peal.social/acme/settings/connections?connected=linkedin",
            workspaceId: wsWithLinkedIn.id,
          }),
          { error: null, ok: true },
        );
        story.resolve(hydrateCmd, { workspace: wsWithLinkedIn });

        // 5. Public connect link loads oauthProviders and forwards loginKind: "linkedinPage"
        const pub = yield* Story.make(App, {
          route: AppRoute.Connect({ params: { token: "tok_li_pub" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/connect/tok_li_pub")));

        pub.resolve(LoadPublicConnectCommand.make({ token: "tok_li_pub" }), {
          link: {
            data: {
              allowedAdNetworks: [],
              allowedPlatforms: ["linkedin"],
              connectLinkId: "cl_1",
              expiresAtIso: "2026-12-30T00:00:00Z",
              label: "Acme Onboarding",
              maxUses: 5,
              workspaceId: wsWithLinkedIn.id,
            },
            ok: true,
          },
          oauthProviders: pagesOnlyProviders,
        });
        assert.isTrue(pub.model.oauthProviders?.social.linkedin.pagesConfigured);
        assert.isFalse(pub.model.oauthProviders?.social.linkedin.profileConfigured);
        pub.loaded("persistedWorkspace", pub.model.snapshot);

        pub.send(
          AppMessage.ConnectedClientPlatform({
            loginKind: "linkedinPage",
            platform: "linkedin",
          }),
        );
        pub.resolve(
          StartPublicConnectSocialCommand.make({
            loginKind: "linkedinPage",
            platform: "linkedin",
            token: "tok_li_pub",
          }),
          { error: null, ok: true },
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not emit a workspace_erased PostHog event after live or demo workspace erasure",
    () =>
      Effect.gen(function* () {
        const capturedEvents: string[] = [];
        let capturing = false;
        const fakeSdk: PostHogSdk = {
          capture: (event) => {
            if (capturing) {
              capturedEvents.push(event);
            }

            return undefined;
          },
          get_session_id: () => "sess_erasure_check",
          group: () => undefined,
          identify: () => undefined,
          init: () => undefined,
          opt_in_capturing: () => {
            capturing = true;
          },
          opt_out_capturing: () => {
            capturing = false;
          },
          reset: () => {
            capturing = false;
          },
          startSessionRecording: () => undefined,
          stopSessionRecording: () => undefined,
        };

        resetPostHogOnSignOut();
        configurePostHog({ apiKey: "phc_synthetic_erasure_test" });
        const started = yield* Effect.promise(() => startPostHog(() => Promise.resolve(fakeSdk)));
        assert.isTrue(started);

        try {
          const wsA = makeInitialWorkspaceSnapshot().workspaces[0];
          assert.isDefined(wsA);
          const wsB = makeEmptyWorkspaceRecord({
            id: "ws_beta_no_ph",
            name: "Beta Studio",
            slug: "beta-no-ph",
          });

          // 1. Live WorkspaceErasedRemote must NOT emit workspace_erased
          const liveStory = yield* Story.make(App, {
            route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
          }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
          liveStory.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
          liveStory.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: true,
              email: "maya@northstar.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Maya Chen",
              oauthProviders: null,
              sessionEpoch: liveStory.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: "user_maya",
              workspaces: [wsA, wsB],
            }),
          );
          liveStory.loaded("persistedWorkspace", liveStory.model.snapshot);
          liveStory.send(
            AppMessage.WorkspaceErasedRemote({
              error: null,
              ok: true,
              workspaceId: wsA.id,
            }),
          );
          liveStory.loaded("persistedWorkspace", liveStory.model.snapshot);
          liveStory.resolve(
            AppNavigation.WorkspaceIndex.replace({ params: { workspace: wsB.slug } }),
            "navigated",
          );

          // 2. Demo ErasedWorkspace must NOT emit workspace_erased
          const demoStory = yield* Story.make(App, {
            route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
          }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
          demoStory.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
          demoStory.send(AppMessage.ErasedWorkspace());

          assert.isFalse(capturedEvents.includes("workspace_erased"));
        } finally {
          resetPostHogOnSignOut();
          configurePostHog({ apiKey: undefined });
        }
      }).pipe(Effect.scoped),
  );
});
