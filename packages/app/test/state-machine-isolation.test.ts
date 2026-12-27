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
    makeAppPersistenceLayer("user_test", "ws_northstar"),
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

        const s = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
        s.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        // Inject a second workspace so we can switch A -> B cleanly.
        s.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: true,
            email: "maya@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Maya Chen",
            oauthProviders: null,
            sessionEpoch: s.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "user_maya",
            workspaces: [wsA, wsB],
          }),
        );

        // User switches to B, then starts typing a new API key + upload alt text in B.
        s.send(AppMessage.SelectedWorkspace({ workspaceId: wsB.id }));
        s.loaded("persistedWorkspace", s.model.snapshot);
        s.resolve(
          AppNavigation.WorkspaceIndex.push({
            params: { workspace: wsB.slug },
          }),
          "navigated",
        );
        s.send(AppMessage.ChangedNewApiKeyName({ name: "Key for B" }));
        s.send(AppMessage.ChangedUploadAltText({ value: "Live B alt text" }));

        const modalBefore = s.model.activeModal;
        const secretBefore = s.model.revealTokenValue;
        const toastsBefore = s.model.toasts.length;
        const composerTitleBefore = s.model.composerDraft.title;

        // 1. Late ApiKeyCreatedRemote for A lands ONLY in A; B's UI/modal/secret/toasts stay untouched.
        s.send(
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

        const afterKeyA = s.model.snapshot.workspaces.find((ws) => ws.id === wsA.id);
        const afterKeyB = s.model.snapshot.workspaces.find((ws) => ws.id === wsB.id);
        assert.isTrue(afterKeyA?.apiKeys.some((key) => key.id === "key_late_a") === true);
        assert.isFalse(afterKeyB?.apiKeys.some((key) => key.id === "key_late_a") === true);
        assert.equal(s.model.activeModal, modalBefore);
        assert.equal(s.model.revealTokenValue, secretBefore);
        assert.equal(s.model.newApiKeyName, "Key for B");
        assert.equal(s.model.toasts.length, toastsBefore);

        // 2. Late PostSavedRemote for A lands ONLY in A; B's composerDraft and toasts stay untouched.
        s.send(
          AppMessage.PostSavedRemote({
            draft: {
              ...s.model.composerDraft,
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

        const afterPostA = s.model.snapshot.workspaces.find((ws) => ws.id === wsA.id);
        const afterPostB = s.model.snapshot.workspaces.find((ws) => ws.id === wsB.id);
        assert.isTrue(afterPostA?.posts.some((post) => post.id === "post_late_a") === true);
        assert.isFalse(afterPostB?.posts.some((post) => post.id === "post_late_a") === true);
        assert.equal(s.model.composerDraft.title, composerTitleBefore);
        assert.equal(s.model.toasts.length, toastsBefore);

        // 3. Late MediaFileUploaded for A uses dispatched altText, NOT live B uploadAltText.
        s.send(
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

        const afterMediaA = s.model.snapshot.workspaces
          .find((ws) => ws.id === wsA.id)
          ?.mediaAssets.find((asset) => asset.id === "med_late_a");
        const afterMediaB = s.model.snapshot.workspaces
          .find((ws) => ws.id === wsB.id)
          ?.mediaAssets.find((asset) => asset.id === "med_late_a");
        assert.equal(afterMediaA?.altText, "Captured A alt text");
        assert.isUndefined(afterMediaB);
        assert.equal(s.model.uploadAltText, "Live B alt text");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "increments sessionEpoch on sign-out and rejects stale BrowserSessionHydrated payloads",
    () =>
      Effect.gen(function* () {
        const wsA = makeInitialWorkspaceSnapshot().workspaces[0];
        assert.isDefined(wsA);

        const s = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
        s.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        const initialEpoch = s.model.sessionEpoch;
        s.send(AppMessage.ToggledAccountNotification({ enabled: true, key: "weeklyDigest" }));
        assert.isTrue(s.model.snapshot.account.notifications.weeklyDigest);

        s.send(AppMessage.SignedOut());
        s.resolve(AppNavigation.OnboardingWelcome.push(), "navigated");
        assert.equal(s.model.authStatus, "unauthenticated");
        assert.isAbove(s.model.sessionEpoch, initialEpoch);

        // Stale hydration from the pre-signout epoch must be dropped completely.
        s.send(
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

        assert.equal(s.model.authStatus, "unauthenticated");
        assert.notEqual(s.model.snapshot.account.email, "stale@northstar.example");

        // Current epoch hydration succeeds and resets notifications to defaults (weeklyDigest: false).
        s.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: true,
            email: "fresh@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Fresh User",
            oauthProviders: null,
            sessionEpoch: s.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "user_fresh",
            workspaces: [wsA],
          }),
        );

        assert.equal(s.model.authStatus, "authenticated");
        assert.equal(s.model.snapshot.account.email, "fresh@northstar.example");
        assert.isFalse(s.model.snapshot.account.notifications.weeklyDigest);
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

        const s = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
        s.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        s.send(AppMessage.ChangedAuthPassword({ value: "super-secret-password" }));
        s.send(AppMessage.ChangedAccountNameDraft({ name: "Sensitive Name" }));
        s.send(AppMessage.ChangedWorkspaceNameDraft({ name: "Sensitive WS" }));
        s.send(AppMessage.ChangedSamlCertificateDraft({ value: "-----BEGIN CERT-----" }));
        s.send(AppMessage.ChangedByoXClientId({ value: "x-client-id" }));
        s.send(AppMessage.ChangedByoXClientSecret({ value: "x-client-secret" }));
        s.send(AppMessage.ChangedAdAccountDailyCap({ accountId: "ad_1", dollars: "500" }));
        s.send(AppMessage.ChangedAdAccountMonthlyCeiling({ accountId: "ad_1", dollars: "5000" }));
        s.send(AppMessage.ChangedComposerTitle({ value: "Secret draft post" }));
        s.send(AppMessage.RegeneratedRecoveryCodes());
        assert.isAbove(s.model.recoveryCodes.length, 0);
        assert.isAbove(s.model.toasts.length, 0);

        s.send(AppMessage.SignedOut());
        s.resolve(AppNavigation.OnboardingWelcome.push(), "navigated");

        assert.equal(s.model.authPassword, "");
        assert.equal(s.model.acctNameDraft, "");
        assert.equal(s.model.wsNameDraft, "");
        assert.equal(s.model.samlCertificateDraft, "");
        assert.equal(s.model.byoXClientIdDraft, "");
        assert.equal(s.model.byoXClientSecretDraft, "");
        assert.deepStrictEqual(s.model.adDailyCapDrafts, {});
        assert.deepStrictEqual(s.model.adMonthlyCeilingDrafts, {});
        assert.equal(s.model.composerDraft.title, "");
        assert.deepStrictEqual(s.model.recoveryCodes, []);
        assert.deepStrictEqual(s.model.pendingMfaBackupCodes, []);
        assert.equal(s.model.pendingMfaTotpUri, "");
        assert.equal(s.model.revealTokenValue, "");
        assert.equal(s.model.pendingOAuthQuery, "");
        assert.isNull(s.model.publicConnect);
        assert.isNull(s.model.publicReview);
        assert.isFalse(s.model.authSubmitting);
        assert.isFalse(s.model.modalSubmitting);
        assert.isFalse(s.model.samlVerifyingDomain);
        assert.isFalse(s.model.accountDeleted);
        assert.isFalse(s.model.erasureCompleted);
        assert.deepStrictEqual(s.model.toasts, []);

        // AccountDeletedRemote clears secrets/drafts too and emits only the fresh deletion warning toast.
        s.send(AppMessage.ChangedAuthPassword({ value: "delete-pass" }));
        s.send(AppMessage.ChangedByoXClientSecret({ value: "delete-secret" }));
        s.send(AppMessage.AccountDeletedRemote({ error: null, ok: true }));
        s.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
        s.resolve(AppNavigation.Login.replace(), "navigated");
        assert.equal(s.model.authPassword, "");
        assert.equal(s.model.byoXClientSecretDraft, "");
        assert.isTrue(s.model.accountDeleted);
        assert.equal(s.model.toasts.length, 1);
        assert.equal(s.model.toasts[0]?.title, "Account deleted");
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
          saveWorkspaceLocalMeta(userId, wsA.id, {
            logoColor: "#415eee",
          });
          assert.isNotNull(readWorkspaceLocalMeta(userId, wsA.id));

          const s = yield* Story.make(App, {
            route: AppRoute.OnboardingWelcome({ search: {} }),
          }).pipe(Effect.provide(makeTestAppLayer("/onboarding/welcome")));
          s.loaded("persistedWorkspace", snapshot);

          s.send(AppMessage.ChangedAuthPassword({ value: "switch-account-secret-pass" }));
          s.send(AppMessage.ChangedByoXClientSecret({ value: "switch-x-secret" }));
          s.send(AppMessage.ChangedSamlCertificateDraft({ value: "-----BEGIN CERT-----" }));
          s.send(AppMessage.RegeneratedRecoveryCodes());
          assert.isAbove(s.model.recoveryCodes.length, 0);

          s.send(AppMessage.SwitchedWelcomeAccount());

          assert.isTrue(s.model.welcomeSwitchNotice);
          assert.equal(s.model.authPassword, "");
          assert.equal(s.model.byoXClientSecretDraft, "");
          assert.equal(s.model.samlCertificateDraft, "");
          assert.equal(s.model.revealTokenValue, "");
          assert.deepStrictEqual(s.model.recoveryCodes, []);
          assert.deepStrictEqual(s.model.toasts, []);
          assert.isNull(readWorkspaceLocalMeta(userId, wsA.id));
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

        const s = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
        s.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        s.send(AppMessage.ChangedWorkspaceNameDraft({ name: "Unsaved Edit" }));

        // Stale hydrationSeq (99 != 0) is dropped completely.
        s.send(
          AppMessage.WorkspaceHydratedRemote({
            hydrationSeq: 99,
            syncDrafts: true,
            workspace: { ...wsA, name: "Stale Remote Name" },
          }),
        );
        assert.equal(s.model.wsNameDraft, "Unsaved Edit");
        assert.equal(s.model.snapshot.workspaces[0]?.name, wsA.name);

        // Current hydrationSeq (0) with syncDrafts: false updates workspace data without clobbering drafts.
        s.send(
          AppMessage.WorkspaceHydratedRemote({
            hydrationSeq: 0,
            syncDrafts: false,
            workspace: { ...wsA, name: "Refreshed Remote Name" },
          }),
        );
        assert.equal(s.model.snapshot.workspaces[0]?.name, "Refreshed Remote Name");
        assert.equal(s.model.wsNameDraft, "Unsaved Edit");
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

        const s = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
        s.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        s.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: true,
            email: "maya@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Maya Chen",
            oauthProviders: null,
            sessionEpoch: s.model.sessionEpoch,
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

          s.send(AppMessage.OpenedModal({ modal: "createApiKey" }));
          s.send(AppMessage.ChangedNewApiKeyName({ name: "WS A key" }));
          s.send(AppMessage.CreatedApiKey());
          s.keepPending(apiKeyCmdA);
          assert.isTrue(s.model.modalSubmitting);
          assert.equal(s.model.submittingModalWorkspaceId, wsA.id);

          s.send(AppMessage.VerifiedSamlDomain());
          s.keepPending(verifySamlCmdA);
          assert.isTrue(s.model.samlVerifyingDomain);
          assert.equal(s.model.samlVerifyingDomainWorkspaceId, wsA.id);

          // Switching workspace resets modal, modalSubmitting, and samlVerifyingDomain immediately.
          s.send(AppMessage.SelectedWorkspace({ workspaceId: wsB.id }));
          s.loaded("persistedWorkspace", s.model.snapshot);
          s.resolve(
            AppNavigation.WorkspaceIndex.push({
              params: { workspace: wsB.slug },
            }),
            "navigated",
          );
          s.resolve(hydrateCmdB, { workspace: wsB });
          assert.equal(s.model.activeModal, "none");
          assert.isFalse(s.model.modalSubmitting);
          assert.isNull(s.model.submittingModalWorkspaceId);
          assert.isFalse(s.model.samlVerifyingDomain);
          assert.isNull(s.model.samlVerifyingDomainWorkspaceId);

          // Start a fresh submission & SAML check in WS B; late WS A completions must NOT clear WS B's active flags.
          s.send(AppMessage.OpenedModal({ modal: "createApiKey" }));
          s.send(AppMessage.ChangedNewApiKeyName({ name: "WS B key" }));
          s.send(AppMessage.CreatedApiKey());
          s.keepPending(apiKeyCmdB);
          s.send(AppMessage.VerifiedSamlDomain());
          s.keepPending(verifySamlCmdB);
          assert.isTrue(s.model.modalSubmitting);
          assert.equal(s.model.submittingModalWorkspaceId, wsB.id);
          assert.isTrue(s.model.samlVerifyingDomain);
          assert.equal(s.model.samlVerifyingDomainWorkspaceId, wsB.id);

          s.resolve(apiKeyCmdA, {
            apiKey: null,
            error: "timeout",
            ok: false,
            secret: "",
          });
          s.resolve(verifySamlCmdA, {
            error: "timeout",
            ok: false,
            reason: "timeout",
            state: null,
            txtHost: null,
            verificationToken: null,
            verified: false,
          });
          assert.isTrue(s.model.modalSubmitting);
          assert.equal(s.model.submittingModalWorkspaceId, wsB.id);
          assert.isTrue(s.model.samlVerifyingDomain);
          assert.equal(s.model.samlVerifyingDomainWorkspaceId, wsB.id);

          // Matching WS B completions clear WS B's flags cleanly.
          s.resolve(apiKeyCmdB, {
            apiKey: null,
            error: "failed",
            ok: false,
            secret: "",
          });
          s.resolve(verifySamlCmdB, {
            error: "not found",
            ok: false,
            reason: "not found",
            state: null,
            txtHost: null,
            verificationToken: null,
            verified: false,
          });
          assert.isFalse(s.model.modalSubmitting);
          assert.isNull(s.model.submittingModalWorkspaceId);
          assert.isFalse(s.model.samlVerifyingDomain);
          assert.isNull(s.model.samlVerifyingDomainWorkspaceId);

          // Route change resets modalSubmitting and samlVerifyingDomain so modals are never trapped.
          s.send(AppMessage.OpenedModal({ modal: "createApiKey" }));
          s.send(AppMessage.ChangedNewApiKeyName({ name: "Route key" }));
          s.send(AppMessage.CreatedApiKey());
          s.keepPending(routeKeyCmd);
          s.send(AppMessage.VerifiedSamlDomain());
          s.keepPending(verifySamlCmdB);
          assert.isTrue(s.model.modalSubmitting);
          assert.isTrue(s.model.samlVerifyingDomain);

          s.send(
            AppMessage.ChangedRoute({
              route: AppRoute.SettingsGeneral({ params: { workspace: wsB.slug } }),
            }),
          );
          assert.equal(s.model.activeModal, "none");
          assert.isFalse(s.model.modalSubmitting);
          assert.isNull(s.model.submittingModalWorkspaceId);
          assert.isFalse(s.model.samlVerifyingDomain);
          assert.isNull(s.model.samlVerifyingDomainWorkspaceId);
          s.resolve(routeKeyCmd, {
            apiKey: null,
            error: "cancelled",
            ok: false,
            secret: "",
          });
          s.resolve(verifySamlCmdB, {
            error: "cancelled",
            ok: false,
            reason: "cancelled",
            state: null,
            txtHost: null,
            verificationToken: null,
            verified: false,
          });

          // Unauthenticated hydration also clears both flags and redirects to Login cleanly.
          s.send(AppMessage.OpenedModal({ modal: "createApiKey" }));
          s.send(AppMessage.ChangedNewApiKeyName({ name: "Expired key" }));
          s.send(AppMessage.CreatedApiKey());
          s.keepPending(expiredKeyCmd);
          s.send(AppMessage.VerifiedSamlDomain());
          s.keepPending(verifySamlCmdB);
          s.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: false,
              billingEnabled: true,
              email: null,
              githubEnabled: false,
              googleEnabled: false,
              name: null,
              oauthProviders: null,
              sessionEpoch: s.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: null,
              workspaces: [],
            }),
          );
          s.loaded("persistedWorkspace", s.model.snapshot);
          s.resolve(AppNavigation.Login.replace({}), "navigated");
          assert.equal(s.model.activeModal, "none");
          assert.isFalse(s.model.modalSubmitting);
          assert.isNull(s.model.submittingModalWorkspaceId);
          assert.isFalse(s.model.samlVerifyingDomain);
          assert.isNull(s.model.samlVerifyingDomainWorkspaceId);
          s.resolve(expiredKeyCmd, {
            apiKey: null,
            error: "unauth",
            ok: false,
            secret: "",
          });
          s.resolve(verifySamlCmdB, {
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

        const s = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
        s.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        s.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: true,
            email: "maya@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Maya Chen",
            oauthProviders: null,
            sessionEpoch: s.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "user_maya",
            workspaces: [wsA, wsB],
          }),
        );

        // Switch to WS B and open a modal; late failure and success erasures for WS A must NOT hijack B.
        s.send(AppMessage.SelectedWorkspace({ workspaceId: wsB.id }));
        s.loaded("persistedWorkspace", s.model.snapshot);
        s.resolve(
          AppNavigation.WorkspaceIndex.push({
            params: { workspace: wsB.slug },
          }),
          "navigated",
        );
        s.send(AppMessage.OpenedModal({ modal: "createApiKey" }));
        const toastsBefore = s.model.toasts.length;

        s.send(
          AppMessage.WorkspaceErasedRemote({
            error: "conflict",
            ok: false,
            workspaceId: wsA.id,
          }),
        );
        assert.equal(s.model.snapshot.activeWorkspaceId, wsB.id);
        assert.equal(s.model.activeModal, "createApiKey");
        assert.equal(s.model.toasts.length, toastsBefore);

        s.send(
          AppMessage.WorkspaceErasedRemote({
            error: null,
            ok: true,
            workspaceId: wsA.id,
          }),
        );
        s.loaded("persistedWorkspace", s.model.snapshot);
        assert.equal(s.model.snapshot.activeWorkspaceId, wsB.id);
        assert.deepStrictEqual(
          s.model.snapshot.workspaces.map((ws) => ws.id),
          [wsB.id],
        );
        assert.equal(s.model.activeModal, "createApiKey");
        assert.isFalse(s.model.erasureCompleted);
        assert.equal(s.model.toasts.length, toastsBefore);

        // Re-hydrate [wsA, wsB] with wsA active and dirty drafts, then erase active wsA.
        s.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: true,
            email: "maya@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Maya Chen",
            oauthProviders: null,
            sessionEpoch: s.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "user_maya",
            workspaces: [wsA, wsB],
          }),
        );
        s.loaded("persistedWorkspace", s.model.snapshot);
        s.send(AppMessage.SelectedWorkspace({ workspaceId: wsA.id }));
        s.loaded("persistedWorkspace", s.model.snapshot);
        s.resolve(
          AppNavigation.WorkspaceIndex.push({
            params: { workspace: wsA.slug },
          }),
          "navigated",
        );
        s.send(AppMessage.ChangedWorkspaceNameDraft({ name: "Stale A Name" }));
        s.send(AppMessage.ChangedComposerTitle({ value: "Stale A Post" }));
        s.send(AppMessage.ChangedAdAccountDailyCap({ accountId: "ad_1", dollars: "999" }));

        s.send(
          AppMessage.WorkspaceErasedRemote({
            error: null,
            ok: true,
            workspaceId: wsA.id,
          }),
        );
        s.loaded("persistedWorkspace", s.model.snapshot);
        s.resolve(
          AppNavigation.WorkspaceIndex.replace({ params: { workspace: wsB.slug } }),
          "navigated",
        );
        assert.isTrue(s.model.erasureCompleted);
        assert.equal(s.model.snapshot.activeWorkspaceId, wsB.id);
        assert.equal(s.model.activeModal, "none");
        assert.equal(s.model.wsNameDraft, "Beta Studio");
        assert.equal(s.model.wsSlugDraft, "beta");
        assert.equal(s.model.samlDomainDraft, "beta.example");
        assert.equal(s.model.composerDraft.title, "");
        assert.deepStrictEqual(s.model.adDailyCapDrafts, {});
      }).pipe(Effect.scoped),
  );

  it.effect(
    "resets secrets, drafts, and workspaceHydrationSeq across unauth hydration, demo exit, and EmailAuthCompleted",
    () =>
      Effect.gen(function* () {
        const wsA = makeInitialWorkspaceSnapshot().workspaces[0];
        assert.isDefined(wsA);

        const s = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
        s.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        // 1. Unauth BrowserSessionHydrated wipes secrets/drafts/toasts/hydrationSeq and advances epoch.
        s.send(AppMessage.ChangedSamlCertificateDraft({ value: "-----BEGIN CERT-----" }));
        s.send(AppMessage.ChangedByoXClientSecret({ value: "secret-x" }));
        s.send(AppMessage.ChangedAdAccountDailyCap({ accountId: "ad_1", dollars: "250" }));
        s.send(AppMessage.ChangedAdAccountMonthlyCeiling({ accountId: "ad_1", dollars: "2500" }));
        s.send(AppMessage.ChangedComposerTitle({ value: "Private Draft" }));
        s.send(AppMessage.RegeneratedRecoveryCodes());
        const epochBeforeUnauth = s.model.sessionEpoch;

        s.send(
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
        assert.equal(s.model.authStatus, "unauthenticated");
        assert.isAbove(s.model.sessionEpoch, epochBeforeUnauth);
        assert.isTrue(s.model.githubAuthEnabled);
        assert.isTrue(s.model.googleAuthEnabled);
        assert.equal(s.model.serverBillingEnabled, false);
        assert.equal(s.model.samlCertificateDraft, "");
        assert.equal(s.model.byoXClientSecretDraft, "");
        assert.deepStrictEqual(s.model.adDailyCapDrafts, {});
        assert.deepStrictEqual(s.model.adMonthlyCeilingDrafts, {});
        assert.equal(s.model.composerDraft.title, "");
        assert.deepStrictEqual(s.model.recoveryCodes, []);
        assert.deepStrictEqual(s.model.toasts, []);
        assert.deepStrictEqual(s.model.workspaceHydrationSeq, {});

        // 2. Leaving /demo to a live route wipes demo secrets/drafts/toasts/flags.
        s.loaded("persistedWorkspace", s.model.snapshot);
        s.send(AppMessage.EnteredDemoMode());
        s.loaded("persistedWorkspace", s.model.snapshot);
        s.resolve(AppNavigation.Demo.push(), "navigated");
        s.send(AppMessage.ChangedComposerTitle({ value: "Demo draft title" }));
        s.send(AppMessage.ChangedAdAccountDailyCap({ accountId: "ad_demo", dollars: "777" }));
        s.send(
          AppMessage.ChangedAdAccountMonthlyCeiling({ accountId: "ad_demo", dollars: "7777" }),
        );
        s.send(AppMessage.RegeneratedRecoveryCodes());
        assert.isTrue(s.model.isDemoMode);
        assert.isAbove(s.model.recoveryCodes.length, 0);
        assert.isAbove(s.model.toasts.length, 0);
        const epochBeforeLeaveDemo = s.model.sessionEpoch;

        // Account pages have no workspace in their address: the demo carries on there.
        s.send(AppMessage.ChangedRoute({ route: AppRoute.AccountSettingsNotifications() }));
        assert.isTrue(s.model.isDemoMode);
        assert.equal(s.model.composerDraft.title, "Demo draft title");

        s.send(
          AppMessage.ChangedRoute({
            route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
          }),
        );
        s.loaded("persistedWorkspace", s.model.snapshot);
        assert.isFalse(s.model.isDemoMode);
        assert.isAbove(s.model.sessionEpoch, epochBeforeLeaveDemo);
        assert.equal(s.model.composerDraft.title, "");
        assert.deepStrictEqual(s.model.adDailyCapDrafts, {});
        assert.deepStrictEqual(s.model.adMonthlyCeilingDrafts, {});
        assert.deepStrictEqual(s.model.recoveryCodes, []);
        assert.equal(s.model.revealTokenValue, "");
        assert.deepStrictEqual(s.model.toasts, []);

        // 3. EmailAuthCompleted resets workspaceHydrationSeq and in-flight flags in both signed-in and no-workspace branches.
        const wsB = makeEmptyWorkspaceRecord({
          id: "ws_beta",
          name: "Beta Studio",
          slug: "beta",
        });
        s.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: true,
            email: "first@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "First User",
            oauthProviders: null,
            sessionEpoch: s.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "user_first",
            workspaces: [wsA, wsB],
          }),
        );
        s.loaded("persistedWorkspace", s.model.snapshot);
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

          s.send(AppMessage.SelectedWorkspace({ workspaceId: wsB.id }));
          s.loaded("persistedWorkspace", s.model.snapshot);
          s.resolve(
            AppNavigation.WorkspaceIndex.push({
              params: { workspace: wsB.slug },
            }),
            "navigated",
          );
          s.keepPending(hydrateB);
          assert.isAbove(Object.keys(s.model.workspaceHydrationSeq).length, 0);
          s.send(AppMessage.OpenedModal({ modal: "createApiKey" }));
          s.send(AppMessage.ChangedNewApiKeyName({ name: "Stale key" }));
          s.send(AppMessage.CreatedApiKey());
          s.keepPending(keyCmd1);
          s.send(AppMessage.VerifiedSamlDomain());
          s.keepPending(verifyB);
          assert.isTrue(s.model.modalSubmitting);
          assert.isTrue(s.model.samlVerifyingDomain);

          s.send(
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
          s.loaded("persistedWorkspace", s.model.snapshot);
          s.resolve(
            AppNavigation.WorkspaceIndex.replace({ params: { workspace: wsA.slug } }),
            "navigated",
          );
          assert.isFalse(s.model.modalSubmitting);
          assert.isNull(s.model.submittingModalWorkspaceId);
          assert.isFalse(s.model.samlVerifyingDomain);
          assert.isNull(s.model.samlVerifyingDomainWorkspaceId);
          assert.isNull(s.model.savingComposerWorkspaceId);
          assert.deepStrictEqual(s.model.workspaceHydrationSeq, {});

          s.resolve(hydrateB, { workspace: wsB });
          s.resolve(keyCmd1, { apiKey: null, error: "stale", ok: false, secret: "" });
          s.resolve(verifyB, {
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
          s.send(AppMessage.SelectedWorkspace({ workspaceId: wsB.id }));
          s.loaded("persistedWorkspace", s.model.snapshot);
          s.resolve(
            AppNavigation.WorkspaceIndex.push({
              params: { workspace: wsB.slug },
            }),
            "navigated",
          );
          s.keepPending(hydrateB2);
          assert.isAbove(Object.keys(s.model.workspaceHydrationSeq).length, 0);
          s.send(AppMessage.OpenedModal({ modal: "createApiKey" }));
          s.send(AppMessage.ChangedNewApiKeyName({ name: "No WS key" }));
          s.send(AppMessage.CreatedApiKey());
          s.keepPending(keyCmd2);
          s.send(AppMessage.VerifiedSamlDomain());
          s.keepPending(verifyB);
          assert.isTrue(s.model.modalSubmitting);
          assert.isTrue(s.model.samlVerifyingDomain);

          s.send(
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
          s.loaded("persistedWorkspace", s.model.snapshot);
          s.resolve(AppNavigation.OnboardingWelcome.replace({}), "navigated");
          assert.isFalse(s.model.modalSubmitting);
          assert.isNull(s.model.submittingModalWorkspaceId);
          assert.isFalse(s.model.samlVerifyingDomain);
          assert.isNull(s.model.samlVerifyingDomainWorkspaceId);
          assert.isNull(s.model.savingComposerWorkspaceId);
          assert.deepStrictEqual(s.model.workspaceHydrationSeq, {});

          s.resolve(hydrateB2, { workspace: wsB });
          s.resolve(keyCmd2, { apiKey: null, error: "stale", ok: false, secret: "" });
          s.resolve(verifyB, {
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

        const s = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
        s.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        const seedSensitiveModal = () => {
          s.send(AppMessage.OpenedModal({ modal: "twoFactorSetup" }));
          s.send(AppMessage.ChangedBlueskyAppPassword({ value: "bsky-secret" }));
          s.send(AppMessage.ChangedDeleteAccountPassword({ value: "acct-secret" }));
          s.send(AppMessage.ChangedTwoFactorSetupCode({ value: "123456" }));
          s.send(
            AppMessage.RemoteMfaToggleCompleted({
              backupCodes: ["CODE-1", "CODE-2"],
              enabled: true,
              error: null,
              ok: true,
              pendingVerification: true,
              totpUri: "otpauth://totp/Peal:test?secret=ABCDEF",
            }),
          );
          s.send(AppMessage.ChangedTwoFactorSetupCode({ value: "123456" }));
          s.send(
            AppMessage.RemoteMfaVerifiedCompleted({
              error: "Invalid code",
              ok: false,
            }),
          );
          assert.equal(s.model.blueskyAppPassword, "bsky-secret");
          assert.equal(s.model.deleteAccountPassword, "acct-secret");
          assert.deepStrictEqual(s.model.pendingMfaBackupCodes, ["CODE-1", "CODE-2"]);
          assert.equal(s.model.pendingMfaTotpUri, "otpauth://totp/Peal:test?secret=ABCDEF");
          assert.equal(s.model.twoFactorSetupCode, "123456");
          assert.equal(s.model.twoFactorSetupError, "Invalid code");
        };

        seedSensitiveModal();
        s.send(AppMessage.ClosedOverlays());
        assert.equal(s.model.activeModal, "none");
        assert.equal(s.model.blueskyAppPassword, "");
        assert.equal(s.model.deleteAccountPassword, "");
        assert.deepStrictEqual(s.model.pendingMfaBackupCodes, []);
        assert.equal(s.model.pendingMfaTotpUri, "");
        assert.equal(s.model.twoFactorSetupCode, "");
        assert.isNull(s.model.twoFactorSetupError);

        seedSensitiveModal();
        s.send(AppMessage.PressedEscape());
        assert.equal(s.model.activeModal, "none");
        assert.equal(s.model.blueskyAppPassword, "");
        assert.equal(s.model.deleteAccountPassword, "");
        assert.deepStrictEqual(s.model.pendingMfaBackupCodes, []);
        assert.equal(s.model.pendingMfaTotpUri, "");
        assert.equal(s.model.twoFactorSetupCode, "");
        assert.isNull(s.model.twoFactorSetupError);
      }).pipe(Effect.scoped),
  );

  it.effect("closes a menu or the palette before the mobile drawer behind it", () =>
    Effect.gen(function* () {
      const wsA = makeInitialWorkspaceSnapshot().workspaces[0];
      assert.isDefined(wsA);

      const s = yield* Story.make(App, {
        route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
      }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
      s.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

      for (const close of [AppMessage.PressedEscape(), AppMessage.ClosedOverlays()]) {
        s.send(AppMessage.ToggledMobileMenu());
        s.send(AppMessage.ToggledWorkspaceMenu());
        s.send(close);
        assert.isFalse(s.model.workspaceMenuOpen);
        assert.isTrue(s.model.mobileMenuOpen);

        s.send(AppMessage.ToggledCommandPalette());
        s.send(close);
        assert.isFalse(s.model.commandPaletteOpen);
        assert.isTrue(s.model.mobileMenuOpen);

        s.send(close);
        assert.isFalse(s.model.mobileMenuOpen);
      }
    }).pipe(Effect.scoped),
  );

  it.effect(
    "forwards LinkedIn loginKind on workspace OAuth start, reconnect, Pages-only guard, and public connect",
    () =>
      Effect.gen(function* () {
        const ws = makeEmptyWorkspaceRecord({
          id: "ws_li_live",
          name: "Acme Studio",
          slug: "acme",
        });
        const wsWithLinkedIn = {
          ...ws,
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

        const s = yield* Story.make(App, {
          route: AppRoute.SettingsConnections({ params: { workspace: "acme" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/acme/settings/connections")));

        s.resolve(LoadBrowserSessionCommand.make({}), {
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
        s.loaded("persistedWorkspace", s.model.snapshot);

        // 1. On Pages-only server, requesting linkedinProfile is blocked cleanly (no 503 command)
        const toastsBefore = s.model.toasts.length;
        s.send(
          AppMessage.ConnectedClientPlatform({
            loginKind: "linkedinProfile",
            platform: "linkedin",
          }),
        );
        assert.equal(s.model.toasts.length, toastsBefore + 1);
        assert.equal(s.model.toasts.at(-1)?.tone, "warning");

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
        s.send(AppMessage.ConnectedClientPlatform({ platform: "linkedin" }));
        s.resolve(
          StartSocialOAuthCommand.make({
            loginKind: "linkedinPage",
            platform: "linkedin",
            returnTo: "https://app.peal.social/acme/settings/connections?connected=linkedin",
            workspaceId: wsWithLinkedIn.id,
          }),
          { error: null, ok: true },
        );
        s.resolve(hydrateCmd, { workspace: wsWithLinkedIn });

        // 3. Reconnecting a LinkedIn Company Page forwards its stored loginKind: "linkedinPage"
        s.send(AppMessage.ReconnectedConnection({ connectionId: "sa_li_page" }));
        s.resolve(
          StartSocialOAuthCommand.make({
            loginKind: "linkedinPage",
            platform: "linkedin",
            returnTo: "https://app.peal.social/acme/settings/connections?connected=linkedin",
            workspaceId: wsWithLinkedIn.id,
          }),
          { error: null, ok: true },
        );
        s.resolve(hydrateCmd, { workspace: wsWithLinkedIn });

        // 4. When both Profile & Pages are configured, reconnecting a LinkedIn Profile forwards "linkedinProfile"
        s.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: true,
            email: "alex@acme.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Alex Rivera",
            oauthProviders: bothLinkedInProviders,
            sessionEpoch: s.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "usr_alex",
            workspaces: [wsWithLinkedIn],
          }),
        );
        s.loaded("persistedWorkspace", s.model.snapshot);
        s.send(AppMessage.ReconnectedConnection({ connectionId: "sa_li_profile" }));
        s.resolve(
          StartSocialOAuthCommand.make({
            loginKind: "linkedinProfile",
            platform: "linkedin",
            returnTo: "https://app.peal.social/acme/settings/connections?connected=linkedin",
            workspaceId: wsWithLinkedIn.id,
          }),
          { error: null, ok: true },
        );
        s.resolve(hydrateCmd, { workspace: wsWithLinkedIn });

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
