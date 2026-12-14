import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { Login, Platform } from "peal-domain-social-accounts/Platform";
import { t, type MessageKey } from "#lib/i18n";

export interface PlatformMeta {
  readonly label: string;
  readonly color: string;
}

/**
 * Display labels and brand accent dots for every supported Peal platform.
 * Shared across Posts, Channels, Calendar, Inbox, and Connect flows.
 */
export const platformMeta: Readonly<Record<Platform, PlatformMeta>> = {
  instagram: { label: "Instagram", color: "#e1306c" },
  linkedin: { label: "LinkedIn", color: "#0a66c2" },
  x: { label: "X", color: "#71767b" },
  youtube: { label: "YouTube", color: "#ff3b30" },
  bluesky: { label: "Bluesky", color: "#1185fe" },
  mastodon: { label: "Mastodon", color: "#6364ff" },
  threads: { label: "Threads", color: "#6b7280" },
  facebook: { label: "Facebook", color: "#1877f2" },
  tiktok: { label: "TikTok", color: "#ff2d55" },
  pinterest: { label: "Pinterest", color: "#e60023" },
  googleBusiness: { label: "Google Business", color: "#4285f4" },
  discord: { label: "Discord", color: "#5865f2" },
  telegram: { label: "Telegram", color: "#26a5e4" },
  slack: { label: "Slack", color: "#4a154b" },
  snapchat: { label: "Snapchat", color: "#d4b300" },
  whatsapp: { label: "WhatsApp", color: "#25d366" },
  wordpress: { label: "WordPress", color: "#21759b" },
  devto: { label: "Dev.to", color: "#6b7280" },
  hashnode: { label: "Hashnode", color: "#2962ff" },
  wordpressCom: { label: "WordPress.com", color: "#21759b" },
};

export const platformOrder: ReadonlyArray<Platform> = Platform.literals;

const loginDisplayKey: Readonly<Record<Login, MessageKey>> = {
  instagramLogin: "connect.login.instagramLogin",
  facebookLogin: "connect.login.facebookLogin",
  unifiedLogin: "connect.login.unifiedLogin",
  linkedinProfile: "connect.login.linkedinProfile",
  linkedinPage: "connect.login.linkedinPage",
};

export const loginDisplayLabel = (login: Login): string => t(loginDisplayKey[login]);

/** Compact uppercase identifier chip for post/account rows. */
export const shortEntityCode = (id: string): string =>
  (id.length > 8 ? id.slice(0, 8) : id).toUpperCase();

/** Formats a platform handle cleanly without doubling `@` or mangling URLs / `#channels`. */
export const formatHandle = (handle: string): string => {
  const trimmed = handle.trim();
  if (trimmed === "") {
    return "";
  }
  if (
    trimmed.startsWith("@") ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://")
  ) {
    return trimmed;
  }
  return `@${trimmed}`;
};

/** Resolves the primary human-readable title + dot color for a roster entry. */
export const channelTitleOfEntry = (entry: RosterEntry): string => {
  const label = (entry.label ?? "").trim();
  if (label !== "") {
    return label;
  }
  const displayName = (entry.displayName ?? "").trim();
  if (displayName !== "") {
    return displayName;
  }
  const formatted = formatHandle(entry.handle);
  return formatted !== "" ? formatted : platformMeta[entry.platform].label;
};

export interface ChannelSummary {
  readonly label: string;
  readonly color: string;
  readonly platform: Platform | null;
}

/** Looks up a social account's summary label, color & platform from the live workspace roster. */
export const channelSummaryOf = (
  accountId: string,
  roster: Readonly<Record<string, RosterEntry>>,
): ChannelSummary => {
  const entry = roster[accountId];
  if (entry === undefined) {
    return {
      label: shortEntityCode(accountId),
      color: "#9699a3",
      platform: null,
    };
  }
  return {
    label: channelTitleOfEntry(entry),
    color: platformMeta[entry.platform].color,
    platform: entry.platform,
  };
};

/**
 * Normalizes the `/connect/:platform/callback` route param (`wordpress-com`
 * maps to `"wordpressCom"` to match `ConnectFlow.callbackPath`) into a typed `Platform`.
 */
export const normalizeCallbackPlatform = (raw: string): Platform | null => {
  const normalized = raw === "wordpress-com" ? "wordpressCom" : raw;
  const decoded = Schema.decodeUnknownOption(Platform)(normalized);
  return Option.isSome(decoded) ? decoded.value : null;
};

/** Safe lookup of platform display metadata for any platform string. */
export const platformMetaOf = (platform: string): PlatformMeta => {
  const decoded = Schema.decodeUnknownOption(Platform)(platform);
  return Option.isSome(decoded)
    ? platformMeta[decoded.value]
    : { label: platform, color: "#9699a3" };
};

/** Returns a safe `https:` or `http:` URL string, or `null` for any other scheme. */
export const webAddress = (raw: string | null | undefined): string | null => {
  if (raw === undefined || raw === null || raw.trim() === "") {
    return null;
  }
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
};
