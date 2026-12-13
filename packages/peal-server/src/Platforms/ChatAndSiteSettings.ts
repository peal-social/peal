import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import type { AnyAdapter } from "./Adapter.ts";
import { devtoAccount } from "./DevTo/DevTo.ts";
import { defaultDevToApi, type DevToSettings } from "./DevTo/DevTo.ts";
import { discordAdapter } from "./Discord/DiscordAdapter.ts";
import type { DiscordSettings } from "./Discord/DiscordAdapter.ts";
import { defaultDiscordApi } from "./Discord/Webhook.ts";
import { hashnodeAccount } from "./Hashnode/Hashnode.ts";
import { defaultHashnodeApi, type HashnodeSettings } from "./Hashnode/Hashnode.ts";
import { oauthClientOf } from "./OAuthCode.ts";
import { slackAdapter } from "./Slack/SlackAdapter.ts";
import { defaultSlackApi, defaultSlackUploads, type SlackSettings } from "./Slack/SlackAdapter.ts";
import { defaultTelegramApi } from "./Telegram/Bot.ts";
import { telegramAdapter } from "./Telegram/TelegramAdapter.ts";
import type { TelegramSettings } from "./Telegram/TelegramAdapter.ts";
import { wordpressAccount, wordpressComAccount } from "./WordPress/WordPressAccount.ts";
import type { WordPressComSettings } from "./WordPress/WordPressAccount.ts";
import { defaultWordPressComApi } from "./WordPress/WordPressApi.ts";

// The settings of the chats (Telegram, Discord, Slack) and the blog sites
// (WordPress, WordPress.com, DEV, Hashnode). The chats a member connects
// with a secret of their own, and the sites a member connects with a key
// or a password, need nothing of the operator: they are always offered.
// Slack and WordPress.com install the operator's app: offered only when
// both its halves are set, and one alone stops the server. Each API's
// address can be pointed elsewhere (a proxy, a test's fake): the
// platforms' own by default. Every address goes through the outbound
// guard all the same.

const apiUrl = (name: string, fallback: string) =>
  Config.String(name).pipe(
    Config.withDefault(fallback),
    Config.map((value) => (value.trim() === "" ? fallback : value.trim())),
  );

/** `TELEGRAM_API_URL`: the Bot API, `https://api.telegram.org` by default. */
export const telegramSettings: Effect.Effect<TelegramSettings, Config.ConfigError> = Effect.gen(
  function* () {
    return { api: yield* apiUrl("TELEGRAM_API_URL", defaultTelegramApi) };
  },
);

/** `DISCORD_API_URL`: Discord's API with its version, `https://discord.com/api/v10` by default. */
export const discordSettings: Effect.Effect<DiscordSettings, Config.ConfigError> = Effect.gen(
  function* () {
    return { api: yield* apiUrl("DISCORD_API_URL", defaultDiscordApi) };
  },
);

/**
 * Slack's settings, or null when Slack is not offered: `SLACK_CLIENT_ID`
 * and `SLACK_CLIENT_SECRET`, the operator's app (with an incoming webhook
 * and the bot scopes `chat:write`, `chat:write.public`, `files:write`);
 * `SLACK_API_URL`, the Web API (`https://slack.com/api`).
 */
export const slackSettings: Effect.Effect<SlackSettings | null, Config.ConfigError> = Effect.gen(
  function* () {
    const client = yield* oauthClientOf("SLACK");
    if (client === null) return null;
    const api = yield* apiUrl("SLACK_API_URL", defaultSlackApi);
    const inboxMessages = yield* Config.String("PEAL_INBOX_MESSAGES").pipe(Config.withDefault(""));

    const inbox = inboxMessages.split(",").some((name) => name.trim() === "slack");
    return {
      clientId: client.clientId,
      clientSecret: client.clientSecret,
      api,
      uploads: defaultSlackUploads,
      inbox,
    };
  },
);

/** `WORDPRESS_COM_API_URL`: WordPress.com's API, `https://public-api.wordpress.com` by default. */
export const wordpressComApi: Effect.Effect<string, Config.ConfigError> = apiUrl(
  "WORDPRESS_COM_API_URL",
  defaultWordPressComApi,
);

/**
 * WordPress.com's sign-in, or null when it is not offered:
 * `WORDPRESS_COM_CLIENT_ID` and `WORDPRESS_COM_CLIENT_SECRET`, the
 * operator's app (developer.wordpress.com/apps).
 */
export const wordpressComSettings: Effect.Effect<WordPressComSettings | null, Config.ConfigError> =
  Effect.gen(function* () {
    const client = yield* oauthClientOf("WORDPRESS_COM");

    if (client === null) return null;
    return { client, api: yield* wordpressComApi };
  });

/** `DEVTO_API_URL`: DEV's API, `https://dev.to` by default. */
export const devtoSettings: Effect.Effect<DevToSettings, Config.ConfigError> = Effect.gen(
  function* () {
    return { api: yield* apiUrl("DEVTO_API_URL", defaultDevToApi) };
  },
);

/** `HASHNODE_API_URL`: Hashnode's GraphQL API, `https://gql-beta.hashnode.com/` by default. */
export const hashnodeSettings: Effect.Effect<HashnodeSettings, Config.ConfigError> = Effect.gen(
  function* () {
    return { api: yield* apiUrl("HASHNODE_API_URL", defaultHashnodeApi) };
  },
);

/**
 * The chats' adapters and the sites' accounts for the platform registry
 * (`RealPlatforms`), in Peal's order: Discord, Telegram and Slack (when its
 * app is set), then WordPress, WordPress.com (when its app is set), DEV
 * and Hashnode. The sites' own calls are the blogs model's (`RealSites`).
 */
export const chatAndSiteAccounts = Effect.gen(function* () {
  const discordConfig = yield* discordSettings;
  const discord = yield* discordAdapter(discordConfig);
  const telegramConfig = yield* telegramSettings;
  const telegram = yield* telegramAdapter(telegramConfig);
  const accounts: Array<AnyAdapter> = [discord, telegram];
  const slack = yield* slackSettings;
  if (slack !== null) {
    const adapter = yield* slackAdapter(slack);
    accounts.push(adapter);
  }
  const wordpress = yield* wordpressAccount;
  accounts.push(wordpress);
  const com = yield* wordpressComSettings;
  if (com !== null) {
    const account = yield* wordpressComAccount(com);
    accounts.push(account);
  }
  const devtoConfig = yield* devtoSettings;
  const devto = yield* devtoAccount(devtoConfig);
  const hashnodeConfig = yield* hashnodeSettings;
  const hashnode = yield* hashnodeAccount(hashnodeConfig);
  accounts.push(devto, hashnode);

  return accounts;
});
