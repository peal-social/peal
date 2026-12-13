import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { renderDmRichPayload } from "peal-domain-inbox/Automation/Template";
import { instagramInbox } from "../src/Platforms/Instagram/InstagramInbox.ts";
import { metaHosts } from "../src/Platforms/Meta/Graph.ts";
import { buildMetaMessagePayload } from "../src/Platforms/Meta/MetaInbox.ts";
import { PlatformHttp } from "../src/Platforms/PlatformHttp.ts";
import type { Secret } from "../src/SocialAccounts/TokenVault.ts";

describe("Meta rich DM payloads and Instagram live follower gate", () => {
  it("builds Meta Send API payloads for plain text, buttons, generic cards, and quick replies", () => {
    assert.deepStrictEqual(buildMetaMessagePayload("Hello!"), { text: "Hello!" });

    assert.deepStrictEqual(
      buildMetaMessagePayload("Choose one:", {
        buttons: [
          { type: "url", title: "Open guide", url: "https://example.com/guide" },
          { type: "postback", title: "More", payload: "MORE_1" },
        ],
        quickReplies: [{ title: "Yes", payload: "YES" }],
      }),
      {
        attachment: {
          type: "template",
          payload: {
            template_type: "button",
            text: "Choose one:",
            buttons: [
              { type: "web_url", title: "Open guide", url: "https://example.com/guide" },
              { type: "postback", title: "More", payload: "MORE_1" },
            ],
          },
        },
        quick_replies: [{ content_type: "text", title: "Yes", payload: "YES" }],
      },
    );

    assert.deepStrictEqual(
      buildMetaMessagePayload("Fallback", {
        cards: [
          {
            title: "Starter Pack",
            subtitle: "Free download",
            imageUrl: "https://example.com/cover.png",
            defaultUrl: "https://example.com/pack",
            buttons: [{ type: "url", title: "Download", url: "https://example.com/dl" }],
          },
        ],
      }),
      {
        attachment: {
          type: "template",
          payload: {
            template_type: "generic",
            elements: [
              {
                title: "Starter Pack",
                subtitle: "Free download",
                image_url: "https://example.com/cover.png",
                default_action: { type: "web_url", url: "https://example.com/pack" },
                buttons: [{ type: "web_url", title: "Download", url: "https://example.com/dl" }],
              },
            ],
          },
        },
      },
    );
  });

  it("interpolates template variables inside rich DM card titles/subtitles and buttons at send time", () => {
    const rendered = renderDmRichPayload(
      {
        cards: [
          {
            title: "Hi {{first_name}}!",
            subtitle: "For @{{username}} ({{name}})",
            buttons: [{ type: "postback", title: "Go {{first_name}}", payload: "GO" }],
          },
        ],
        quickReplies: [{ title: "Thanks {{first_name}}", payload: "TY" }],
      },
      { platformId: "ig-1", handle: "@noah", displayName: "Noah Reed" },
    );
    assert.strictEqual(rendered.cards?.[0]?.title, "Hi Noah!");
    assert.strictEqual(rendered.cards?.[0]?.subtitle, "For @noah (Noah Reed)");
    assert.strictEqual(rendered.cards?.[0]?.buttons?.[0]?.title, "Go Noah");
    assert.strictEqual(rendered.quickReplies?.[0]?.title, "Thanks Noah");
  });

  it.effect(
    "checks live Instagram follower status via GET /{igsid}?fields=is_user_follow_business with appsecret_proof",
    () =>
      Effect.gen(function* () {
        const seenUrls: Array<string> = [];
        const encoder = new TextEncoder();
        const httpLayer = Layer.succeed(PlatformHttp, {
          send: (request) => {
            seenUrls.push(request.url.toString());
            const follows = request.url.pathname.endsWith("/ig-follower");
            return Effect.succeed({
              status: 200,
              headers: { "content-type": "application/json" },
              body: encoder.encode(JSON.stringify({ is_user_follow_business: follows })),
            });
          },
        });

        const adapter = yield* instagramInbox({
          metaApp: { appId: "synthetic-app", appSecret: Redacted.make("synthetic-secret") },
          hosts: metaHosts,
        }).pipe(Effect.provide(httpLayer));

        const secret: Secret = {
          accessToken: "synthetic-page-token",
          refreshToken: null,
          account: { id: "ig-biz-1", server: null },
          lifetime: { _tag: "Lasting" },
        };

        const isFollower = yield* adapter.checkFollower({ secret, platformUserId: "ig-follower" });
        assert.isTrue(isFollower);
        const isNonFollower = yield* adapter.checkFollower({
          secret,
          platformUserId: "ig-non-follower",
        });
        assert.isFalse(isNonFollower);
        assert.strictEqual(seenUrls.length, 2);
        assert.isTrue(seenUrls[0]!.includes("/ig-follower?"));
        assert.isTrue(seenUrls[0]!.includes("fields=is_user_follow_business"));
        assert.isTrue(seenUrls[0]!.includes("appsecret_proof="));
      }),
  );
});
