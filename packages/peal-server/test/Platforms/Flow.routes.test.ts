import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { keyOf as keyOfFile } from "peal-domain-media/Asset/Key";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { MemoryFiles } from "../../src/Media/MemoryBucket.ts";
import { syntheticImage } from "../Media/files.ts";
import { botToken, webhookId, webhookToken } from "./chatFakes.ts";
import {
  opened,
  post,
  publishTo,
  resultOf,
  type RouteJson,
  served,
  waitFor,
} from "./flow-support.ts";
import { wordpressPassword, wordpressUser } from "./siteFakes.ts";

describe("Discord and LinkedIn through the routes", () => {
  it.live(
    "a Discord channel connects with its webhook's address, and a post goes out once; a LinkedIn member on the profiles' page, and a post goes out once",
    () => {
      const { discord, linkedin, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("discord-linkedin");
        const chat = yield* post("/api/v1/social-accounts/connect/discord/secret", headers, {
          workspaceId,
          secret: `https://discord.com/api/webhooks/${webhookId}/${webhookToken}`,
        });
        assert.strictEqual(chat.status, 200, JSON.stringify(chat.json));
        assert.notInclude(JSON.stringify(chat.json), webhookToken);
        const [discordId] = chat.json["socialAccountIds"] as ReadonlyArray<SocialAccountId>;
        if (discordId === undefined) return assert.fail("a channel connected");
        yield* waitFor(
          (yield* SocialAccountsInternalApi.Client).Access.get(discordId),
          (access) => access?._tag === "Connected",
        );
        const discordPublished = yield* publishTo("discord", workspaceId, headers, [discordId], []);
        assert.strictEqual(resultOf(discordPublished), "published");
        assert.strictEqual(discord.messages().length, 1);

        const started = yield* post("/api/v1/social-accounts/connect/linkedin", headers, {
          workspaceId,
          login: "linkedinProfile",
        });
        assert.strictEqual(started.status, 200, JSON.stringify(started.json));
        const { code, state } = linkedin.approve(String(started.json["url"]));
        const back = yield* post("/api/v1/social-accounts/connect/linkedin/callback", headers, {
          state,
          code,
        });
        assert.strictEqual(back.status, 200, JSON.stringify(back.json));
        const [memberId] = back.json["socialAccountIds"] as ReadonlyArray<SocialAccountId>;
        if (memberId === undefined) return assert.fail("a member connected");
        yield* waitFor(
          (yield* SocialAccountsInternalApi.Client).Access.get(memberId),
          (access) => access?._tag === "Connected",
        );
        const linkedinPublished = yield* publishTo(
          "linkedin",
          workspaceId,
          headers,
          [memberId],
          [],
        );
        assert.strictEqual(resultOf(linkedinPublished), "published");
        assert.strictEqual(linkedin.posts().length, 1);

        // The platform's page sends the browser back with an OAuth error: the member's own
        // refusal is `denied`; anything else is the app's (LinkedIn's `invalid_scope_error` for
        // an app whose product is still in review, production, 2026-12-01), never "cancelled".
        const reasons: Array<unknown> = [];
        for (const error of ["user_cancelled_authorize", "access_denied", "invalid_scope_error"]) {
          const again = yield* post("/api/v1/social-accounts/connect/linkedin", headers, {
            workspaceId,
            login: "linkedinProfile",
          });
          const sent = linkedin.approve(String(again.json["url"]));
          const refused = yield* post(
            "/api/v1/social-accounts/connect/linkedin/callback",
            headers,
            { state: sent.state, error },
          );
          assert.strictEqual(refused.status, 422, JSON.stringify(refused.json));
          reasons.push(refused.json["reason"]);
        }
        assert.deepStrictEqual(reasons, ["denied", "denied", "failed"]);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );
});

describe("a chat and a site through the routes", () => {
  it.live(
    "a Telegram channel connects with its bot through the secret form, and a post goes out once; a WordPress site connects with its address",
    () => {
      const { telegram, blog, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("chats");
        const chat = yield* post("/api/v1/social-accounts/connect/telegram/secret", headers, {
          workspaceId,
          identifier: "@peal_synthetic",
          secret: botToken,
        });
        assert.strictEqual(chat.status, 200, JSON.stringify(chat.json));
        const [telegramId] = chat.json["socialAccountIds"] as ReadonlyArray<SocialAccountId>;
        if (telegramId === undefined) return assert.fail("a chat connected");
        yield* waitFor(
          (yield* SocialAccountsInternalApi.Client).Access.get(telegramId),
          (access) => access?._tag === "Connected",
        );
        const finished = yield* publishTo("chats", workspaceId, headers, [telegramId], []);
        assert.strictEqual(resultOf(finished), "published");
        assert.strictEqual(telegram.messages().length, 1);
        // A refusal names its reason, never the token.
        const refused = yield* post("/api/v1/social-accounts/connect/telegram/secret", headers, {
          workspaceId,
          identifier: "@someone",
          secret: botToken,
        });
        assert.strictEqual(refused.json["reason"], "chatKindNotSupported");
        assert.notInclude(JSON.stringify(refused.json), botToken);
        const site = yield* post("/api/v1/social-accounts/connect/wordpress/secret", headers, {
          workspaceId,
          identifier: wordpressUser,
          secret: wordpressPassword,
          server: "blog.synthetic.test",
        });
        assert.strictEqual(site.status, 200, JSON.stringify(site.json));
        assert.isTrue(
          blog.requests().some((request) => request.path === "/wp-json/wp/v2/users/me"),
        );
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );

  it.live(
    "a workspace tries thirty secrets an hour: the next is refused before the platform sees it",
    () => {
      const { blog, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("secret-tries");
        const attempt = () =>
          post("/api/v1/social-accounts/connect/wordpress/secret", headers, {
            workspaceId,
            identifier: wordpressUser,
            secret: "synthetic-wrong-password",
            server: "blog.synthetic.test",
          });
        for (let index = 0; index < 30; index += 1)
          assert.notStrictEqual((yield* attempt()).status, 429);
        const sent = blog.requests().length;
        const limited = yield* attempt();
        assert.strictEqual(limited.status, 429);
        assert.strictEqual(limited.json["_tag"], "ConnectLimited");
        assert.strictEqual(blog.requests().length, sent);
      }).pipe(Effect.provide(layer));
    },
    120_000,
  );
});

describe("Pinterest, Facebook, Instagram, Business Profile and Slack through the routes", () => {
  /** The account a callback or a pick connected, once it is admitted. */
  const admitted = (answer: { readonly status: number; readonly json: RouteJson }) =>
    Effect.gen(function* () {
      assert.strictEqual(answer.status, 200, JSON.stringify(answer.json));
      assert.strictEqual(answer.json["_tag"], "Connected", JSON.stringify(answer.json));
      const [id, ...others] = answer.json["socialAccountIds"] as ReadonlyArray<SocialAccountId>;
      if (id === undefined) return assert.fail("an account connected");
      assert.strictEqual(others.length, 0);
      yield* waitFor(
        (yield* SocialAccountsInternalApi.Client).Access.get(id),
        (access) => access?._tag === "Connected",
      );

      return id;
    });

  /** Starts a sign-in on the platform's page: its address, and the state it carries. */
  const started = (
    platform: string,
    workspaceId: WorkspaceId,
    headers: Record<string, string>,
    login?: string,
  ) =>
    Effect.gen(function* () {
      const answer = yield* post(`/api/v1/social-accounts/connect/${platform}`, headers, {
        workspaceId,
        ...(login === undefined ? {} : { login }),
      });

      assert.strictEqual(answer.status, 200, JSON.stringify(answer.json));
      const url = String(answer.json["url"]);
      return { url, state: new URL(url).searchParams.get("state") ?? "" };
    });

  /** A square JPEG of the workspace's, stored and ready: what Instagram and Pinterest both take. */
  const stored = (workspaceId: WorkspaceId, headers: Record<string, string>, name: string) =>
    Effect.gen(function* () {
      const bytes = yield* Effect.promise(() => syntheticImage("jpeg", 1080, 1080));
      const media = yield* MediaApi.Client;
      const assetId = MediaAssetId.make(`asset-flow-${name}`);
      yield* media.CreateUpload(
        {
          assetId,
          workspaceId,
          contentType: "image/jpeg",
          byteSize: bytes.byteLength,
          fileName: `${name}.jpg`,
        },
        { headers, consistency: "strong" },
      );
      yield* (yield* MemoryFiles).put(keyOfFile(workspaceId, assetId, "image/jpeg"), {
        bytes,
        contentType: "image/jpeg",
      });
      yield* media.CompleteUpload({ assetId, workspaceId }, { headers });
      yield* waitFor(media.Details.get(assetId, { headers }), (file) => file?.status === "ready");

      return assetId;
    });

  it.live(
    "a Pinterest account connects on its page through the routes, and a Pin goes out once on the board its options name",
    () => {
      const { pinterest, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("pinterest");
        const { url, state } = yield* started("pinterest", workspaceId, headers);
        const { code } = pinterest.approve(url);
        const callback = yield* post(
          "/api/v1/social-accounts/connect/pinterest/callback",
          headers,
          {
            state,
            code,
          },
        );
        const pinsId = yield* admitted(callback);
        const assetId = yield* stored(workspaceId, headers, "pinterest");
        const finished = yield* publishTo(
          "pinterest",
          workspaceId,
          headers,
          [
            {
              socialAccountId: pinsId,
              options: { platform: "pinterest", boardId: "1001", title: "A synthetic Pin" },
            },
          ],
          [assetId],
        );
        assert.strictEqual(resultOf(finished), "published", JSON.stringify(finished));
        assert.strictEqual(pinterest.pins().length, 1);
        assert.strictEqual(pinterest.pins()[0]?.body["board_id"], "1001");
        assert.strictEqual(pinterest.pins()[0]?.body["title"], "A synthetic Pin");
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );

  it.live(
    "a Facebook sign-in that reaches two Pages offers the choice; the Page picked connects, and a post goes out once on it",
    () => {
      const { facebook, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("facebook");
        const { state } = yield* started("facebook", workspaceId, headers);
        const back = yield* post("/api/v1/social-accounts/connect/facebook/callback", headers, {
          state,
          code: facebook.approve(),
        });
        assert.strictEqual(back.status, 200, JSON.stringify(back.json));
        assert.strictEqual(back.json["_tag"], "Choose");
        const options = back.json["options"] as ReadonlyArray<{
          readonly platformAccountId: string;
        }>;
        assert.deepStrictEqual(
          options.map((each) => each.platformAccountId),
          [facebook.pageId, "1002"],
        );
        // What the browser holds names the Pages, never their tokens.
        assert.notInclude(JSON.stringify(back.json), facebook.pageToken);
        const picked = yield* post("/api/v1/social-accounts/connect/facebook/accounts", headers, {
          selection: back.json["selection"],
          picked: [facebook.pageId],
        });
        const pageId = yield* admitted(picked);
        const finished = yield* publishTo("facebook", workspaceId, headers, [pageId], []);
        assert.strictEqual(resultOf(finished), "published", JSON.stringify(finished));
        assert.strictEqual(facebook.posts().length, 1);
        assert.strictEqual(facebook.posts()[0]?.kind, "feed");
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );

  it.live(
    "an Instagram account connects with Instagram Login through the routes, and an image goes out once, its container published once",
    () => {
      const { instagram, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("instagram");
        const { state } = yield* started("instagram", workspaceId, headers, "instagramLogin");
        const callback = yield* post(
          "/api/v1/social-accounts/connect/instagram/callback",
          headers,
          {
            state,
            code: instagram.approve(),
          },
        );
        const gramId = yield* admitted(callback);
        const assetId = yield* stored(workspaceId, headers, "instagram");
        const finished = yield* publishTo("instagram", workspaceId, headers, [gramId], [assetId]);
        assert.strictEqual(resultOf(finished), "published", JSON.stringify(finished));
        assert.strictEqual(instagram.login.media.length, 1);
        assert.strictEqual(instagram.page.media.length, 0);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );

  it.live(
    "a Business Profile location connects on Google's page through the routes, and a local post goes out once",
    () => {
      const { google, business, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("business");
        const { url } = yield* started("googleBusiness", workspaceId, headers);
        const callback = yield* post(
          "/api/v1/social-accounts/connect/googleBusiness/callback",
          headers,
          google.approve(url),
        );
        const locationId = yield* admitted(callback);
        const finished = yield* publishTo("business", workspaceId, headers, [locationId], []);
        assert.strictEqual(resultOf(finished), "published", JSON.stringify(finished));
        assert.strictEqual(business.posts().length, 1);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );

  it.live(
    "Slack's app installs on a channel through the routes, and a message goes out once",
    () => {
      const { slack, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("slack");
        const { state } = yield* started("slack", workspaceId, headers);
        const callback = yield* post("/api/v1/social-accounts/connect/slack/callback", headers, {
          state,
          code: "synthetic-code",
        });
        const channelId = yield* admitted(callback);
        const finished = yield* publishTo("slack", workspaceId, headers, [channelId], []);
        assert.strictEqual(resultOf(finished), "published", JSON.stringify(finished));
        assert.strictEqual(slack.posted().length, 1);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );
});
