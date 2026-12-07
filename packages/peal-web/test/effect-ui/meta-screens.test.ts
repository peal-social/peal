import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Option, Schema, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Component, Query, Router } from "effect/ui";
import { HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Toaster } from "effect/ui/kit";
import { TestHost } from "effect/ui/testing";
import { adAccountIdOf } from "peal-domain-ads/AdAccount/AdAccount.id";
import { ConnectionId } from "peal-domain-ads/AdAccount/Connection.id";
import { Currency } from "peal-domain-ads/Money";
import { NetworkAccountId } from "peal-domain-ads/Network";
import { TimeZone } from "peal-domain-ads/TimeZone";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  forgetAdSignInEffect,
  pendingAdWorkspaceEffect,
  rememberAdSignInEffect,
  signInErrorOf,
} from "#ads/sign-in.ts";
import {
  AdsUI,
  InboxUI,
  PublishingUI,
  SocialAccountsUI,
  UploadMediaFileCommand,
} from "#api/domain-ui.ts";
import { RouteRefused } from "#api/server-route.ts";
import { CurrentCalendarDayQuery, ShowToastCommand } from "#app-context.ts";
import { AuthCommandsLayer } from "#auth/commands.ts";
import { AuthService } from "#auth/service.ts";
import { StartAdSignInCommand } from "#browser/storage-commands.ts";
import { BrowserStorage, makeMemoryBrowserStorage } from "#browser/storage.ts";
import { connectPath, EndedSchema } from "#channels/connect-api.ts";
import { AdsPage } from "#pages/ads.ts";
import { LoginPage } from "#pages/auth.ts";
import { ChannelsPage } from "#pages/channels.ts";
import { InboxPage } from "#pages/inbox.ts";
import { PostComposerPage } from "#pages/posts.ts";
import { MessagesSettingsPage } from "#pages/settings/messaging-ai.ts";
import { AppRoute } from "#routes.ts";

const wsId = WorkspaceId.make("ws_1f7abae8d4fc420e99c99744895f3b10");
const fbAccountId = SocialAccountId.make("sa_00000000000000000000000000000001");
const igAccountId = SocialAccountId.make("sa_00000000000000000000000000000002");

const sampleRosterLayer = SocialAccountsUI.Roster.toLayer(
  Effect.succeed(() =>
    Stream.make({
      cursor: 1,
      state: Option.some({
        accounts: {
          [fbAccountId]: {
            avatarUrl: null,
            connectedAt: null,
            displayName: "Peal Social",
            handle: "pealsocial",
            label: null,
            login: null,
            platform: "facebook" as const,
            reconnectNeeded: false,
            status: "active" as const,
            tokenExpiresAt: null,
            tokenRenews: true,
          },
          [igAccountId]: {
            avatarUrl: null,
            connectedAt: null,
            displayName: "@peal.social",
            handle: "@peal.social",
            label: null,
            login: "facebookLogin" as const,
            platform: "instagram" as const,
            reconnectNeeded: false,
            status: "active" as const,
            tokenExpiresAt: null,
            tokenRenews: true,
          },
        },
      }),
    } as never),
  ),
);

const unexpectedCommand = () => Effect.die(new Error("unexpected command call in render test"));

const noopSocialAccountCommands = Layer.mergeAll(
  SocialAccountsUI.DisableAccount.toLayer(Effect.succeed(unexpectedCommand)),
  SocialAccountsUI.DisconnectAccount.toLayer(Effect.succeed(unexpectedCommand)),
  SocialAccountsUI.EnableAccount.toLayer(Effect.succeed(unexpectedCommand)),
  SocialAccountsUI.RenameAccount.toLayer(Effect.succeed(unexpectedCommand)),
);

const noopMessagesSettingsCommands = Layer.mergeAll(
  InboxUI.AllowApplication.toLayer(Effect.succeed(unexpectedCommand)),
  InboxUI.DisallowApplication.toLayer(Effect.succeed(unexpectedCommand)),
  InboxUI.TurnOffMessages.toLayer(Effect.succeed(unexpectedCommand)),
  InboxUI.TurnOnMessages.toLayer(Effect.succeed(unexpectedCommand)),
);

const noopInboxDetailLayers = Layer.mergeAll(
  InboxUI.Abilities.toLayer(
    Effect.succeed(({ input }) =>
      Effect.succeed({
        automations: "available" as const,
        delete: "available" as const,
        hide: "available" as const,
        messages: "available" as const,
        platform: "facebook" as const,
        privateReply: "available" as const,
        reply: "available" as const,
        socialAccountId: input.socialAccountId,
      }),
    ),
  ),
  InboxUI.ArchiveComment.toLayer(Effect.succeed(unexpectedCommand)),
  InboxUI.ArchiveReview.toLayer(Effect.succeed(unexpectedCommand)),
  InboxUI.ConfirmMessage.toLayer(Effect.succeed(unexpectedCommand)),
  InboxUI.ConfirmReply.toLayer(Effect.succeed(unexpectedCommand)),
  InboxUI.MarkConversationRead.toLayer(Effect.succeed(unexpectedCommand)),
  InboxUI.ModerateComment.toLayer(Effect.succeed(unexpectedCommand)),
  InboxUI.OpenComment.toLayer(Effect.succeed(unexpectedCommand)),
  InboxUI.OpenReview.toLayer(Effect.succeed(unexpectedCommand)),
  InboxUI.ReplyToComment.toLayer(Effect.succeed(unexpectedCommand)),
  InboxUI.ReplyToReview.toLayer(Effect.succeed(unexpectedCommand)),
  InboxUI.SendMessage.toLayer(Effect.succeed(unexpectedCommand)),
  InboxUI.WithdrawReviewReply.toLayer(Effect.succeed(unexpectedCommand)),
  InboxUI.Comments.toLayer(
    Effect.succeed(() => Effect.succeed({ cursor: null, entries: [] } as never)),
  ),
  InboxUI.Messages.toLayer(
    Effect.succeed(() => Effect.succeed({ cursor: null, entries: [] } as never)),
  ),
  InboxUI.Handling.toLayer(Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() }))),
  InboxUI.Outbox.toLayer(Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() }))),
);

const noopAdsCommands = Layer.mergeAll(
  AdsUI.DisconnectAdAccount.toLayer(Effect.succeed(unexpectedCommand)),
  AdsUI.StopBoost.toLayer(Effect.succeed(unexpectedCommand)),
  CurrentCalendarDayQuery.layer,
  StartAdSignInCommand.layer.pipe(Layer.provide(BrowserStorage.memoryLayer)),
);

const noopComposerLayers = Layer.mergeAll(
  PublishingUI.CreatePost.toLayer(Effect.succeed(unexpectedCommand)),
  PublishingUI.SendPost.toLayer(Effect.succeed(unexpectedCommand)),
  UploadMediaFileCommand.toLayer(Effect.succeed(unexpectedCommand)),
  Router.static({ routes: AppRoute, url: `/${wsId}/posts/new` }),
);

describe("Route search params and connect helpers", () => {
  it("parses reconnect, inbox view, and callback query params", () => {
    const reconnect = AppRoute.resolve(`/${wsId}/channels/new/facebook?reconnect=${fbAccountId}`);

    assert.strictEqual(Option.isSome(reconnect), true);

    if (Option.isSome(reconnect) && reconnect.value.route._tag === "WorkspaceChannelsNewPlatform") {
      assert.strictEqual(reconnect.value.route.params.platform, "facebook");
      assert.strictEqual(reconnect.value.route.search.reconnect, fbAccountId);
    }

    const messages = AppRoute.resolve(`/${wsId}/inbox?view=messages`);

    assert.strictEqual(Option.isSome(messages), true);

    if (Option.isSome(messages) && messages.value.route._tag === "WorkspaceInbox") {
      assert.strictEqual(messages.value.route.search.view, "messages");
    }

    const callback = AppRoute.resolve(
      "/connect/facebook/callback?code=abc&state=xyz&iss=https%3A%2F%2Fbsky.social",
    );

    assert.strictEqual(Option.isSome(callback), true);

    if (Option.isSome(callback) && callback.value.route._tag === "ConnectPlatformCallback") {
      assert.strictEqual(callback.value.route.search.code, "abc");
      assert.strictEqual(callback.value.route.search.state, "xyz");
      assert.strictEqual(callback.value.route.search.iss, "https://bsky.social");
    }
  });

  it("builds /api/v1/social-accounts/connect paths and decodes Ended payloads", () => {
    assert.strictEqual(connectPath("facebook"), "/api/v1/social-accounts/connect/facebook");
    assert.strictEqual(
      connectPath("instagram", "/callback"),
      "/api/v1/social-accounts/connect/instagram/callback",
    );
    assert.strictEqual(
      connectPath("facebook", "/accounts"),
      "/api/v1/social-accounts/connect/facebook/accounts",
    );

    const decoded = Schema.decodeSync(EndedSchema)({
      _tag: "Choose",
      expiresAt: "2026-12-04T12:00:00Z",
      options: [
        {
          displayName: "Peal Social",
          handle: "pealsocial",
          platformAccountId: "page_1",
        },
      ],
      selection: "sel_123",
    });

    assert.strictEqual(decoded._tag, "Choose");
  });

  it.effect("tracks pending ad sign-ins per network and maps refusals", () =>
    Effect.gen(function* () {
      const mem = makeMemoryBrowserStorage();

      yield* Effect.gen(function* () {
        yield* forgetAdSignInEffect;
        assert.strictEqual(yield* pendingAdWorkspaceEffect("meta"), null);

        yield* rememberAdSignInEffect({ network: "meta", workspaceId: wsId });
        assert.strictEqual(yield* pendingAdWorkspaceEffect("meta"), wsId);
        assert.strictEqual(yield* pendingAdWorkspaceEffect("google"), null);

        yield* forgetAdSignInEffect;
        assert.strictEqual(yield* pendingAdWorkspaceEffect("meta"), null);
      }).pipe(Effect.provide(mem.layer));

      const refused = RouteRefused.make({ kind: "SignInFailed", reason: "refused" });
      const missingPermission = RouteRefused.make({ kind: "MissingPermission" });
      const boostsRunning = RouteRefused.make({ kind: "BoostsRunning" });

      assert.deepStrictEqual(signInErrorOf(refused), { key: "signInFailed", reason: "denied" });
      assert.deepStrictEqual(signInErrorOf(missingPermission), { key: "forbidden" });
      assert.deepStrictEqual(signInErrorOf(boostsRunning), { key: "boostsRunning" });
    }),
  );
});

describe("Effect UI Meta App Review screens", () => {
  it("renders ChannelsPage with channel display names and reconnect links", async () => {
    const rendered = await HtmlServer.renderToHtml(ChannelsPage, {
      locale: "en",
      workspaceId: wsId,
    }).pipe(
      Effect.provide(
        Layer.mergeAll(sampleRosterLayer, noopSocialAccountCommands).pipe(
          Layer.provideMerge(Query.layer()),
        ),
      ),
      Effect.runPromise,
    );

    assert.include(rendered.html, "Peal Social");
    assert.include(rendered.html, "Reconnect Peal Social on Facebook");
    assert.include(rendered.html, `/${wsId}/channels/new/facebook?reconnect=${fbAccountId}`);
  });

  it("renders MessagesSettingsPage with per-channel switches and reconnect prompt when scope is missing", async () => {
    const abilitiesLayer = InboxUI.Abilities.toLayer(
      Effect.succeed(({ input }) =>
        Effect.succeed({
          automations: "available" as const,
          delete: "available" as const,
          hide: "available" as const,
          messages:
            input.socialAccountId === igAccountId ? ("reconnect" as const) : ("available" as const),
          platform:
            input.socialAccountId === igAccountId ? ("instagram" as const) : ("facebook" as const),
          privateReply: "available" as const,
          reply: "available" as const,
          socialAccountId: input.socialAccountId,
        }),
      ),
    );

    const messagingLayer = InboxUI.Messaging.toLayer(
      Effect.succeed(() =>
        Stream.make({
          cursor: 1,
          state: Option.some({ _tag: "Off" as const, workspaceId: wsId }),
        } as never),
      ),
    );

    const applicationsLayer = InboxUI.Applications.toLayer(
      Effect.succeed(() =>
        Stream.make({
          cursor: 1,
          state: Option.some({ applications: [] }),
        } as never),
      ),
    );

    const rendered = await HtmlServer.renderToHtml(MessagesSettingsPage, {
      locale: "en",
      workspaceId: wsId,
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          sampleRosterLayer,
          abilitiesLayer,
          messagingLayer,
          applicationsLayer,
          noopMessagesSettingsCommands,
        ).pipe(Layer.provideMerge(Query.layer())),
      ),
      Effect.runPromise,
    );

    assert.include(rendered.html, 'aria-label="Peal Social on Facebook"');
    assert.include(rendered.html, "Meta asks the account to allow Peal its direct messages first.");
    assert.include(rendered.html, `/${wsId}/channels/new/instagram?reconnect=${igAccountId}`);
  });

  it("renders InboxPage with resolved channel labels and messages tab from initialView", async () => {
    const now = DateTime.makeUnsafe(Date.UTC(2026, 11, 4, 10, 0, 0));
    const threadId = ThreadId.make("thr_00000000000000000000000000000001");
    const convId = ConversationId.make("cnv_00000000000000000000000000000001");

    const inboxLayers = Layer.mergeAll(
      sampleRosterLayer,
      noopInboxDetailLayers,
      InboxUI.Threads.toLayer(
        Effect.succeed(() =>
          Effect.succeed({
            cursor: null,
            entries: [
              {
                adId: null,
                comments: 2,
                isAd: false,
                lastCommentAt: now,
                openComments: 1,
                platform: "facebook" as const,
                platformPostId: "post_fb_1",
                postId: PostId.make("post_000000000000000000000000000001"),
                publishedAt: now,
                socialAccountId: fbAccountId,
                status: "reading" as const,
                threadId,
                unanswered: 1,
              },
            ],
          } as never),
        ),
      ),
      InboxUI.Conversations.toLayer(
        Effect.succeed(() =>
          Effect.succeed({
            cursor: null,
            entries: [
              {
                conversationId: convId,
                lastFromOthersAt: now,
                lastMessageAt: now,
                participants: [{ displayName: "Ada Lovelace", handle: "ada", platformId: "p_1" }],
                platform: "facebook" as const,
                readAt: null,
                request: false,
                socialAccountId: fbAccountId,
                unread: true,
              },
            ],
          } as never),
        ),
      ),
      InboxUI.Reviews.toLayer(
        Effect.succeed(() => Effect.succeed({ cursor: null, entries: [] } as never)),
      ),
    ).pipe(Layer.provideMerge(Query.layer()));

    const commentsView = await HtmlServer.renderToHtml(InboxPage, {
      activeId: null,
      activeKind: "none",
      initialView: null,
      locale: "en",
      workspaceId: wsId,
    }).pipe(Effect.provide(inboxLayers), Effect.runPromise);

    assert.include(commentsView.html, "Comments under the post on Peal Social on Facebook");
    assert.include(commentsView.html, "1 waiting of 2");
    assert.notInclude(commentsView.html, "A disconnected channel");

    const messagesView = await HtmlServer.renderToHtml(InboxPage, {
      activeId: null,
      activeKind: "none",
      initialView: "messages",
      locale: "en",
      workspaceId: wsId,
    }).pipe(Effect.provide(inboxLayers), Effect.runPromise);

    assert.include(messagesView.html, "With Ada Lovelace");
    assert.include(messagesView.html, "Unread");
  });

  it("renders AdsPage with Meta connect button, account currency, Campaigns, and Daily spend", async () => {
    const networkAccountId = NetworkAccountId.make("meta:1234567890");
    const adAccountId = adAccountIdOf(wsId, networkAccountId);

    const adsLayers = Layer.mergeAll(
      noopAdsCommands,
      AdsUI.Networks.toLayer(
        Effect.succeed(() =>
          Effect.succeed([
            { mode: "read" as const, network: "meta" as const, spends: true },
            { mode: "read" as const, network: "google" as const, spends: false },
          ]),
        ),
      ),
      AdsUI.Accounts.toLayer(
        Effect.succeed(() =>
          Effect.succeed({
            cursor: null,
            entries: [
              {
                adAccountId,
                amountSpent: 12500,
                connected: true,
                connectionId: ConnectionId.make("adc_000000000000000000000000000001"),
                currency: Currency.make("EUR"),
                name: "Peal Sandbox Ads",
                networkAccountId,
                readAt: null,
                spendCap: 50000,
                status: "active" as const,
                timeZone: TimeZone.make("Europe/Paris"),
                workspaceId: wsId,
              },
            ],
          } as never),
        ),
      ),
      AdsUI.Boosts.toLayer(
        Effect.succeed(() => Effect.succeed({ cursor: null, entries: [] } as never)),
      ),
      AdsUI.Campaigns.toLayer(
        Effect.succeed(() =>
          Effect.succeed({
            cursor: null,
            entries: [{ campaignId: "cmp_1", name: "Launch Awareness", status: "active" as const }],
          } as never),
        ),
      ),
      AdsUI.CampaignInsights.toLayer(
        Effect.succeed(() =>
          Effect.succeed({
            campaigns: [
              {
                campaignId: "cmp_1",
                clicks: 42,
                impressions: 1200,
                name: "Launch Awareness",
                results: 5,
                spend: 1500,
                status: "active" as const,
              },
            ],
            currency: Currency.make("EUR"),
          }),
        ),
      ),
      AdsUI.AccountInsights.toLayer(
        Effect.succeed(() =>
          Effect.succeed({
            currency: Currency.make("EUR"),
            days: [{ clicks: 42, day: "2026-12-03", impressions: 1200, results: 5, spend: 1500 }],
            totals: { clicks: 42, impressions: 1200, results: 5, spend: 1500 },
          }),
        ),
      ),
    ).pipe(Layer.provideMerge(Query.layer()));

    const rendered = await HtmlServer.renderToHtml(AdsPage, {
      locale: "en",
      workspaceId: wsId,
    }).pipe(Effect.provide(adsLayers), Effect.runPromise);

    assert.include(rendered.html, "Connect an ad account on Meta");
    assert.include(rendered.html, "Peal Sandbox Ads");
    assert.include(rendered.html, "Currency");
    assert.include(rendered.html, "EUR");
    assert.include(rendered.html, "Campaigns");
    assert.include(rendered.html, "Launch Awareness");
    assert.include(rendered.html, "Daily spend");
  });

  it("renders PostComposerPage with media upload input and channel checkboxes", async () => {
    const Composer = Component.provide(
      PostComposerPage,
      Layer.provideMerge(ShowToastCommand.layer, Toaster.layer),
    );
    const rendered = await HtmlServer.renderToHtml(Composer, {
      locale: "en",
      workspaceId: wsId,
    }).pipe(
      Effect.provide(
        Layer.mergeAll(sampleRosterLayer, noopComposerLayers).pipe(
          Layer.provideMerge(Query.layer()),
        ),
      ),
      Effect.runPromise,
    );

    assert.include(rendered.html, 'type="file"');
    assert.include(rendered.html, "pealsocial");
    assert.include(rendered.html, "Publish now");
  });

  it("drives LoginPage email/password interactively with HtmlPlay", async () => {
    await Effect.gen(function* () {
      const play = yield* HtmlPlay.make(LoginPage, {
        initialError: null,
        locale: "en",
        next: null,
      });

      yield* play.type(HtmlLocator.label("Email"), "ada@peal.social");
      yield* play.expect(HtmlLocator.label("Email")).toHaveValue("ada@peal.social");
    }).pipe(
      Effect.provide(
        Layer.merge(
          TestHost.layer(),
          AuthCommandsLayer.pipe(
            Layer.provide(
              Layer.mergeAll(
                AuthService.testLayer(),
                BrowserStorage.memoryLayer,
                FetchHttpClient.layer,
              ),
            ),
          ),
        ),
      ),
      Effect.scoped,
      Effect.runPromise,
    );
  });
});
