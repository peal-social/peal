import { describe, expect, it } from "@effect/vitest";
import type { SocialPlatform } from "@peal/shared/Platforms";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { searchThreadsPlaces } from "../src/adapters/social/ThreadsLocations.ts";
import { TokenVault } from "../src/auth/TokenVault.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { resolveSocialOAuthScopes } from "../src/http/oauth/descriptors.ts";
import { PublicHttp, PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { UnsentOptions, UnsentOptionsLive } from "../src/runtime/UnsentOptions.ts";
import { makeMediaServer, seedWorkspaceWithKey, withoutS3 } from "./media-harness.ts";

const found = {
  address: "5 Av. Anatole France",
  city: "Paris",
  country: "FR",
  id: "110843418940484",
  name: "Eiffel Tower",
};

const eiffelTower = {
  address: "5 Av. Anatole France, Paris, FR",
  id: "110843418940484",
  name: "Eiffel Tower",
};

const NOT_JSON = "not json";

const search = (body: Schema.Json, status = 200) => {
  const urls: URL[] = [];
  const http = PublicHttpFake((request) => {
    const url = new URL(request.url);
    for (const [name, value] of request.urlParams.params) {
      url.searchParams.set(name, Redacted.isRedacted(value) ? "" : value);
    }
    urls.push(url);
    return { body: body === NOT_JSON ? "<html>" : JSON.stringify(body), status };
  });

  return Effect.gen(function* () {
    const { client } = yield* PublicHttp;
    const result = yield* searchThreadsPlaces(
      client,
      Redacted.make("tok_synthetic"),
      "Tour Eiffel",
    ).pipe(Effect.result);

    return { result, urls };
  }).pipe(Effect.provide(http));
};

describe("Threads place search", () => {
  it.effect("asks for the text as `q` and reads places, also incomplete ones", () =>
    Effect.gen(function* () {
      const { result, urls } = yield* search({
        data: [found, { city: null, id: 42 }, { address: "", country: "FR", id: "7", name: "Rue" }],
      });
      expect(urls[0]?.pathname).toBe("/v1.0/location_search");
      expect(Object.fromEntries(urls[0]?.searchParams ?? [])).toEqual({
        fields: "id,name,address,city,country",
        q: "Tour Eiffel",
      });
      expect(result).toMatchObject({
        success: [
          eiffelTower,
          { address: "", id: "42", name: "42" },
          { address: "FR", id: "7", name: "Rue" },
        ],
      });
    }),
  );

  it.effect("keeps the first ten places", () =>
    Effect.gen(function* () {
      const data = Array.from({ length: 12 }, (_, index) => ({ ...found, id: String(index) }));
      const { result } = yield* search({ data });
      expect(result).toMatchObject({ success: { length: 10 } });
    }),
  );

  it.effect("tells a missing permission, a signed-out account and an outage apart", () =>
    Effect.gen(function* () {
      for (const [body, status, kind] of [
        [{ error: { code: 10 } }, 400, "content_rejected"],
        [{ error: { code: 190 } }, 400, "auth_expired"],
        [NOT_JSON, 401, "auth_expired"],
        [{ error: {} }, 500, "pre_publish_error"],
        [NOT_JSON, 502, "pre_publish_error"],
        [NOT_JSON, 200, "pre_publish_error"],
      ] as const) {
        const { result } = yield* search(body, status);
        expect(result).toMatchObject({ failure: { kind, platform: "threads" } });
      }
    }),
  );
});

describe("places on Threads, when the server has them", () => {
  it.effect("ask for the permission and accept a place, only when turned on", () =>
    Effect.gen(function* () {
      for (const [enabled, unsent] of [
        [true, []],
        [false, ["locationId"]],
      ] as const) {
        const scopes = resolveSocialOAuthScopes("threads", null, {
          threadsLocationTaggingEnabled: enabled,
          youtubeFirstCommentEnabled: false,
        });
        expect(scopes.split(",").includes("threads_location_tagging")).toBe(enabled);

        const config = ServerConfigTest({ threadsLocationTaggingEnabled: enabled });
        const refused = yield* UnsentOptions.pipe(
          Effect.provide(UnsentOptionsLive.pipe(Layer.provide(config))),
        );
        expect(refused.threads).toEqual([...unsent]);
      }
    }),
  );

  const serverWith = (input: { readonly enabled: boolean; readonly status?: number }) =>
    makeMediaServer({
      config: { ...withoutS3, threadsLocationTaggingEnabled: input.enabled },
      outbound: () => ({
        body: JSON.stringify(
          input.status === undefined ? { data: [found] } : { error: { code: 10 } },
        ),
        status: input.status ?? 200,
      }),
    });

  const askFor = (
    server: Effect.Success<ReturnType<typeof serverWith>>,
    platform: SocialPlatform,
  ) =>
    Effect.gen(function* () {
      const vault = yield* TokenVault;
      const { apiKey, wsId } = yield* seedWorkspaceWithKey({
        scopes: ["workspace:read"],
        workspaceId: "ws_places",
      });
      yield* vault.storeSocialCredential({
        accountRefId: "sa_1",
        credentials: {
          accessToken: Redacted.make("tok_synthetic"),
          externalAccountId: "ext_1",
          handle: "@northstar",
        },
        expiresAtMs: null,
        platform,
        refreshToken: null,
        scopes: "threads_basic",
        workspaceId: wsId,
        xAnalyticsOptIn: false,
      });
      const ask = (query: string, options: { account?: string; key?: string } = {}) =>
        server
          .request(
            `/api/oauth/${wsId}/social/${options.account ?? "sa_1"}/threads/places?q=${query}`,
            { key: options.key ?? apiKey, method: "GET" },
          )
          .pipe(
            Effect.flatMap((response) =>
              Effect.promise(() => response.json()).pipe(
                Effect.map((reply) => ({
                  body: Schema.decodeUnknownSync(Schema.Json)(reply),
                  status: response.status,
                })),
              ),
            ),
          );

      return ask;
    }).pipe(Effect.provide(server.services));

  it.live("searches for the account's own workspace", () =>
    Effect.gen(function* () {
      const server = yield* serverWith({ enabled: true });
      const ask = yield* askFor(server, "threads");
      const answered = yield* ask("eiffel");
      expect(answered).toEqual({ body: { places: [eiffelTower] }, status: 200 });
      expect((yield* ask("%20")).status).toBe(400);
      expect((yield* ask("eiffel", { account: "sa_other" })).status).toBe(404);
      expect((yield* ask("eiffel", { key: "peal_sk_unknown" })).status).toBe(401);
    }).pipe(Effect.scoped),
  );

  it.live("refuses another network, a server without places, and passes a refusal on", () =>
    Effect.gen(function* () {
      const other = yield* serverWith({ enabled: true });
      const askOther = yield* askFor(other, "x");
      expect((yield* askOther("eiffel")).status).toBe(404);

      const off = yield* serverWith({ enabled: false });
      const askOff = yield* askFor(off, "threads");
      const refused = yield* askOff("eiffel");
      expect(refused).toEqual({
        body: { error: "This server can't tag places on Threads" },
        status: 400,
      });

      const denied = yield* serverWith({ enabled: true, status: 400 });
      const askDenied = yield* askFor(denied, "threads");
      expect((yield* askDenied("eiffel")).status).toBe(409);
    }).pipe(Effect.scoped),
  );
});
