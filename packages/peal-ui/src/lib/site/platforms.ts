import { AdNetworkSchema } from "peal-contract/ad-network";
import type { AdNetwork } from "peal-contract/ad-network";
import {
  ChannelPlatformSchema,
  ChatPlatformSchema,
  SitePlatformSchema,
} from "peal-contract/platform";
import type { ChannelPlatform } from "peal-contract/platform";
import {
  siBluesky,
  siDevdotto,
  siDiscord,
  siFacebook,
  siGithub,
  siGoogleads,
  siHashnode,
  siInstagram,
  siMastodon,
  siMeta,
  siPinterest,
  siReddit,
  siSnapchat,
  siTelegram,
  siThreads,
  siTiktok,
  siWhatsapp,
  siWordpress,
  siX,
  siYoutube,
} from "simple-icons";
import type { SimpleIcon } from "simple-icons";
import type { SiteMark } from "../../effect/site-types";
import { googleBusinessProfile, linkedin, microsoft, slack } from "../brand-marks";
import type { OneColourMark } from "../brand-marks";

// The header's Platforms menu: every platform a channel connects to and
// every ad network, from the contract's own lists, so one Peal adds shows
// up by itself (its entry below is then required to compile).

const markOf = (icon: SimpleIcon): SiteMark => ({
  kind: "path",
  path: icon.path,
});

// Brands simple-icons does not hold take peal-ui's brand marks, from the
// files their owners publish, in one colour as the rest.
const ownMark = ({ fillRule, path, viewBox }: OneColourMark): SiteMark => ({
  fillRule,
  kind: "path",
  path,
  viewBox,
});

export const githubMark = markOf(siGithub);

export const discordMark = markOf(siDiscord);

export const telegramMark = markOf(siTelegram);

export const slackMark = ownMark(slack);

export type PlatformGroup = "ads" | "blog" | "chat" | "social";

/** The menu's groups, in the order it shows them. */
export const platformGroups: readonly PlatformGroup[] = ["social", "chat", "ads", "blog"];

export interface PlatformEntry {
  /** Its page below the docs' root. */
  readonly docs: string;
  readonly group: PlatformGroup;
  readonly mark: SiteMark;
  /** Its own name, the same in every language. */
  readonly name: string;
}

const wordpress: Omit<PlatformEntry, "group"> = {
  docs: "peal-creative/channels/platforms/wordpress",
  mark: markOf(siWordpress),
  name: "WordPress",
};

// Both kinds of WordPress site are one entry, whose page leads to each.
const channelEntries: Readonly<Record<ChannelPlatform, Omit<PlatformEntry, "group">>> = {
  bluesky: {
    docs: "peal-creative/channels/platforms/bluesky",
    mark: markOf(siBluesky),
    name: "Bluesky",
  },
  devto: {
    docs: "peal-creative/channels/platforms/devto",
    mark: markOf(siDevdotto),
    name: "DEV",
  },
  discord: {
    docs: "peal-creative/channels/platforms/discord",
    mark: discordMark,
    name: "Discord",
  },
  facebook: {
    docs: "peal-creative/channels/platforms/facebook",
    mark: markOf(siFacebook),
    name: "Facebook",
  },
  googleBusiness: {
    docs: "peal-creative/channels/platforms/google-business",
    mark: ownMark(googleBusinessProfile),
    name: "Google Business Profile",
  },
  hashnode: {
    docs: "peal-creative/channels/platforms/hashnode",
    mark: markOf(siHashnode),
    name: "Hashnode",
  },
  instagram: {
    docs: "peal-creative/channels/platforms/instagram",
    mark: markOf(siInstagram),
    name: "Instagram",
  },
  linkedin: {
    docs: "peal-creative/channels/platforms/linkedin",
    mark: ownMark(linkedin),
    name: "LinkedIn",
  },
  mastodon: {
    docs: "peal-creative/channels/platforms/mastodon",
    mark: markOf(siMastodon),
    name: "Mastodon",
  },
  pinterest: {
    docs: "peal-creative/channels/platforms/pinterest",
    mark: markOf(siPinterest),
    name: "Pinterest",
  },
  slack: {
    docs: "peal-creative/channels/platforms/slack",
    mark: slackMark,
    name: "Slack",
  },
  snapchat: {
    docs: "peal-creative/channels/platforms/snapchat",
    mark: markOf(siSnapchat),
    name: "Snapchat",
  },
  telegram: {
    docs: "peal-creative/channels/platforms/telegram",
    mark: telegramMark,
    name: "Telegram",
  },
  threads: {
    docs: "peal-creative/channels/platforms/threads",
    mark: markOf(siThreads),
    name: "Threads",
  },
  tiktok: {
    docs: "peal-creative/channels/platforms/tiktok",
    mark: markOf(siTiktok),
    name: "TikTok",
  },
  whatsapp: {
    docs: "peal-creative/channels/platforms/whatsapp",
    mark: markOf(siWhatsapp),
    name: "WhatsApp",
  },
  wordpress,
  wordpressCom: wordpress,
  x: { docs: "peal-creative/channels/platforms/x", mark: markOf(siX), name: "X" },
  youtube: {
    docs: "peal-creative/channels/platforms/youtube",
    mark: markOf(siYoutube),
    name: "YouTube",
  },
};

const adEntries: Readonly<Record<AdNetwork, Omit<PlatformEntry, "group">>> = {
  google: {
    docs: "peal-creative/engage/ads",
    mark: markOf(siGoogleads),
    name: "Google Ads",
  },
  linkedin: {
    docs: "peal-creative/engage/ads",
    mark: ownMark(linkedin),
    name: "LinkedIn Ads",
  },
  meta: {
    docs: "peal-creative/engage/ads",
    mark: markOf(siMeta),
    name: "Meta ads",
  },
  microsoft: {
    docs: "peal-creative/engage/ads",
    mark: ownMark(microsoft),
    name: "Microsoft Ads",
  },
  pinterest: {
    docs: "peal-creative/engage/ads",
    mark: markOf(siPinterest),
    name: "Pinterest Ads",
  },
  reddit: {
    docs: "peal-creative/engage/ads",
    mark: markOf(siReddit),
    name: "Reddit Ads",
  },
  snapchat: {
    docs: "peal-creative/engage/ads",
    mark: markOf(siSnapchat),
    name: "Snapchat Ads",
  },
  tiktok: {
    docs: "peal-creative/engage/ads",
    mark: markOf(siTiktok),
    name: "TikTok Ads",
  },
  x: { docs: "peal-creative/engage/ads", mark: markOf(siX), name: "X Ads" },
};

// The contract's chats are those connected with a pasted secret; Slack is
// a chat too, connected by signing in.
const signInChats: ReadonlySet<ChannelPlatform> = new Set<ChannelPlatform>(["slack", "whatsapp"]);

const groupOf = (platform: ChannelPlatform): PlatformGroup => {
  if (ChatPlatformSchema.literals.some((chat) => chat === platform) || signInChats.has(platform)) {
    return "chat";
  }

  return SitePlatformSchema.literals.some((site) => site === platform) ? "blog" : "social";
};

const channels = ChannelPlatformSchema.literals.map((platform) => ({
  ...channelEntries[platform],
  group: groupOf(platform),
}));

/**
 * Every entry of the Platforms menu, in the contract's order, once each:
 * the channels' platforms, then the ad networks.
 */
export const siteEntries: readonly PlatformEntry[] = [
  ...channels.filter(
    (entry, index) => channels.findIndex((other) => other.docs === entry.docs) === index,
  ),
  ...AdNetworkSchema.literals.map((network) => ({
    ...adEntries[network],
    group: "ads" as const,
  })),
];

/** The menu's entry for a channel's platform. */
export const entryOf = (platform: ChannelPlatform) => channelEntries[platform];

/** The menu's entry for an ad network. */
export const adEntryOf = (network: AdNetwork) => adEntries[network];
