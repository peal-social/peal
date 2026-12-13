import { assert, describe, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import { BoostId } from "peal-domain-ads/Boost/Boost.id";
import { NetworkAccountId } from "peal-domain-ads/Network";
import type { NetworkAdapter } from "../../src/Ads/NetworkAdapter.ts";
import { linkedinAdsNetwork } from "../../src/Platforms/LinkedIn/LinkedInAdsNetwork.ts";
import { defaultLinkedInVersion } from "../../src/Platforms/LinkedIn/LinkedInSettings.ts";
import { makeMicrosoftAdsAdapter } from "../../src/Platforms/MicrosoftAds/MicrosoftAdsNetwork.ts";
import { makePinterestAdsAdapter } from "../../src/Platforms/Pinterest/PinterestAdsNetwork.ts";
import { PlatformHttp } from "../../src/Platforms/PlatformHttp.ts";
import { makeRedditAdsAdapter } from "../../src/Platforms/Reddit/RedditAdsNetwork.ts";
import { makeSnapchatAdsAdapter } from "../../src/Platforms/Snapchat/SnapchatAdsNetwork.ts";
import { makeTikTokAdsAdapter } from "../../src/Platforms/TikTok/TikTokAdsNetwork.ts";
import { makeXAdsAdapter } from "../../src/Platforms/X/XAdsNetwork.ts";

describe("Ad network adapter find safety and TikTok request IDs", () => {
  it.live(
    "returns Unknown from find() across all 7 writable adapters so retries never double-create paid objects",
    () =>
      Effect.gen(function* () {
        const dummyHttp = PlatformHttp.of({ send: () => Effect.die("unused") });
        const client = {
          clientId: "synthetic-client",
          clientSecret: Redacted.make("synthetic-secret"),
        };
        const linkedIn = yield* linkedinAdsNetwork({
          client,
          linkedIn: {
            profiles: null,
            pages: client,
            api: new URL("https://api.linkedin.com"),
            authorization: new URL("https://www.linkedin.com/oauth/v2/authorization"),
            token: new URL("https://www.linkedin.com/oauth/v2/accessToken"),
            version: defaultLinkedInVersion,
            inbox: false,
            dailyCommentCalls: { app: 200, perMember: 40 },
            processingPoll: Duration.seconds(5),
            processingPolls: 120,
          },
        }).pipe(Effect.provideService(PlatformHttp, dummyHttp));

        const adapters: ReadonlyArray<{
          readonly name: string;
          readonly adapter: NetworkAdapter;
          readonly account: NetworkAccountId;
        }> = [
          {
            name: "tiktok",
            adapter: makeTikTokAdsAdapter(
              { appId: "synthetic-tt-app", appSecret: Redacted.make("synthetic-tt-secret") },
              dummyHttp,
            ),
            account: NetworkAccountId.make("tiktok:12345"),
          },
          {
            name: "snapchat",
            adapter: makeSnapchatAdsAdapter({ client }, dummyHttp),
            account: NetworkAccountId.make("snapchat:12345"),
          },
          {
            name: "linkedin",
            adapter: linkedIn,
            account: NetworkAccountId.make("linkedin:12345"),
          },
          {
            name: "reddit",
            adapter: makeRedditAdsAdapter({ client }, dummyHttp),
            account: NetworkAccountId.make("reddit:12345"),
          },
          {
            name: "pinterest",
            adapter: makePinterestAdsAdapter(
              {
                client,
                pinterest: {
                  client,
                  api: new URL("https://api.pinterest.com"),
                  authorization: new URL("https://www.pinterest.com/oauth/"),
                  processingPoll: Duration.seconds(5),
                  processingPolls: 120,
                },
              },
              dummyHttp,
            ),
            account: NetworkAccountId.make("pinterest:12345"),
          },
          {
            name: "x",
            adapter: makeXAdsAdapter({ client }, dummyHttp),
            account: NetworkAccountId.make("x:12345"),
          },
          {
            name: "microsoft",
            adapter: makeMicrosoftAdsAdapter(
              { client, developerToken: Redacted.make("synthetic-ms-dev-token") },
              dummyHttp,
            ),
            account: NetworkAccountId.make("microsoft:12345"),
          },
        ];

        for (const { name, adapter, account } of adapters) {
          const result = yield* adapter.find({
            networkAccountId: account,
            token: Redacted.make("synthetic-token"),
            boostId: BoostId.make("01960000-0000-7000-8000-000000000001"),
            object: "campaign",
          });
          assert.deepStrictEqual(
            result,
            { _tag: "Unknown" },
            `${name}.find() must return Unknown instead of Absent`,
          );
        }
      }),
  );

  it.live("sends a UUID request_id when creating a TikTok campaign", () =>
    Effect.gen(function* () {
      let capturedBody = "";
      const http = PlatformHttp.of({
        send: (req) => {
          if (Predicate.isString(req.body)) capturedBody = req.body;
          else if (req.body instanceof Uint8Array) {
            capturedBody = new TextDecoder().decode(req.body);
          }
          return Effect.succeed({
            status: 200,
            headers: { "content-type": "application/json" },
            body: new TextEncoder().encode(
              JSON.stringify({ code: 0, message: "OK", data: { campaign_id: "tt-camp-1" } }),
            ),
            truncated: false,
          });
        },
      });
      const adapter = makeTikTokAdsAdapter(
        { appId: "synthetic-tt-app", appSecret: Redacted.make("synthetic-tt-secret") },
        http,
      );

      yield* adapter.management!.createCampaign!({
        networkAccountId: NetworkAccountId.make("tiktok:12345"),
        token: Redacted.make("synthetic-token"),
        name: "Spring Launch",
        objective: "traffic",
      });

      const parsed = JSON.parse(capturedBody) as { readonly request_id?: string };
      assert.match(
        parsed.request_id ?? "",
        /^peal_camp_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
      );
    }),
  );
});
