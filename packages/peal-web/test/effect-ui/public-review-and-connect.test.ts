import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Redacted, Ref } from "effect";
import { Component, Query, Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { LinkId } from "peal-domain-publishing/Review/Link.id";
import { ThreadId } from "peal-domain-publishing/Review/Thread.id";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { ReviewVisitorUI } from "#api/domain-ui.ts";
import { NewEntitySuffix } from "#api/entity-ids.ts";
import { ReadRouterHashCommand } from "#browser/router-commands.ts";
import {
  CompletePlatformCallbackCommand,
  RememberConnectLinkCommand,
  SubmitPlatformChoiceCommand,
} from "#browser/storage-commands.ts";
import { BrowserStorage } from "#browser/storage.ts";
import { rememberLinkEffect } from "#connect-link/pending-link.ts";
import { PlatformConnectCallbackPage } from "#pages/connect-callback.ts";
import { ConnectLinkPage, ReviewPage } from "#pages/public.ts";
import { AppRoute } from "#routes.ts";

const makeMemoryStorage = (): { readonly layer: Layer.Layer<BrowserStorage> } => {
  const makeArea = () => {
    const store = new Map<string, string>();

    return {
      clear: Effect.sync(() => {
        store.clear();
      }),
      clearPrefix: (prefix: string) =>
        Effect.sync(() => {
          for (const key of store.keys()) {
            if (key.startsWith(prefix)) {
              store.delete(key);
            }
          }
        }),
      get: (key: string) => Effect.sync(() => store.get(key)),
      keys: Effect.sync(() => [...store.keys()]),
      remove: (key: string) =>
        Effect.sync(() => {
          store.delete(key);
        }),
      set: (key: string, value: string) =>
        Effect.sync(() => {
          store.set(key, value);
        }),
      size: Effect.sync(() => store.size),
    };
  };

  return {
    layer: Layer.succeed(BrowserStorage, {
      local: makeArea(),
      session: makeArea(),
    }),
  };
};

const fakeReceipt = { stream: "test", version: 1 } as const;
const unexpected = () => Effect.die(new Error("unexpected command call in test"));

describe("ReviewPage & ReviewVisitView", () => {
  it("renders per-channel previews via visitedPreviewOf, detects stale quotes via stillSays, and submits anchored comments", async () => {
    await Effect.gen(function* () {
      const linkId = LinkId.make("a".repeat(64));
      const postId = PostId.make("pst_000000000000000000000000000001");
      const channelId = SocialAccountId.make("sa_00000000000000000000000000000001");
      const threadId = ThreadId.make("thr_000000000000000000000000000001");
      const assetId = MediaAssetId.make("00000000-0000-7000-8000-000000000042");
      const now = DateTime.makeUnsafe("2026-06-15T10:00:00Z");

      const comments = yield* Ref.make<
        readonly {
          readonly anchor: unknown;
          readonly text: string;
          readonly threadId: string;
        }[]
      >([]);

      const layer = Layer.mergeAll(
        ReviewVisitorUI.Visit.toLayer(
          Effect.succeed(() =>
            Effect.succeed({
              access: "comment" as const,
              accounts: [
                {
                  name: "Peal Newsroom",
                  options: null,
                  platform: "bluesky" as const,
                  socialAccountId: channelId,
                },
              ],
              addressDigest: "digest_synthetic",
              approval: null,
              content: {
                parts: [
                  {
                    altTexts: [{ assetId, text: "Launch banner preview" }],
                    delaySeconds: 0,
                    media: [assetId],
                    text: "Shipping our new release today!",
                  },
                  {
                    delaySeconds: 300,
                    media: [],
                    text: "Read the changelog for details.",
                  },
                ],
              },
              expiresAt: DateTime.makeUnsafe("2026-06-22T10:00:00Z"),
              postId,
              schedule: null,
              socialAccountIds: [channelId],
              status: "Draft" as const,
              threads: [
                {
                  anchor: {
                    selection: { quote: "old draft wording", start: 0 },
                    socialAccountId: channelId,
                  },
                  comments: [
                    {
                      at: now,
                      author: { _tag: "Visitor" as const, name: "Camille" },
                      text: "Looks sharper now.",
                    },
                  ],
                  resolved: true,
                  threadId,
                },
              ],
              window: "2026-06-15T10:00",
            }),
          ),
        ),
        ReviewVisitorUI.AddVisitorComment.toLayer(
          Effect.succeed(({ input }) =>
            Ref.update(comments, (all) => [
              ...all,
              { anchor: input.anchor, text: input.text, threadId: input.threadId },
            ]).pipe(
              Effect.as({
                commandId: "cmd_comment",
                commits: [fakeReceipt],
                receipt: fakeReceipt,
                reply: { comments: 1 },
              }),
            ),
          ),
        ),
        ReviewVisitorUI.DecideThroughLink.toLayer(Effect.succeed(unexpected)),
        Layer.succeed(NewEntitySuffix, Effect.succeed("synthetic_0001")),
        ReadRouterHashCommand.layer.pipe(
          Layer.provide(Router.static({ routes: AppRoute, url: "/review" })),
        ),
      ).pipe(Layer.provideMerge(Query.layer()));

      const play = yield* HtmlPlay.make(Component.provide(ReviewPage, layer), {
        initialLinkId: linkId,
        locale: "en",
      });

      // Channel preview + follow-up part + media alt text
      yield* play.expect(Locator.text("Peal Newsroom")).toExist();
      yield* play.expect(Locator.text("Shipping our new release today!")).toExist();
      yield* play.expect(Locator.text("Read the changelog for details.")).toExist();
      yield* play.expect(Locator.text("Alt text: Launch banner preview")).toExist();

      // Thread shows stale-quote notice from stillSays + resolved badge
      yield* play
        .expect(Locator.text("About these words, which the text on Peal Newsroom no longer says:"))
        .toExist();
      yield* play.expect(Locator.text("Resolved")).toExist();

      // Reply into the existing thread without allocating a new thread id
      yield* play.click(HtmlLocator.role("button", { name: "Answer" }));
      yield* play.type(HtmlLocator.label("Your name"), "Alex");
      yield* play.type(HtmlLocator.label("Your answer"), "Ready to ship!");
      yield* play.click(Locator.attr("type", "submit"));

      const submitted = yield* Ref.get(comments);

      assert.strictEqual(submitted.length, 1);
      assert.strictEqual(submitted[0]?.threadId, threadId);
      assert.strictEqual(submitted[0]?.anchor, null);
      assert.strictEqual(submitted[0]?.text, "Ready to ship!");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("shows the missing-token message and localized review page title when opened without a #token fragment", async () => {
    await Effect.gen(function* () {
      const layer = Layer.mergeAll(
        ReviewVisitorUI.Visit.toLayer(Effect.succeed(unexpected)),
        ReviewVisitorUI.AddVisitorComment.toLayer(Effect.succeed(unexpected)),
        ReviewVisitorUI.DecideThroughLink.toLayer(Effect.succeed(unexpected)),
        Layer.succeed(NewEntitySuffix, Effect.succeed("synthetic_0001")),
        ReadRouterHashCommand.layer.pipe(
          Layer.provide(Router.static({ routes: AppRoute, url: "/review" })),
        ),
      ).pipe(Layer.provideMerge(Query.layer()));

      const enPlay = yield* HtmlPlay.make(Component.provide(ReviewPage, layer), {
        initialLinkId: null,
        locale: "en",
      });

      yield* enPlay.expect(Locator.text("Review a post")).toExist();
      yield* enPlay.expect(Locator.text("This link is incomplete")).toExist();
      yield* enPlay
        .expect(
          Locator.text(
            "Open the whole link you were sent: its end, after the # sign, is what opens the post.",
          ),
        )
        .toExist();
      yield* enPlay
        .expect(
          Locator.text(
            "What each channel will receive. This is not how the platform will lay it out.",
          ),
        )
        .toBeAbsent();

      const frPlay = yield* HtmlPlay.make(Component.provide(ReviewPage, layer), {
        initialLinkId: null,
        locale: "fr",
      });

      yield* frPlay.expect(Locator.text("Relire une publication")).toExist();
      yield* frPlay.expect(Locator.text("Ce lien est incomplet")).toExist();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });
});

describe("PlatformConnectCallbackPage hosted connect-link frame", () => {
  it("uses pendingLinkEffect and hosted frame to hide workspace links on hosted connect-link failure", async () => {
    await Effect.gen(function* () {
      const mem = makeMemoryStorage();

      // Seed a pending connect link with partner branding before callback runs
      yield* rememberLinkEffect({
        brand: {
          accentColor: "#1D4ED8",
          logoUrl: "https://cdn.example.com/acme-embed.svg",
          name: "Acme Embed",
        },
        platform: "linkedin",
        token: "link_tok_synthetic",
      }).pipe(Effect.provide(mem.layer));

      const routerLayer = Router.static({
        routes: AppRoute,
        url: "/connect/linkedin/callback",
      });

      const layer = Layer.mergeAll(
        CompletePlatformCallbackCommand.layer,
        RememberConnectLinkCommand.layer,
        SubmitPlatformChoiceCommand.layer,
        routerLayer,
      ).pipe(Layer.provide(mem.layer));

      const play = yield* HtmlPlay.make(Component.provide(PlatformConnectCallbackPage, layer), {
        code: null,
        error: null,
        iss: null,
        locale: "en",
        platform: "linkedin",
        state: null,
      });

      // Hosted error title shown, partner logo rendered, and internal workspace/Peal links omitted
      yield* play.expect(Locator.text("The account was not connected")).toExist();
      yield* play
        .expect(HtmlLocator.role("link", { name: "Back to your workspaces" }))
        .toBeAbsent();
      yield* play.expect(HtmlLocator.role("link", { name: "Peal" })).toBeAbsent();
      yield* play.expect(HtmlLocator.role("img", { name: "Acme Embed" })).toExist();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("ConnectLinkPage renders partner branding, switches platforms, and progresses multi-platform secret connect", async () => {
    await Effect.gen(function* () {
      const originalFetch = globalThis.fetch;
      const originalLocation = globalThis.location;
      const secretBodies: Array<unknown> = [];

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          Object.defineProperty(globalThis, "location", {
            configurable: true,
            value: { origin: "http://app.test" },
          });
          globalThis.fetch = (async (input, init) => {
            const url =
              typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

            if (url.endsWith("/api/connect-links/hosted")) {
              return Response.json({
                connect: [
                  { logins: [], platform: "bluesky", server: false, signIn: "secret" },
                  { logins: [], platform: "discord", server: false, signIn: "secret" },
                ],
                partner: {
                  accentColor: "#1D4ED8",
                  logoUrl: "https://cdn.example.com/acme-embed.svg",
                  name: "Acme Embed",
                },
                platforms: ["bluesky", "discord", "linkedin"],
                reconnecting: false,
                returnUrl: "https://app.example.com/channels/done",
                status: "open",
                waiting: ["bluesky", "discord"],
                workspaceName: "Customer Bakery",
              });
            }

            if (url.endsWith("/api/connect-links/secret")) {
              const bodyText = typeof init?.body === "string" ? init.body : "{}";
              secretBodies.push(JSON.parse(bodyText));

              return Response.json({
                accounts: [{ handle: "bakery.bsky.social" }],
                handles: ["bakery.bsky.social"],
              });
            }

            return new Response("not mocked", { status: 404 });
          }) as typeof fetch;
        }),
        () =>
          Effect.sync(() => {
            globalThis.fetch = originalFetch;
            Object.defineProperty(globalThis, "location", {
              configurable: true,
              value: originalLocation,
            });
          }),
      );

      const layers = Layer.mergeAll(
        TestHost.layer(),
        ReadRouterHashCommand.toLayer(Effect.succeed(() => Effect.succeed(""))),
        RememberConnectLinkCommand.toLayer(Effect.succeed(() => Effect.void)),
      );

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ConnectLinkPage, {
          locale: "en",
          token: Redacted.make("hosted_link_secret_token"),
        });

        // Partner logo rendered, Peal home link hidden, multi-platform heading + LinkedIn already connected
        yield* play.expect(HtmlLocator.role("img", { name: "Acme Embed" })).toExist();
        yield* play.expect(HtmlLocator.role("link", { name: "Peal" })).toBeAbsent();
        yield* play.expect(Locator.text("Connect your accounts")).toExist();
        yield* play.expect(Locator.text("Connected")).toExist();
        yield* play.expect(HtmlLocator.role("link", { name: "Back to Acme Embed" })).toExist();

        // Switch to Discord: no handle input required, only webhook URL secret
        yield* play.click(HtmlLocator.role("button", { name: "Discord" }));
        yield* play.expect(HtmlLocator.label("Your Bluesky handle")).toBeAbsent();
        yield* play.expect(HtmlLocator.label("Webhook address")).toExist();

        // Switch back to Bluesky, submit handle + app password -> progresses to Discord (still waiting)
        yield* play.click(HtmlLocator.role("button", { name: "Bluesky" }));
        yield* play.type(HtmlLocator.label("Your Bluesky handle"), "bakery.bsky.social");
        yield* play.type(HtmlLocator.label("App password"), "app-pass-syn-1234");
        yield* play.submit(Locator.tag("form"));

        yield* play
          .expect(Locator.text("bakery.bsky.social is connected. Discord is left to connect."))
          .toExist();
        assert.strictEqual(secretBodies.length, 1);

        // Now submit Discord webhook secret (no handle) -> completes link, shows returning message and status=connected return link
        yield* play.type(
          HtmlLocator.label("Webhook address"),
          "https://discord.com/api/webhooks/123456/synthetic_token",
        );
        yield* play.submit(Locator.tag("form"));

        yield* play.expect(Locator.text("Taking you back…")).toExist();
        yield* play.expect(HtmlLocator.role("link", { name: "Back to Acme Embed" })).toExist();
        assert.strictEqual(secretBodies.length, 2);
      }).pipe(Effect.provide(layers));
    }).pipe(Effect.scoped, Effect.runPromise);
  });
});
