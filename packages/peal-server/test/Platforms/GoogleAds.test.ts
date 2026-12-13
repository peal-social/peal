import { createHash } from "node:crypto";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { AdAccountId } from "peal-domain-ads/AdAccount/AdAccount.id";
import { BoostId } from "peal-domain-ads/Boost/Boost.id";
import { NetworkAccountId } from "peal-domain-ads/Network";
import {
  googleAdsNetwork,
  minorUnitsOfMicros,
} from "../../src/Platforms/GoogleAds/GoogleAdsNetwork.ts";
import { placingOf } from "./adsSupport.ts";
import { fakeHttp } from "./fakeServers.ts";
import { fakeGoogleAds } from "./googleBusinessFake.ts";
import { fakeGoogleOAuth, googleOrigins } from "./googleFake.ts";

// Google Ads, read only, against fakes of Google's sign-in and the Google
// Ads API: the sign-in's person and refresh token, the accounts it reaches
// (a manager left out), an account's facts, campaigns and days, each call
// on an access token traded from the refresh token, the developer token
// where set, and nothing ever written.

const client = {
  clientId: "synthetic-google-client",
  clientSecret: Redacted.make("synthetic-google-client-secret"),
};
const redirectUri = "https://app.peal.test/connect/ads/google/callback";
const verifier = "synthetic-verifier-for-a-google-ads-sign-in";
const challenge = createHash("sha256").update(verifier).digest("base64url");
const plain = <T>(value: T): Schema.Json => JSON.parse(JSON.stringify(value));
const adAccountId = AdAccountId.make("google:1234567890@ws-platforms");

const setUp = (developerToken: string | null = "synthetic-developer-token") =>
  Effect.gen(function* () {
    const oauth = fakeGoogleOAuth();
    const ads = fakeGoogleAds(oauth);
    const http = fakeHttp({
      [googleOrigins.oauth]: oauth.handler,
      [googleOrigins.ads]: ads.handler,
    });
    const context = yield* Layer.build(http.layer);
    const network = yield* googleAdsNetwork({
      client,
      developerToken: developerToken === null ? null : Redacted.make(developerToken),
    }).pipe(Effect.provide(context));
    const url = network.signIn.authorizationUrl({
      state: "synthetic-state",
      codeChallenge: challenge,
      redirectUri,
    });
    const signedIn = yield* network.signIn.exchange({
      code: oauth.approve(url).code,
      codeVerifier: Redacted.make(verifier),
      redirectUri,
    });

    const reach = {
      networkAccountId: NetworkAccountId.make("google:1234567890"),
      token: signedIn.token,
    };
    return { oauth, ads, network, url, signedIn, reach };
  }).pipe(Effect.scoped);

describe("Google Ads", () => {
  it.effect(
    "signs in offline for the adwords scope, with PKCE, and lists the accounts reached, managers left out",
    () =>
      Effect.gen(function* () {
        const { oauth, network, url, signedIn } = yield* setUp();
        const params = new URL(url).searchParams;
        assert.strictEqual(params.get("scope"), "openid https://www.googleapis.com/auth/adwords");
        assert.strictEqual(params.get("access_type"), "offline");
        assert.strictEqual(params.get("code_challenge_method"), "S256");
        assert.strictEqual(signedIn.person, "synthetic-google-user-1");
        const refused = yield* network.signIn
          .exchange({
            code: oauth.approve(url).code,
            codeVerifier: Redacted.make("not-the-verifier"),
            redirectUri,
          })
          .pipe(Effect.flip);
        assert.strictEqual(
          refused._tag === "SignInFailed" ? refused.reason : refused._tag,
          "refused",
        );
        const listed = yield* network.signIn.accounts(signedIn.token);
        assert.isTrue(listed.complete);
        assert.deepStrictEqual(plain(listed.accounts), [
          {
            networkAccountId: "google:1234567890",
            name: "Synthetic ads",
            currency: "EUR",
            timeZone: "Europe/Paris",
            status: "active",
          },
        ]);
      }),
  );

  it.effect(
    "reads an account's facts, campaigns and days, cost rounded up to cents, with the developer token",
    () =>
      Effect.gen(function* () {
        const { ads, network, reach } = yield* setUp();
        const described = yield* network.describe(reach);
        assert.deepStrictEqual(plain(described), {
          currency: "EUR",
          status: "active",
          spendCap: null,
          amountSpent: null,
        });
        const snapshot = yield* network.read({ ...reach, adAccountId, since: "2026-11-01" });
        assert.deepStrictEqual(snapshot, {
          campaigns: [
            { campaignId: "11", name: "Synthetic campaign", status: "active" },
            { campaignId: "12", name: "Old campaign", status: "archived" },
          ],
          days: [
            {
              objectId: "11",
              day: "2026-11-28",
              spend: 124,
              impressions: 100,
              reach: null,
              clicks: 7,
              results: null,
            },
            {
              objectId: "11",
              day: "2026-11-29",
              spend: 0,
              impressions: 5,
              reach: null,
              clicks: 0,
              results: null,
            },
          ],
          complete: true,
        });
        assert.isTrue(
          ads
            .queries()
            .every(
              (query) =>
                query.developerToken === "synthetic-developer-token" &&
                query.customer === "1234567890",
            ),
        );
        const running = yield* network.isRunning({ ...reach, objectId: "11" });
        assert.deepStrictEqual(running, {
          _tag: "Found",
          running: true,
        });
      }),
  );

  it.effect("sends no developer token where none is set", () =>
    Effect.gen(function* () {
      const { ads, network, reach } = yield* setUp(null);
      yield* network.describe(reach);
      assert.isTrue(ads.queries().every((query) => query.developerToken === undefined));
    }),
  );

  it.effect("a refresh token Google no longer takes is the connection's token refused", () =>
    Effect.gen(function* () {
      const { oauth, network, reach } = yield* setUp();
      oauth.revokeAll();
      assert.strictEqual((yield* network.describe(reach).pipe(Effect.flip))._tag, "TokenRejected");
    }),
  );

  it.effect(
    "refuses to make or run anything before any request; a boost's object is never there",
    () =>
      Effect.gen(function* () {
        const { ads, network, reach } = yield* setUp();
        const created = yield* network
          .create({
            ...reach,
            boostId: BoostId.make("boost-synthetic"),
            object: "campaign",
            parentId: null,
            placing: placingOf(),
          })
          .pipe(Effect.flip);
        assert.strictEqual(
          created._tag === "NetworkRefused" ? created.code : created._tag,
          "readOnly",
        );
        const run = yield* network
          .setRunning({ ...reach, objectId: "11", running: true })
          .pipe(Effect.flip);
        assert.strictEqual(run._tag === "NetworkRefused" ? run.code : run._tag, "readOnly");
        const found = yield* network.find({
          ...reach,
          boostId: BoostId.make("boost-synthetic"),
          object: "campaign",
        });
        assert.deepStrictEqual(found, { _tag: "Absent" });
        assert.deepStrictEqual(ads.requests(), []);
      }),
  );

  it("turns micros into minor units, rounded up, whole units where a currency has none", () => {
    assert.strictEqual(minorUnitsOfMicros("1234567", "EUR"), 124);
    assert.strictEqual(minorUnitsOfMicros("1000000", "JPY"), 1);
    assert.strictEqual(minorUnitsOfMicros("1", "JPY"), 1);
    assert.strictEqual(minorUnitsOfMicros(undefined, "EUR"), 0);
    assert.isNull(minorUnitsOfMicros("-5", "EUR"));
  });
});
