import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { publicUrlConfig } from "../PublicUrl.ts";
import type { AnyAdapter } from "./Adapter.ts";
import { blueskyAdapter } from "./Bluesky/BlueskyAdapter.ts";
import { blueskySettings } from "./Bluesky/BlueskySettings.ts";
import { chatAndSiteAccounts } from "./ChatAndSiteSettings.ts";
import { googleAdapters } from "./Google/GoogleRegistries.ts";
import { linkedinAdapter } from "./LinkedIn/LinkedInAdapter.ts";
import { linkedinSettings } from "./LinkedIn/LinkedInSettings.ts";
import { mastodonAdapter } from "./Mastodon/MastodonAdapter.ts";
import { metaAdapters } from "./Meta/MetaAdapters.ts";
import { metaSettings } from "./Meta/MetaSettings.ts";
import { pinterestAdapter } from "./Pinterest/PinterestAdapter.ts";
import { pinterestSettings } from "./Pinterest/PinterestSettings.ts";
import { PlatformAdapters } from "./Registry.ts";
import { snapchatAdapter } from "./Snapchat/SnapchatAdapter.ts";
import { snapchatSettings } from "./Snapchat/SnapchatSettings.ts";
import { tiktokAdapter } from "./TikTok/TikTokAdapter.ts";
import { tiktokSettings } from "./TikTok/TikTokSettings.ts";
import { whatsappAdapter } from "./WhatsApp/WhatsAppAdapter.ts";
import { whatsappSettings } from "./WhatsApp/WhatsAppSettings.ts";
import { xAdapter } from "./X/XAdapter.ts";
import { xSettings } from "./X/XSettings.ts";

/**
 * The origin the platforms send the browser back to (`PUBLIC_URL`);
 * Bluesky's own settings are `Bluesky/BlueskySettings.ts`.
 */
const settings = Config.all({
  publicUrl: publicUrlConfig,
});

/**
 * The real platforms the server has, in Peal's order: Bluesky and
 * Mastodon so far; the thirteen others are ported onto the same contract
 * (see `AGENTS.md` here). Over `PlatformHttp`, `MediaFiles` and the
 * Mastodon apps' store.
 */
export const RealPlatforms = Layer.effect(
  PlatformAdapters,
  Effect.gen(function* () {
    const { publicUrl } = yield* settings;
    const adapters: Array<AnyAdapter> = [
      yield* blueskyAdapter(yield* blueskySettings),
      yield* mastodonAdapter({ website: publicUrl }),
    ];
    // TikTok and Snapchat, where their apps are set (`TikTok/TikTokSettings.ts`, `Snapchat/SnapchatSettings.ts`).
    const tiktok = yield* tiktokSettings;
    if (tiktok !== null) adapters.push(yield* tiktokAdapter(tiktok));
    const snapchat = yield* snapchatSettings;
    if (snapchat !== null) adapters.push(yield* snapchatAdapter(snapchat));
    // Facebook Pages, Instagram and Threads, where Meta's apps are set (`Meta/MetaSettings.ts`).
    adapters.push(...(yield* metaAdapters(yield* metaSettings)));
    // WhatsApp Business Cloud API, where WhatsApp/Meta app settings are set.
    const whatsapp = yield* whatsappSettings;
    if (whatsapp !== null) adapters.push(yield* whatsappAdapter(whatsapp));
    // YouTube and Google Business Profile, where their Google clients are set (`Google/GoogleSettings.ts`).
    adapters.push(...(yield* googleAdapters));
    // X, LinkedIn and Pinterest, where their apps are set (`X/XSettings.ts`, `LinkedIn/LinkedInSettings.ts`, `Pinterest/PinterestSettings.ts`).
    const x = yield* xSettings;
    if (x !== null) adapters.push(yield* xAdapter(x));
    const linkedin = yield* linkedinSettings;
    if (linkedin !== null) adapters.push(yield* linkedinAdapter(linkedin));
    const pinterest = yield* pinterestSettings;
    if (pinterest !== null) adapters.push(yield* pinterestAdapter(pinterest));
    // Discord, Telegram and Slack, and the blog sites' accounts (`ChatAndSiteSettings.ts`).
    adapters.push(...(yield* chatAndSiteAccounts));

    return PlatformAdapters.of({
      of: (platform) => adapters.find((adapter) => adapter.platform === platform),
      platforms: adapters.map((adapter) => adapter.platform),
    });
  }),
);
