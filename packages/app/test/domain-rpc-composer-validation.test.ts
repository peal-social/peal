import { describe, expect, it } from "@effect/vitest";
import type { MediaType } from "@peal/shared/Platforms";
import { validatePostForTarget } from "@peal/shared/PostText";
import { buildPostPartsAndTargets } from "../src/api/DomainRpcClient.ts";
import type { SampleConnection } from "../src/state/WorkspaceData.ts";

const sampleConnections: readonly SampleConnection[] = [
  {
    expiresInDays: null,
    handle: "@northstar",
    health: "connected",
    id: "soc_x_1",
    name: "Northstar on X",
    platform: "x",
    xAnalyticsOptIn: false,
  },
  {
    expiresInDays: null,
    handle: "northstar-co",
    health: "connected",
    id: "soc_li_1",
    name: "Northstar LinkedIn",
    platform: "linkedin",
    xAnalyticsOptIn: false,
  },
  {
    expiresInDays: null,
    handle: "@northstar",
    health: "connected",
    id: "soc_tt_1",
    name: "Northstar TikTok",
    platform: "tiktok",
    xAnalyticsOptIn: false,
  },
  {
    expiresInDays: null,
    handle: "@northstar",
    health: "connected",
    id: "soc_ig_1",
    name: "Northstar IG",
    platform: "instagram",
    xAnalyticsOptIn: false,
  },
];

const validateBuiltTargets = (
  built: ReturnType<typeof buildPostPartsAndTargets>,
  mediaTypesById: ReadonlyMap<string, MediaType> = new Map(),
) =>
  built.targets.flatMap((target) => {
    const effectiveParts = target.overrideParts ?? built.parts;

    return validatePostForTarget({
      firstComment: target.firstComment,
      options: target.options,
      parts: effectiveParts.map((part) => ({
        media: part.mediaIds.map((mediaId) => ({
          byteSize: 1024,
          contentType: mediaTypesById.get(mediaId) ?? "image/jpeg",
        })),
        text: part.text,
      })),
      platform: target.platform,
    });
  });

describe("composer buildPostPartsAndTargets compatibility with SchedulePost validation", () => {
  it("produces zero validation errors for X + LinkedIn with both thread reply and first comment", () => {
    const built = buildPostPartsAndTargets({
      connections: sampleConnections,
      firstComment: "Full launch notes in the comments",
      instagramFormat: "feed",
      mediaIds: [],
      platforms: ["x", "linkedin"],
      text: "We just launched our winter menu.",
      threadFollowUp: "Thread reply for X followers",
      tiktokMode: "draftInbox",
      xOverrideText: "",
      xThreadFollowUpOverride: null,
    });

    expect(validateBuiltTargets(built)).toEqual([]);
  });

  it("produces zero validation errors for X + TikTok video with thread reply", () => {
    const built = buildPostPartsAndTargets({
      connections: sampleConnections,
      instagramFormat: "feed",
      mediaIds: ["med_video_1"],
      platforms: ["x", "tiktok"],
      text: "Launch video",
      threadFollowUp: "Reply on X only",
      tiktokMode: "draftInbox",
      xOverrideText: "",
      xThreadFollowUpOverride: null,
    });

    expect(validateBuiltTargets(built, new Map([["med_video_1", "video/mp4"]]))).toEqual([]);
  });

  it("drops first comment for Instagram story so SchedulePost validation passes", () => {
    const built = buildPostPartsAndTargets({
      connections: sampleConnections,
      firstComment: "Link in bio",
      instagramFormat: "story",
      mediaIds: ["med_img_1"],
      platforms: ["instagram"],
      text: "Behind the scenes",
      threadFollowUp: "",
      tiktokMode: "draftInbox",
      xOverrideText: "",
      xThreadFollowUpOverride: null,
    });

    expect(built.targets[0]?.firstComment).toBeUndefined();
    expect(validateBuiltTargets(built, new Map([["med_img_1", "image/jpeg"]]))).toEqual([]);
  });
});
