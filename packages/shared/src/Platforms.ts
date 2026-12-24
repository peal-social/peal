import * as Schema from "effect/Schema";

/** The 8 social networks supported in Peal V2. */
export const SocialPlatform = Schema.Literals([
  "linkedin",
  "x",
  "instagram",
  "facebook",
  "tiktok",
  "youtube",
  "threads",
  "bluesky",
]).annotate({
  description: "One of the 8 social publishing platforms supported by Peal.",
  identifier: "SocialPlatform",
});
export type SocialPlatform = typeof SocialPlatform.Type;

export const allSocialPlatforms: readonly SocialPlatform[] = [
  "linkedin",
  "x",
  "instagram",
  "facebook",
  "tiktok",
  "youtube",
  "threads",
  "bluesky",
];

/** Longest ID or link of a published post Peal keeps, in UTF-16 code units. */
export const maxPlatformPostIdLength = 1024;

/** Sign-in variant when a platform has distinct publishing/comment permissions by OAuth flow. */
export const SocialLoginKind = Schema.Literals([
  "instagramLogin",
  "facebookLogin",
  "unifiedLogin",
  "linkedinProfile",
  "linkedinPage",
]).annotate({
  description:
    "OAuth flow variant when platform permissions differ (for example LinkedIn personal profile vs. company page).",
  identifier: "SocialLoginKind",
});
export type SocialLoginKind = typeof SocialLoginKind.Type;

/** Media MIME types stored and uploaded without lossy cloud re-encoding. */
export const MediaType = Schema.Literals([
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4",
  "video/quicktime",
  "application/pdf",
]).annotate({
  description: "Supported media MIME types across Peal's 8 social platforms.",
  identifier: "MediaType",
});
export type MediaType = typeof MediaType.Type;

/** Headers a browser sends with every file it uploads to media storage. The bucket has to allow them. */
export const mediaUploadHeaders = ["content-length", "content-type", "if-none-match"] as const;

/** High-level media category for platform compatibility checks. */
export type MediaKind = "document" | "image" | "video";

/** Live platform capability rollout state evaluated from PostHog (Cloud) or self-host config. */
export const PlatformCapabilityState = Schema.Literals([
  "ga_cloud",
  "beta_testers",
  "byo_only",
  "disabled",
]).annotate({
  description:
    "Platform availability state: `ga_cloud`, `beta_testers`, `byo_only` (bring-your-own OAuth app), or `disabled`.",
  identifier: "PlatformCapabilityState",
});
export type PlatformCapabilityState = typeof PlatformCapabilityState.Type;

/** How credentials were supplied for a connected social or ad account. */
export const CredentialsMode = Schema.Literals([
  "managed_oauth",
  "byo_credentials",
  "app_password",
]).annotate({
  description:
    "Credential provisioning mode: managed OAuth app, bring-your-own OAuth credentials, or Bluesky app password.",
  identifier: "CredentialsMode",
});
export type CredentialsMode = typeof CredentialsMode.Type;

export const mediaKindOf = (type: MediaType): MediaKind => {
  if (type.startsWith("image/")) {
    return "image";
  }

  if (type.startsWith("video/")) {
    return "video";
  }

  return "document";
};
