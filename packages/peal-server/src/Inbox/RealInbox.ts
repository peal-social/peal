import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Platform } from "peal-domain-inbox/Platform";
import { blueskyInboxEntry } from "../Platforms/Bluesky/BlueskyInbox.ts";
import { googleInbox } from "../Platforms/Google/GoogleRegistries.ts";
import { linkedinInboxEntry } from "../Platforms/LinkedIn/LinkedInInbox.ts";
import { mastodonInboxEntry } from "../Platforms/Mastodon/MastodonInbox.ts";
import type { MediaFiles } from "../Platforms/MediaFiles.ts";
import { metaInboxEntry } from "../Platforms/Meta/MetaInboxEntry.ts";
import type { PlatformHttp } from "../Platforms/PlatformHttp.ts";
import { slackInboxEntry } from "../Platforms/Slack/SlackInbox.ts";
import { telegramInboxEntry } from "../Platforms/Telegram/TelegramInbox.ts";
import { tiktokInboxEntry } from "../Platforms/TikTok/TikTokInbox.ts";
import { whatsappInboxEntry } from "../Platforms/WhatsApp/WhatsAppInbox.ts";
import { xInboxEntry } from "../Platforms/X/XInbox.ts";
import { type InboxAdapter, InboxPlatforms } from "./InboxPlatforms.ts";

/**
 * The inbox's real adapters, by platform, over the guarded client
 * (`PlatformHttp`) and the media files: what a server that reaches people's
 * accounts runs. Each platform's family adds one entry, built from its own
 * folder (`src/Platforms/<Platform>/<Platform>Inbox.ts`); a platform whose
 * settings are unset is left out, never registered half-configured. A
 * platform without one is unavailable, and nothing is sent.
 */
export const RealInboxPlatforms: Layer.Layer<InboxPlatforms, never, PlatformHttp | MediaFiles> =
  Layer.effect(
    InboxPlatforms,
    Effect.gen(function* () {
      const adapters: Partial<Record<Platform, InboxAdapter>> = yield* Effect.all(
        {
          // One entry per platform, from its own folder: `<platform>: <platform>Adapter(settings)`.
        },
        { concurrency: 1 },
      );
      // Bluesky and Mastodon, from their folders.
      const bluesky = yield* blueskyInboxEntry;
      const mastodon = yield* mastodonInboxEntry;
      Object.assign(adapters, bluesky, mastodon);
      // Facebook Pages, Instagram and Threads, where Meta's apps are set.
      const meta = yield* metaInboxEntry;
      Object.assign(adapters, meta);
      // X and LinkedIn, where their apps are set.
      const x = yield* xInboxEntry;
      const linkedin = yield* linkedinInboxEntry;
      Object.assign(adapters, x, linkedin);
      // YouTube's comments and Google Business Profile's reviews, where their Google clients are set.
      const google = yield* googleInbox;
      Object.assign(adapters, google);
      // TikTok Business comments, where the TikTok app is set.
      const tiktok = yield* tiktokInboxEntry;
      Object.assign(adapters, tiktok);
      // WhatsApp Business Cloud API direct messages, where WhatsApp/Meta app settings are set.
      const whatsapp = yield* whatsappInboxEntry;
      Object.assign(adapters, whatsapp);
      // Telegram Bot direct messages.
      const telegram = yield* telegramInboxEntry;
      Object.assign(adapters, telegram);
      // Slack DMs and bot mention threads, where the Slack app is set.
      const slack = yield* slackInboxEntry;
      Object.assign(adapters, slack);

      return InboxPlatforms.of({ of: (platform) => adapters[platform] });
    }),
  );
