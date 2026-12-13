import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Platform } from "peal-domain-inbox/Platform";
import { secretOrStandIn } from "../DeployStandIns.ts";
import { humanAgentConfig } from "../Platforms/Meta/MetaSettings.ts";
import { isLoopback, publicUrlConfig } from "../PublicUrl.ts";

const isPlatform = Schema.is(Platform);

/**
 * The operator's switches for the inbox, read once when the server starts:
 *
 * - `PEAL_INBOX_PLATFORMS`: the platforms whose comments and reviews are
 *   read, comma-separated (none by default: a thread of another platform
 *   ends `unsupported`).
 * - `PEAL_INBOX_MESSAGES`: the platforms whose direct messages are read
 *   (`mastodon`, `bluesky`, `facebook`, `instagram`; none by default).
 * - `PEAL_INBOX_DIGEST_KEY`: the key of the digest that stands for a
 *   comment's author (`authorKey`), so automations answer a person once
 *   without keeping who they are. Generated with the stack's other secrets.
 * - `META_APP_SECRET` and `META_WEBHOOK_VERIFY_TOKEN`: what Meta's events
 *   route checks; unset, the route answers 404.
 *
 * An unknown platform's name stops the server.
 */
export class InboxSettings extends Context.Service<
  InboxSettings,
  {
    readonly platforms: ReadonlySet<Platform>;
    readonly messages: ReadonlySet<Platform>;
    readonly digestKey: Redacted.Redacted<string>;
    readonly meta: {
      readonly appSecret: Redacted.Redacted<string>;
      readonly verifyToken: Redacted.Redacted<string>;
      /** Instagram Login's app secret (`INSTAGRAM_APP_SECRET`), which may sign Instagram's events too. */
      readonly instagramSecret?: Redacted.Redacted<string> | null;
    } | null;
    /** TikTok webhook signing secret (`TIKTOK_WEBHOOK_SECRET`, or fallback `TIKTOK_CLIENT_SECRET`). */
    readonly tiktok?: {
      readonly webhookSecret: Redacted.Redacted<string>;
    } | null;
    /** WhatsApp Business Cloud API webhook signing secret & verify token (with Meta fallbacks). */
    readonly whatsapp?: {
      readonly appSecret: Redacted.Redacted<string>;
      readonly verifyToken: Redacted.Redacted<string>;
    } | null;
    /** Slack Events API signing secret (`SLACK_SIGNING_SECRET`). */
    readonly slack?: {
      readonly signingSecret: Redacted.Redacted<string>;
    } | null;
    /** Whether the server holds Meta's Human Agent feature (`PEAL_META_HUMAN_AGENT`): a person's late answer, in person, may go out tagged. */
    readonly humanAgent?: boolean;
  }
>()("Peal/Inbox/InboxSettings") {}

/** A comma-separated list of platforms; a name that is no platform stops the server. */
const platformsOf = Effect.fn(function* (name: string) {
  const value = yield* Config.String(name).pipe(Config.withDefault(""));
  const names = value
    .split(",")
    .map((each) => each.trim())
    .filter((each) => each !== "");
  const unknown = names.filter((each) => !isPlatform(each));
  if (unknown.length > 0)
    return yield* Effect.die(new Error(`${name} names no such platform: ${unknown.join(", ")}`));

  return new Set(names.filter(isPlatform));
});

/**
 * `PEAL_INBOX_DIGEST_KEY`. Unset, a server answering only on this machine
 * (`PUBLIC_URL` on a loopback host: the local entry, a developer's stage)
 * uses a public synthetic key; one answering at a public name refuses to
 * start, since anyone could recompute its digests from the public key. The
 * App stack generates one for a server's stage (`Docker/RunnerSettings.ts`).
 */
export const digestKeyOf = Effect.gen(function* () {
  const key = yield* secretOrStandIn("PEAL_INBOX_DIGEST_KEY");
  if (Option.isSome(key)) return key.value;
  const publicUrl = yield* publicUrlConfig;
  if (isLoopback(publicUrl)) return Redacted.make("synthetic-inbox-digest-key-for-development");
  return yield* Effect.die(
    new Error(
      `PEAL_INBOX_DIGEST_KEY is not set, and PUBLIC_URL (${publicUrl}) is not this machine's: set a key of your own.`,
    ),
  );
});

export const InboxSettingsLive = Layer.effect(
  InboxSettings,
  Effect.gen(function* () {
    const platforms = yield* platformsOf("PEAL_INBOX_PLATFORMS");
    const messages = yield* platformsOf("PEAL_INBOX_MESSAGES");
    const digestKey = yield* digestKeyOf;
    const appSecret = yield* Config.option(Config.Redacted("META_APP_SECRET"));
    const verifyToken = yield* Config.option(Config.Redacted("META_WEBHOOK_VERIFY_TOKEN"));
    const instagramSecret = yield* Config.option(Config.Redacted("INSTAGRAM_APP_SECRET"));
    const tiktokWebhookSecret = yield* Config.option(Config.Redacted("TIKTOK_WEBHOOK_SECRET"));
    const tiktokClientSecret = yield* Config.option(Config.Redacted("TIKTOK_CLIENT_SECRET"));
    const tiktokSecret = Option.orElse(tiktokWebhookSecret, () => tiktokClientSecret);
    const whatsappAppSecret = yield* Config.option(Config.Redacted("WHATSAPP_APP_SECRET"));
    const waAppSecret = Option.orElse(whatsappAppSecret, () => appSecret);
    const whatsappVerifyToken = yield* Config.option(
      Config.Redacted("WHATSAPP_WEBHOOK_VERIFY_TOKEN"),
    );
    const waVerifyToken = Option.orElse(whatsappVerifyToken, () => verifyToken);
    const slackSigningSecret = yield* Config.option(Config.Redacted("SLACK_SIGNING_SECRET"));

    return InboxSettings.of({
      platforms,
      messages,
      digestKey,
      humanAgent: yield* humanAgentConfig,
      meta:
        appSecret._tag === "Some" && verifyToken._tag === "Some"
          ? {
              appSecret: appSecret.value,
              verifyToken: verifyToken.value,
              instagramSecret: Option.getOrNull(instagramSecret),
            }
          : null,
      tiktok: Option.isSome(tiktokSecret) ? { webhookSecret: tiktokSecret.value } : null,
      whatsapp:
        Option.isSome(waAppSecret) && Option.isSome(waVerifyToken)
          ? { appSecret: waAppSecret.value, verifyToken: waVerifyToken.value }
          : null,
      slack: Option.isSome(slackSigningSecret) ? { signingSecret: slackSigningSecret.value } : null,
    });
  }),
).pipe(Layer.orDie);

/** Settings a test gives: every platform read, a made-up digest key, Meta's route on with made-up secrets. */
export const inboxSettingsFor = (
  options: {
    readonly platforms?: ReadonlyArray<Platform>;
    readonly messages?: ReadonlyArray<Platform>;
  } = {},
) =>
  Layer.succeed(
    InboxSettings,
    InboxSettings.of({
      platforms: new Set(options.platforms ?? Platform.literals),
      messages: new Set(
        options.messages ?? [
          "mastodon",
          "bluesky",
          "facebook",
          "instagram",
          "whatsapp",
          "telegram",
        ],
      ),
      digestKey: Redacted.make("synthetic-inbox-digest-key"),
      meta: {
        appSecret: Redacted.make("synthetic-meta-app-secret"),
        verifyToken: Redacted.make("synthetic-verify-token"),
      },
      tiktok: {
        webhookSecret: Redacted.make("synthetic-tiktok-webhook-secret"),
      },
      whatsapp: {
        appSecret: Redacted.make("synthetic-whatsapp-app-secret"),
        verifyToken: Redacted.make("synthetic-whatsapp-verify-token"),
      },
      slack: {
        signingSecret: Redacted.make("synthetic-slack-signing-secret"),
      },
    }),
  );
