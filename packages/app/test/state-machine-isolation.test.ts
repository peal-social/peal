import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Router } from "effect/ui";
import { Story } from "effect/ui/testing";
import { isApiOriginUrl } from "../src/api/PealBackendClient.ts";
import { App, AppMessage } from "../src/App.ts";
import { AppNavigation } from "../src/app/AppHelpers.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeEmptyWorkspaceRecord,
  makeEmptyWorkspaceSnapshot,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";

const makeTestAppLayer = (initialPath: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: initialPath }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer("user_test", "ws_northstar"),
  );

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

        // User starts typing a new API key + upload alt text in A, then switches to B.
        s.send(AppMessage.ChangedNewApiKeyName({ name: "Key for B" }));
        s.send(AppMessage.ChangedUploadAltText({ value: "Live B alt text" }));
        s.send(AppMessage.SelectedWorkspace({ workspaceId: wsB.id }));
        s.loaded("persistedWorkspace", s.model.snapshot);
        s.resolve(
          AppNavigation.Publish.push({
            params: { workspace: wsB.slug },
            search: { view: s.model.publishViewMode },
          }),
          "navigated",
        );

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
        assert.isNull(s.model.composerSavedNotice);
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

  it("validates API origin URLs strictly via URL.parse and rejects protocol-relative or prefix lookalikes", () => {
    const previousWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: {
          origin: "https://api.peal.social",
          protocol: "https:",
        },
      },
    });

    try {
      assert.isTrue(isApiOriginUrl("/api/media/upload"));
      assert.isTrue(isApiOriginUrl("https://api.peal.social/api/media/upload"));
      assert.isFalse(isApiOriginUrl("//evil.com/upload"));
      assert.isFalse(isApiOriginUrl("https://api.peal.social.evil.com/upload"));
      assert.isFalse(isApiOriginUrl("https://api.peal.social:8443/upload"));
      assert.isFalse(isApiOriginUrl("https://evil.com/upload"));
      assert.isFalse(isApiOriginUrl("not a url"));
    } finally {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: previousWindow,
      });
    }
  });
});
