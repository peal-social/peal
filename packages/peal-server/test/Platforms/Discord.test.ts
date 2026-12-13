import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { MemoryCallNotes } from "../../src/Platforms/CallNotes.ts";
import { discordAdapter } from "../../src/Platforms/Discord/DiscordAdapter.ts";
import { webhookOfAddress } from "../../src/Platforms/Discord/Webhook.ts";
import type { Secret } from "../../src/SocialAccounts/TokenVault.ts";
import { channelId, fakeDiscord, guildId, webhookId, webhookToken } from "./chatFakes.ts";
import { fakeHttp } from "./fakeServers.ts";
import { callOf, OnePng, socialAccountId } from "./support.ts";

// The Discord adapter against a fake of Discord's webhooks: the address a
// member pastes read before any call, the webhook checked on Discord's
// API, a text through the SDK (with no `Authorization`, which a webhook
// call takes none of), files in a multipart form, a forum post and its
// thread, a lost answer never sent again, edits and deletion, and the
// refusals by Discord's own codes. The token is never in a refusal.

const origin = "https://discord.test";
const api = `${origin}/api/v10`;
const address = `https://discord.com/api/webhooks/${webhookId}/${webhookToken}`;

const setUp = Effect.gen(function* () {
  const discord = fakeDiscord();
  const http = fakeHttp({ [origin]: discord.handler });
  const adapter = yield* discordAdapter({ api }).pipe(
    Effect.provide([http.layer, OnePng, MemoryCallNotes]),
  );
  const signIn = adapter.signIn;
  if (signIn._tag !== "Secret")
    return yield* Effect.die("Discord connects with a webhook's address");

  return { discord, http, adapter, signIn };
});

const connected = Effect.gen(function* () {
  const set = yield* setUp;
  const reached = yield* set.signIn.connect({ identifier: "", secret: address });

  return { ...set, reached, secret: reached.secret as Secret };
});

const reasonOf = (failure: { readonly _tag: string }) =>
  "reason" in failure ? failure.reason : failure._tag;
const codeOf = (failure: { readonly _tag: string }) =>
  "code" in failure ? failure.code : failure._tag;

describe("Discord", () => {
  it("reads a webhook's address as Discord hands it out, and nothing else", () => {
    assert.isTrue(webhookOfAddress(address)._tag === "Some");
    assert.isTrue(
      webhookOfAddress(`https://ptb.discordapp.com/api/v10/webhooks/${webhookId}/${webhookToken}/`)
        ._tag === "Some",
    );
    assert.isTrue(
      webhookOfAddress(`https://evil.example/api/webhooks/${webhookId}/${webhookToken}`)._tag ===
        "None",
    );
    assert.isTrue(
      webhookOfAddress(`https://discord.com/api/webhooks/${webhookId}/${webhookToken}?x=1`)._tag ===
        "None",
    );
  });

  it.effect("connects the webhook's channel, named by the webhook, the secret `<id>/<token>`", () =>
    Effect.gen(function* () {
      const { reached, discord } = yield* connected;
      assert.strictEqual(reached.platformAccountId, `${guildId}/${channelId}`);
      assert.strictEqual(reached.handle, "Peal synthetic");
      assert.strictEqual(reached.secret.accessToken, `${webhookId}/${webhookToken}`);
      assert.isUndefined(discord.requests()[0]?.headers["authorization"]);
    }),
  );

  it.effect(
    "refuses an address that is not a webhook's before any call, a webhook gone, and one that is not incoming",
    () =>
      Effect.gen(function* () {
        const { signIn, discord } = yield* setUp;
        const refused = (secret: string) =>
          signIn.connect({ identifier: "", secret }).pipe(Effect.flip, Effect.map(reasonOf));
        const notAWebhook = yield* refused("https://example.com/hook");
        assert.strictEqual(notAWebhook, "notAWebhook");
        assert.strictEqual(discord.requests().length, 0);
        const missingWebhook = yield* refused(
          `https://discord.com/api/webhooks/${webhookId}/synthetic-other-token`,
        );
        assert.strictEqual(missingWebhook, "webhookNotFound");
        const unsupportedKind = yield* refused(
          `https://discord.com/api/webhooks/223344556677/${webhookToken}`,
        );
        assert.strictEqual(unsupportedKind, "webhookKindNotSupported");
      }),
  );

  it.effect("a text goes out once, waited for, notifying nobody, linked to its message", () =>
    Effect.gen(function* () {
      const { adapter, secret, discord } = yield* connected;
      const call = yield* callOf(secret, "key-text", { media: [] });
      const outcome = yield* adapter.publish(call);
      const [message] = discord.messages();
      assert.deepStrictEqual(outcome, {
        _tag: "Live",
        platformPostId: `${webhookId}/${channelId}/${message?.id}`,
        permalink: `https://discord.com/channels/${guildId}/${channelId}/${message?.id}`,
      });
      assert.deepStrictEqual(message?.payload["allowed_mentions"], { parse: [] });
      const sent = discord.requests().find((request) => request.method === "POST");
      assert.strictEqual(sent?.query.get("wait"), "true");
      assert.isUndefined(sent?.headers["authorization"]);
    }),
  );

  it.effect(
    "a file goes in a multipart form with its alt text; options set the flags and the mentions",
    () =>
      Effect.gen(function* () {
        const { adapter, secret, discord } = yield* connected;
        const call = yield* callOf(secret, "key-file", {
          options: { platform: "discord", silent: true, suppressEmbeds: true, mentions: true },
        });
        yield* adapter.publish(call);
        const [message] = discord.messages();
        assert.strictEqual(message?.files[0]?.name, "files[0]");
        assert.deepStrictEqual(message?.payload["attachments"], [
          { id: 0, description: "A synthetic pixel" },
        ]);
        assert.strictEqual(message?.payload["flags"], 4096 + 4);
        assert.deepStrictEqual(message?.payload["allowed_mentions"], {
          parse: ["users", "roles", "everyone"],
        });
      }),
  );

  it.effect("the first part opens a forum post by its name; the next goes into its thread", () =>
    Effect.gen(function* () {
      const { adapter, secret, discord } = yield* connected;
      const openingCall = yield* callOf(secret, "key-forum", {
        media: [],
        options: { platform: "discord", threadName: "A synthetic thread" },
      });
      const first = yield* adapter.publish(openingCall);
      const root = first._tag === "Live" ? first.platformPostId : "";
      assert.isTrue(root.endsWith("/thread"));
      const nextCall = yield* callOf(secret, "key-forum-next", {
        media: [],
        replyTo: { parent: root, root },
        options: { platform: "discord", threadName: "A synthetic thread" },
      });
      yield* adapter.publish(nextCall);
      const [opening, next] = discord.messages();
      assert.strictEqual(opening?.payload["thread_name"], "A synthetic thread");
      assert.isUndefined(next?.payload["thread_name"]);
      assert.strictEqual(next?.channelId, opening?.channelId);
    }),
  );

  it.effect("a send whose answer was lost is unknown, sent once, and never resent", () =>
    Effect.gen(function* () {
      const { adapter, secret, discord, http } = yield* connected;
      const call = yield* callOf(secret, "key-lost", { media: [] });
      yield* http.next(origin, (request) => request.method === "POST", "loseAnswer");
      const lostPublish = yield* adapter.publish(call);
      assert.deepStrictEqual(lostPublish, {
        _tag: "Unknown",
        reason: "noResponse",
      });
      const lostResume = yield* adapter.resume(call);
      assert.deepStrictEqual(lostResume, {
        _tag: "Unknown",
        reason: "noResponse",
      });
      yield* http.next(origin, (request) => request.method === "POST", "loseAnswer");
      const fileCall = yield* callOf(secret, "key-lost-file");
      const lostFilePublish = yield* adapter.publish(fileCall);
      assert.deepStrictEqual(lostFilePublish, {
        _tag: "Unknown",
        reason: "noResponse",
      });
      assert.strictEqual(discord.messages().length, 2);
      // A call never begun has no note: resume makes it, once.
      const fresh = yield* callOf(secret, "key-never-begun", { media: [] });
      assert.strictEqual((yield* adapter.resume(fresh))._tag, "Live");
      assert.strictEqual((yield* adapter.resume(fresh))._tag, "Unknown");
      assert.strictEqual(discord.messages().length, 3);
    }),
  );

  it.effect(
    "a webhook deleted is the token's refusal, which no refusal shows the token of; a request never sent is unavailable",
    () =>
      Effect.gen(function* () {
        const { adapter, secret, discord, http, reached } = yield* connected;
        discord.deleteWebhook();
        const goneCall = yield* callOf(secret, "key-gone", { media: [] });
        const refused = yield* adapter.publish(goneCall).pipe(Effect.flip);
        assert.strictEqual(refused._tag, "TokenRefused");
        assert.notInclude(JSON.stringify(refused), webhookToken);
        const elsewhere = yield* discordAdapter({ api: "https://nowhere.test/api/v10" }).pipe(
          Effect.provide([http.layer, OnePng, MemoryCallNotes]),
        );
        const unsentCall = yield* callOf(reached.secret, "key-unsent", { media: [] });
        const unsent = yield* elsewhere.publish(unsentCall).pipe(Effect.flip);
        assert.strictEqual(unsent._tag, "Unavailable");
        assert.notInclude(JSON.stringify(unsent), webhookToken);
      }),
  );

  it.effect(
    "a message is edited and deleted; one gone says so; another webhook's message is refused before any call",
    () =>
      Effect.gen(function* () {
        const { adapter, secret, discord } = yield* connected;
        const grant = { socialAccountId, secret };
        const changeCall = yield* callOf(secret, "key-change", { media: [] });
        const live = yield* adapter.publish(changeCall);
        const platformPostId = live._tag === "Live" ? live.platformPostId : "";
        yield* (
          adapter.edit?.({ grant, platformPostId, resumed: false, text: "Edited, synthetic" }) ??
            Effect.void
        );
        assert.strictEqual(discord.messages()[0]?.content, "Edited, synthetic");
        const firstRemoval = yield* (
          adapter.remove?.({ grant, platformPostId, resumed: false }) ?? Effect.succeed(null)
        );
        assert.deepStrictEqual(firstRemoval, { alreadyGone: false });
        const repeatRemoval = yield* (
          adapter.remove?.({ grant, platformPostId, resumed: true }) ?? Effect.succeed(null)
        );
        assert.deepStrictEqual(repeatRemoval, { alreadyGone: true });
        const gone = yield* (
          adapter.edit?.({ grant, platformPostId, resumed: false, text: "Too late" }) ?? Effect.void
        ).pipe(Effect.flip);
        assert.strictEqual(codeOf(gone), "postGone");
        const before = discord.requests().length;
        const other = yield* (
          adapter.remove?.({ grant, platformPostId: `999/${channelId}/1001`, resumed: false }) ??
          Effect.void
        ).pipe(Effect.flip);
        assert.strictEqual(codeOf(other), "webhookChanged");
        assert.strictEqual(discord.requests().length, before);
      }),
  );
});
