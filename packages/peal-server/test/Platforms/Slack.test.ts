import { assert, describe, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { MemoryCallNotes } from "../../src/Platforms/CallNotes.ts";
import { slackAdapter, type SlackSettings } from "../../src/Platforms/Slack/SlackAdapter.ts";
import { escapedForSlack, linkedForSlack } from "../../src/Platforms/Slack/SlackText.ts";
import type { Secret } from "../../src/SocialAccounts/TokenVault.ts";
import { fakeSlack, slackBotToken } from "./chatFakes.ts";
import { fakeHttp } from "./fakeServers.ts";
import { callOf, OnePng, socialAccountId } from "./support.ts";

// The Slack adapter against a fake Web API: the app installed with OAuth v2
// (the channel picked on Slack's page, a direct message refused), a text
// escaped so it mentions nobody, images uploaded privately then shown by
// the message's blocks, a thread, images Slack has not scanned yet posted
// again after a wait, a lost answer never sent again, edits and deletion
// (the images with it), and the refusals by Slack's codes.

const origin = "https://slack.test";
const uploads = "https://files.slack.test";
const redirectUri = "https://app.peal.test/connect/slack/callback";

const settings: SlackSettings = {
  clientId: "synthetic-client-id",
  clientSecret: Redacted.make("synthetic-client-secret"),
  api: `${origin}/api`,
  uploads,
  settle: Duration.zero,
  notReadyWaits: [Duration.zero, Duration.zero],
};

const setUp = (overrides: Partial<SlackSettings> = {}) =>
  Effect.gen(function* () {
    const slack = fakeSlack(uploads);
    const http = fakeHttp({ [origin]: slack.api, [uploads]: slack.uploadHost });
    const adapter = yield* slackAdapter({ ...settings, ...overrides }).pipe(
      Effect.provide([http.layer, OnePng, MemoryCallNotes]),
    );
    const signIn = adapter.signIn;
    if (signIn._tag !== "Redirect") return yield* Effect.die("Slack installs on its page");

    return { slack, http, adapter, signIn };
  });

const installed = Effect.gen(function* () {
  const set = yield* setUp();
  const [reached] = yield* set.signIn.complete({
    code: "synthetic-code",
    redirectUri,
    kept: "",
    server: null,
  });
  if (reached === undefined) return yield* Effect.die("one channel reached");

  return { ...set, reached, secret: reached.secret as Secret };
});

const reasonOf = (failure: { readonly _tag: string }) =>
  "reason" in failure ? failure.reason : failure._tag;
const codeOf = (failure: { readonly _tag: string }) =>
  "code" in failure ? failure.code : failure._tag;

describe("Slack", () => {
  it("escapes what Slack reads as markup, and links the addresses", () => {
    assert.strictEqual(escapedForSlack("<!here> & <@U1>"), "&lt;!here&gt; &amp; &lt;@U1&gt;");
    assert.strictEqual(
      linkedForSlack(escapedForSlack("See https://peal.example.")),
      "See <https://peal.example>.",
    );
  });

  it.effect(
    "sends the member to Slack's page with the bot's scopes, and installs on the channel picked there",
    () =>
      Effect.gen(function* () {
        const { signIn, reached, slack } = yield* installed;
        const started = yield* signIn.start({
          state: "synthetic-state",
          redirectUri,
          server: null,
        });
        const url = new URL(started.url);
        assert.strictEqual(url.origin + url.pathname, `${origin}/oauth/v2/authorize`);
        assert.strictEqual(
          url.searchParams.get("scope"),
          "incoming-webhook,chat:write,chat:write.public,files:write",
        );
        assert.strictEqual(url.searchParams.get("state"), "synthetic-state");
        assert.strictEqual(reached.platformAccountId, "T0SYNTH/C0SYNTH");
        assert.strictEqual(reached.handle, "#general");
        assert.strictEqual(reached.displayName, "Synthetic team");
        assert.strictEqual(reached.secret.accessToken, slackBotToken);
        assert.deepStrictEqual(reached.lifetime, { _tag: "Lasting" });
        assert.isUndefined(slack.requests()[0]?.fields["authorization"]);
      }),
  );

  it.effect("refuses a direct message picked on Slack's page, and a code Slack refuses", () =>
    Effect.gen(function* () {
      const { signIn } = yield* setUp();
      const dm = yield* signIn
        .complete({ code: "synthetic-dm", redirectUri, kept: "", server: null })
        .pipe(Effect.flip);
      assert.strictEqual(reasonOf(dm), "chatKindNotSupported");
      const bad = yield* signIn
        .complete({ code: "not-a-code", redirectUri, kept: "", server: null })
        .pipe(Effect.flip);
      assert.strictEqual(reasonOf(bad), "failed");
    }),
  );

  it.effect(
    "a text goes out escaped, previews off unless the options ask, linked by its permalink",
    () =>
      Effect.gen(function* () {
        const { adapter, secret, slack } = yield* installed;
        const textCall = yield* callOf(secret, "key-text", {
          media: [],
          text: "Hi <!channel> & all",
        });
        const outcome = yield* adapter.publish(textCall);
        const [message] = slack.posted();
        assert.strictEqual(
          outcome._tag === "Live" ? outcome.platformPostId : null,
          `C0SYNTH/${message?.ts}`,
        );
        assert.include(
          outcome._tag === "Live" ? (outcome.permalink ?? "") : "",
          "https://synthetic.slack.test/archives/C0SYNTH/",
        );
        assert.strictEqual(message?.text, "Hi &lt;!channel&gt; &amp; all");
        assert.strictEqual(message?.fields["unfurl_links"], "false");
        const unfurlCall = yield* callOf(secret, "key-unfurl", {
          media: [],
          options: { platform: "slack", unfurlLinks: true },
        });
        yield* adapter.publish(unfurlCall);
        assert.strictEqual(slack.posted()[1]?.fields["unfurl_links"], "true");
      }),
  );

  it.effect(
    "an image is uploaded privately to Slack's upload host, then shown by the message's blocks",
    () =>
      Effect.gen(function* () {
        const { adapter, secret, slack } = yield* installed;
        const call = yield* callOf(secret, "key-image");
        const outcome = yield* adapter.publish(call);
        const [id] = [...slack.uploaded().keys()];
        assert.strictEqual(slack.uploaded().get(id ?? "")?.completed, true);
        assert.isAbove(slack.uploaded().get(id ?? "")?.bytes ?? 0, 0);
        const complete = slack
          .requests()
          .find((request) => request.method === "files.completeUploadExternal");
        assert.isUndefined(complete?.fields["channel_id"]);
        const blocks = JSON.parse(slack.posted()[0]?.fields["blocks"] ?? "[]") as ReadonlyArray<{
          readonly type: string;
          readonly alt_text?: string;
          readonly slack_file?: { readonly id: string | undefined };
        }>;
        assert.deepStrictEqual(blocks[1], {
          type: "image",
          alt_text: "A synthetic pixel",
          slack_file: { id },
        });
        assert.isTrue(outcome._tag === "Live" && outcome.platformPostId.endsWith(`/${id}`));
      }),
  );

  it.effect("an upload address on another host is never sent the bytes", () =>
    Effect.gen(function* () {
      const { adapter, signIn, slack } = yield* setUp({ uploads: "https://other.slack.test" });
      const [reached] = yield* signIn.complete({
        code: "synthetic-code",
        redirectUri,
        kept: "",
        server: null,
      });
      const call = yield* callOf(
        reached?.secret ?? { accessToken: "", refreshToken: null },
        "key-host",
      );
      const refused = yield* adapter.publish(call).pipe(Effect.flip);
      assert.strictEqual(codeOf(refused), "uploadHost");
      assert.strictEqual(slack.posted().length, 0);
    }),
  );

  it.effect(
    "images Slack has not scanned yet are posted again after a wait; still refused, they are deleted",
    () =>
      Effect.gen(function* () {
        const { adapter, secret, slack } = yield* installed;
        slack.notReady(1);
        const scanCall = yield* callOf(secret, "key-scan");
        const scanned = yield* adapter.publish(scanCall);
        assert.strictEqual(scanned._tag, "Live");
        slack.notReady(5);
        const refusedCall = yield* callOf(secret, "key-scan-refused");
        const refused = yield* adapter.publish(refusedCall).pipe(Effect.flip);
        assert.strictEqual(codeOf(refused), "slack:invalid_blocks");
        assert.strictEqual([...slack.uploaded().values()].filter((file) => file.deleted).length, 1);
      }),
  );

  it.effect("a later part replies in the first part's thread", () =>
    Effect.gen(function* () {
      const { adapter, secret, slack } = yield* installed;
      const rootCall = yield* callOf(secret, "key-root", { media: [] });
      const first = yield* adapter.publish(rootCall);
      const root = first._tag === "Live" ? first.platformPostId : "";
      const replyCall = yield* callOf(secret, "key-reply", {
        media: [],
        replyTo: { parent: root, root },
      });
      yield* adapter.publish(replyCall);
      assert.strictEqual(slack.posted()[1]?.fields["thread_ts"], slack.posted()[0]?.ts);
    }),
  );

  it.effect(
    "a message whose answer was lost is unknown and never sent again; a refused token and a channel gone are told",
    () =>
      Effect.gen(function* () {
        const { adapter, secret, slack, http } = yield* installed;
        const call = yield* callOf(secret, "key-lost", { media: [] });
        yield* http.next(
          origin,
          (request) => request.path.endsWith("chat.postMessage"),
          "loseAnswer",
        );
        const published = yield* adapter.publish(call);
        assert.deepStrictEqual(published, {
          _tag: "Unknown",
          reason: "noResponse",
        });
        const resumed = yield* adapter.resume(call);
        assert.deepStrictEqual(resumed, {
          _tag: "Unknown",
          reason: "noResponse",
        });
        assert.strictEqual(slack.posted().length, 1);
        const goneCall = yield* callOf(
          { ...secret, account: { id: "T0SYNTH/C0GONE", server: null } },
          "key-gone",
          { media: [] },
        );
        const gone = yield* adapter.publish(goneCall).pipe(Effect.flip);
        assert.strictEqual(codeOf(gone), "cannotPost");
        slack.revoke();
        const revokedCall = yield* callOf(secret, "key-revoked", { media: [] });
        const refused = yield* adapter.publish(revokedCall).pipe(Effect.flip);
        assert.strictEqual(refused._tag, "TokenRefused");
      }),
  );

  it.effect("a message is edited, its images kept, and deleted with them; one gone says so", () =>
    Effect.gen(function* () {
      const { adapter, secret, slack } = yield* installed;
      const grant = { socialAccountId, secret };
      const call = yield* callOf(secret, "key-change");
      const live = yield* adapter.publish(call);
      const platformPostId = live._tag === "Live" ? live.platformPostId : "";
      yield* (
        adapter.edit?.({ grant, platformPostId, resumed: false, text: "Edited & synthetic" }) ??
          Effect.void
      );
      const update = slack.requests().find((request) => request.method === "chat.update");
      assert.strictEqual(update?.fields["text"], "Edited &amp; synthetic");
      assert.include(update?.fields["blocks"] ?? "", "slack_file");
      const removed = yield* (
        adapter.remove?.({ grant, platformPostId, resumed: false }) ?? Effect.succeed(null)
      );
      assert.deepStrictEqual(removed, { alreadyGone: false });
      assert.isTrue([...slack.uploaded().values()].every((file) => file.deleted));
      const removedAgain = yield* (
        adapter.remove?.({ grant, platformPostId, resumed: true }) ?? Effect.succeed(null)
      );
      assert.deepStrictEqual(removedAgain, { alreadyGone: true });
      const other = yield* (
        adapter.remove?.({ grant, platformPostId: "C0OTHER/1700000000.000001", resumed: false }) ??
        Effect.void
      ).pipe(Effect.flip);
      assert.strictEqual(codeOf(other), "invalidPlatformId");
    }),
  );
});
