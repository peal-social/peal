import { expect, it } from "@effect/vitest";
import { ConnectAdAccount, ConnectSocialAccount, PealApi } from "@peal/domain";
import { AdAccountId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";
import { TokenVault } from "../src/auth/TokenVault.ts";
import { makePealWorkersLive } from "../src/workers/WorkerSupervisor.ts";
import { jsonReply, makeConnectionHarness, seedConnectionWorkspace } from "./connection-harness.ts";

const SLOW_WORKSPACES = 12;
const THIRTY_MINUTES = 30 * 60;

/** Connects a Bluesky account whose session is due for a refresh. */
const seedBlueskyWorkspace = (name: string, serviceUrl: string) =>
  Effect.gen(function* () {
    const workspaceId = WorkspaceId.make(`ws_${name}`);
    const socialAccountId = SocialAccountId.make(`soc_${name}`);
    const externalAccountId = `did:plc:${name}`;
    const headers = Headers.fromInput({ authorization: `Bearer ${name}_owner` });
    const expiresAtMs = (yield* Clock.currentTimeMillis) + 20 * 60_000;
    const peal = yield* PealApi.Client;
    const vault = yield* TokenVault;

    yield* seedConnectionWorkspace({ prefix: name, workspaceId });
    yield* peal.ConnectSocialAccount(
      new ConnectSocialAccount({
        displayName: name,
        externalAccountId,
        handle: `@${name}.example`,
        loginKind: null,
        platform: "bluesky",
        socialAccountId,
        tokenExpiresAt: DateTime.makeUnsafe(expiresAtMs),
        vaultRef: `vault:${name}`,
        workspaceId,
      }),
      { headers },
    );
    yield* vault.storeSocialCredential({
      accountRefId: socialAccountId,
      credentials: {
        accessToken: Redacted.make("jwt"),
        externalAccountId,
        handle: `@${name}.example`,
        serviceUrl,
      },
      expiresAtMs,
      platform: "bluesky",
      refreshToken: Redacted.make("refresh_jwt"),
      scopes: "atproto.app-password",
      workspaceId,
      xAnalyticsOptIn: false,
    });

    return { headers, workspaceId };
  });

const seedMetaAdAccount = (input: {
  readonly headers: Headers.Headers;
  readonly workspaceId: WorkspaceId;
}) =>
  Effect.gen(function* () {
    const peal = yield* PealApi.Client;
    const vault = yield* TokenVault;
    const adAccountId = AdAccountId.make("ad_customer");

    yield* peal.ConnectAdAccount(
      new ConnectAdAccount({
        adAccountId,
        currency: "USD",
        defaultAttributionWindow: "7d_click",
        displayName: "Customer Ads",
        externalAccountId: "act_4242",
        network: "meta",
        vaultRef: "vault:ad_customer",
        workspaceId: input.workspaceId,
      }),
      { headers: input.headers },
    );
    yield* vault.storeAdCredential({
      accountRefId: adAccountId,
      credentials: {
        accessToken: Redacted.make("meta_ads_token"),
        currency: "USD",
        externalAccountId: "act_4242",
      },
      expiresAtMs: null,
      network: "meta",
      refreshToken: null,
      workspaceId: input.workspaceId,
    });
  });

it.effect(
  "slow Bluesky servers of other workspaces delay neither stats, ad spend nor token refreshes",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        let elapsedSeconds = 0;
        const seenAt = new Map<string, number[]>();
        const { runtime, sharedLayer } = yield* makeConnectionHarness({
          config: { billingEnabled: false },
          onOutbound: (request) => {
            const { hostname, pathname } = new URL(request.url);
            if (hostname.startsWith("slow")) {
              return Effect.sleep("14 seconds").pipe(
                Effect.as({ body: "{}", headers: { "retry-after": "60" }, status: 429 }),
              );
            }
            const kind = pathname.split("/").at(-1) ?? "";
            const key = `${hostname} ${kind}`;
            seenAt.set(key, [...(seenAt.get(key) ?? []), elapsedSeconds]);

            if (hostname === "graph.facebook.com") {
              return jsonReply({ data: [] });
            }

            // Include a recent post so the active account is polled again at 30 minutes.
            return Clock.currentTimeMillis.pipe(
              Effect.map((nowMs) =>
                jsonReply({
                  feed: [
                    {
                      post: {
                        indexedAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
                        uri: "at://did:plc:customer/app.bsky.feed.post/active1",
                      },
                    },
                  ],
                }),
              ),
            );
          },
        });

        yield* Effect.gen(function* () {
          for (let index = 0; index < SLOW_WORKSPACES; index += 1) {
            const name = `slow${String(index)}`;
            yield* seedBlueskyWorkspace(name, `https://${name}.example`);
          }
          yield* seedBlueskyWorkspace("quick", "https://quick.example");
          const customer = yield* seedBlueskyWorkspace("customer", "https://bsky.social");
          yield* seedMetaAdAccount(customer);
          yield* runtime.control.drain;

          const startMs = yield* Clock.currentTimeMillis;
          const advance = Effect.fnUntraced(function* (toSecond: number, stepSeconds: number) {
            while (elapsedSeconds < toSecond) {
              yield* Effect.promise(() => Bun.sleep(1));
              yield* TestClock.adjust(stepSeconds * 1000);
              elapsedSeconds = ((yield* Clock.currentTimeMillis) - startMs) / 1000;
            }
          });

          yield* Layer.build(makePealWorkersLive().pipe(Layer.provide(sharedLayer)));
          yield* advance(180, 1);
          yield* advance(THIRTY_MINUTES - 10, 10);
          yield* advance(THIRTY_MINUTES + 30, 1);
        }).pipe(Effect.provide(sharedLayer));

        const firstAt = (key: string) => seenAt.get(key)?.[0] ?? Number.POSITIVE_INFINITY;
        expect(firstAt("bsky.social com.atproto.server.refreshSession")).toBeLessThan(10);
        expect(firstAt("graph.facebook.com insights")).toBeLessThan(10);
        const feedReads = seenAt.get("bsky.social app.bsky.feed.getAuthorFeed") ?? [];
        expect(feedReads[0]).toBeLessThan(10);
        // The next sweep starts on time too, not once the slow servers are done.
        expect(feedReads[1]).toBeLessThan(THIRTY_MINUTES + 20);
        // Accounts on a server of their own share one sweep, which gives up on a slow one early.
        expect(firstAt("quick.example app.bsky.feed.getAuthorFeed")).toBeLessThan(90);
      }),
    ),
  60_000,
);
