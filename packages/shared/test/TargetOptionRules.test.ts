import { describe, expect, it } from "bun:test";
import {
  blueskyHandlesIn,
  platformRules,
  splitLinkedInMentions,
  threadsTopicTag,
  validateTargetOptions,
  youTubeRecordingTime,
} from "../src/PostText.ts";

const codesOf = (...input: Parameters<typeof validateTargetOptions>) =>
  validateTargetOptions(...input).map(({ code }) => code);

describe("settings a network can't take together", () => {
  it("allows a target without options", () => {
    expect(codesOf(undefined)).toEqual([]);
  });

  it("includes TikTok's disclosure rules", () => {
    expect(codesOf({ platform: "tiktok" })).toEqual(["tiktok_privacy_level_required"]);
  });

  it("lets X share with followers only from a community", () => {
    const code = "x_share_with_followers_needs_community";
    expect(codesOf({ platform: "x", shareWithFollowers: true })).toEqual([code]);
    expect(codesOf({ communityId: "1", platform: "x", shareWithFollowers: true })).toEqual([]);
    expect(codesOf({ platform: "x", shareWithFollowers: false })).toEqual([]);
    expect(codesOf({ platform: "bluesky" })).toEqual([]);
  });

  it("takes a day or a time as YouTube's recording date, and nothing else", () => {
    expect(youTubeRecordingTime("2026-12-01")).toBe("2026-12-01T00:00:00.000Z");
    expect(youTubeRecordingTime("2026-12-01T10:30:00+02:00")).toBe("2026-12-01T08:30:00.000Z");
    for (const recordingDate of ["1 December", "2026-02-31", "2026-12-01 at noon"]) {
      expect(codesOf({ platform: "youtube", recordingDate })).toEqual([
        "youtube_recording_date_invalid",
      ]);
    }
    expect(codesOf({ platform: "youtube", recordingDate: "2026-12-01" })).toEqual([]);
    expect(codesOf({ platform: "youtube" })).toEqual([]);
  });

  it("keeps Instagram's Reel options to a feed post with one video", () => {
    const code = "instagram_option_needs_reel";
    const options = { platform: "instagram", trialReel: "manual" } as const;
    expect(codesOf(options, { mediaTypes: ["video/mp4"] })).toEqual([]);
    expect(codesOf(options)).toEqual([]);
    expect(codesOf(options, { mediaTypes: [] })).toEqual([code]);
    expect(codesOf(options, { mediaTypes: ["image/jpeg"] })).toEqual([code]);
    expect(codesOf(options, { mediaTypes: ["video/mp4", "video/mp4"] })).toEqual([code]);
    expect(codesOf({ ...options, format: "story" }, { mediaTypes: ["video/mp4"] })).toEqual([code]);
    expect(
      codesOf({ platform: "instagram", shareToFeed: true }, { mediaTypes: ["image/jpeg"] }),
    ).toEqual([]);
  });

  it("refuses collaborators on an Instagram story, and an audio name that is too long", () => {
    const collaborators = ["partner"];
    expect(codesOf({ collaborators, format: "story", platform: "instagram" })).toEqual([
      "instagram_story_has_no_collaborators",
    ]);
    expect(
      codesOf({ collaborators, platform: "instagram" }, { mediaTypes: ["image/jpeg"] }),
    ).toEqual([]);
    expect(codesOf({ collaborators: [], format: "story", platform: "instagram" })).toEqual([]);
    expect(codesOf({ audioName: "a".repeat(100), platform: "instagram" })).toEqual([]);
    expect(codesOf({ audioName: "a".repeat(101), platform: "instagram" })).toEqual([
      "instagram_audio_name_too_long",
    ]);
  });

  it("keeps a Threads ghost post to one plain text post", () => {
    const code = "threads_ghost_post_is_text_only";
    const ghost = { isGhostPost: true, platform: "threads" } as const;
    expect(codesOf(ghost)).toEqual([]);
    expect(codesOf(ghost, { mediaTypes: [], partCount: 1 })).toEqual([]);
    expect(codesOf(ghost, { mediaTypes: ["image/png"] })).toEqual([code]);
    expect(codesOf(ghost, { partCount: 2 })).toEqual([code]);
    expect(codesOf({ ...ghost, replyControl: "followers_only" })).toEqual([code]);
    expect(codesOf({ ...ghost, isSpoilerMedia: false, replyControl: "everyone" })).toEqual([]);
    expect(codesOf({ ...ghost, isGhostPost: false }, { partCount: 2 })).toEqual([]);
  });

  it("takes a Threads spoiler with media only, and a link card without", () => {
    const spoiler = { isSpoilerMedia: true, platform: "threads" } as const;
    expect(codesOf(spoiler)).toEqual([]);
    expect(codesOf(spoiler, { mediaTypes: ["image/png"] })).toEqual([]);
    expect(codesOf(spoiler, { mediaTypes: [] })).toEqual(["threads_spoiler_needs_media"]);
    expect(codesOf({ ...spoiler, isSpoilerMedia: false }, { mediaTypes: [] })).toEqual([]);

    const link = { linkAttachment: "https://example.com/menu", platform: "threads" } as const;
    expect(codesOf(link)).toEqual([]);
    expect(codesOf(link, { mediaTypes: [] })).toEqual([]);
    expect(codesOf(link, { mediaTypes: ["image/png"] })).toEqual([
      "threads_link_attachment_needs_text_only",
    ]);
    const invalid = ["threads_link_attachment_invalid"];
    expect(codesOf({ ...link, linkAttachment: "ftp://example.com" })).toEqual(invalid);
    expect(codesOf({ ...link, linkAttachment: "https://" })).toEqual(invalid);
    const atLimit = `https://example.com/${"a".repeat(2028)}`;
    expect(codesOf({ ...link, linkAttachment: atLimit })).toEqual([]);
    expect(codesOf({ ...link, linkAttachment: `${atLimit}a` })).toEqual(invalid);
  });

  it("checks a Threads topic without the # in front of it", () => {
    const topic = (topicTag: string) => codesOf({ platform: "threads", topicTag });
    expect(threadsTopicTag(" #Winter menu")).toBe("Winter menu");
    expect(topic(`#${"a".repeat(50)}`)).toEqual([]);
    for (const topicTag of ["", "#", "a".repeat(51), "v1.0", "food & drink"]) {
      expect(topic(topicTag)).toEqual(["threads_topic_tag_invalid"]);
    }
  });

  it("takes Bluesky reply groups with limited replies only, and at least one", () => {
    const limited = { platform: "bluesky", replies: "limited" } as const;
    expect(codesOf(limited)).toEqual(["bluesky_limited_replies_need_a_group"]);
    for (const group of ["replyFollowers", "replyFollowing", "replyMentioned"]) {
      expect(codesOf({ ...limited, [group]: true })).toEqual([]);
      expect(codesOf({ ...limited, [group]: false })).toHaveLength(1);
      expect(codesOf({ platform: "bluesky", [group]: true })).toEqual([
        "bluesky_reply_group_needs_limited_replies",
      ]);
      expect(codesOf({ [group]: false, platform: "bluesky", replies: "nobody" })).toEqual([]);
    }
  });

  it("finds a mentioned LinkedIn page by its whole name", () => {
    const cafe = { name: "Northstar Cafe (Lyon)", urn: "urn:li:organization:2" };
    const northstar = { name: "Northstar", urn: "urn:li:organization:1" };
    const mentioned = [northstar, cafe];

    expect(
      splitLinkedInMentions("@Northstar Cafe (Lyon) and @Northstar, twice: @Northstar", mentioned),
    ).toEqual(["", cafe, " and ", northstar, ", twice: ", northstar, ""]);
    for (const text of ["@Northstars", "me@Northstar", "Northstar", "@northstar"]) {
      expect(splitLinkedInMentions(text, mentioned)).toEqual([text]);
    }
    expect(splitLinkedInMentions("@Northstar", [])).toEqual(["@Northstar"]);
    expect(splitLinkedInMentions("@ all", [{ ...northstar, name: "" }])).toEqual(["@ all"]);
  });

  it("refuses a LinkedIn mention that would not show", () => {
    const mention = { name: "Northstar", urn: "urn:li:organization:1" };
    const withMention = (urn: string) =>
      ({ mentions: [{ ...mention, urn }], platform: "linkedin" }) as const;
    expect(codesOf(withMention(mention.urn))).toEqual([]);
    expect(codesOf(withMention(mention.urn), { text: "Hi @Northstar" })).toEqual([]);
    expect(codesOf(withMention(mention.urn), { text: "Hi" })).toEqual([
      "linkedin_mention_not_in_text",
    ]);
    expect(codesOf(withMention("urn:li:organizationBrand:1"))).toEqual([]);
    for (const urn of ["urn:li:person:1", "urn:li:organization:", "1"]) {
      expect(codesOf(withMention(urn))).toEqual(["linkedin_mention_urn_invalid"]);
    }
  });

  it("takes a LinkedIn link card with an address, without files and within its limits", () => {
    const card = { linkUrl: "https://example.com", platform: "linkedin" } as const;
    expect(codesOf(card, { mediaTypes: [] })).toEqual([]);
    expect(codesOf(card, { mediaTypes: ["image/png"] })).toEqual([
      "linkedin_link_card_has_no_media",
    ]);
    expect(codesOf({ ...card, linkUrl: "example.com" })).toEqual(["linkedin_link_url_invalid"]);
    expect(codesOf({ linkTitle: "Menu", platform: "linkedin" })).toEqual([
      "linkedin_link_url_required",
    ]);
    expect(codesOf({ linkDescription: "Menu", platform: "linkedin" })).toEqual([
      "linkedin_link_url_required",
    ]);

    const longest = { linkDescription: "d".repeat(4000), linkTitle: "t".repeat(400) };
    expect(codesOf({ ...card, ...longest })).toEqual([]);
    expect(codesOf({ ...card, ...longest, linkTitle: "t".repeat(401) })).toEqual([
      "linkedin_link_card_too_long",
    ]);
    expect(codesOf({ ...card, ...longest, linkDescription: "d".repeat(4001) })).toEqual([
      "linkedin_link_card_too_long",
    ]);
  });

  it("keeps TikTok's photo options to photos, and its cover frame to a video", () => {
    const tiktok = { platform: "tiktok", privacyLevel: "SELF_ONLY" } as const;
    const photos = { mediaTypes: ["image/jpeg", "image/webp"] };
    const video = { mediaTypes: ["video/mp4"] };
    for (const option of [
      { autoAddMusic: true },
      { photoCoverIndex: 1 },
      { photoTitle: "Winter menu" },
    ]) {
      expect(codesOf({ ...tiktok, ...option }, photos)).toEqual([]);
      expect(codesOf({ ...tiktok, ...option })).toEqual([]);
      expect(codesOf({ ...tiktok, ...option }, { mediaTypes: [] })).toEqual([]);
      expect(codesOf({ ...tiktok, ...option }, video)).toEqual(["tiktok_option_needs_photos"]);
    }
    expect(codesOf({ ...tiktok, photoCoverIndex: 2 }, photos)).toEqual([
      "tiktok_photo_cover_out_of_range",
    ]);
    expect(codesOf({ ...tiktok, videoCoverTimestampMs: 0 }, video)).toEqual([]);
    expect(codesOf({ ...tiktok, videoCoverTimestampMs: 0 }, photos)).toEqual([
      "tiktok_option_needs_video",
    ]);
  });

  it("ignores music that is switched off on a TikTok video", () => {
    const options = { autoAddMusic: false, platform: "tiktok", privacyLevel: "SELF_ONLY" } as const;
    expect(codesOf(options, { mediaTypes: ["video/mp4"] })).toEqual([]);
  });

  it("lets TikTok add music only when the post is published directly", () => {
    const draft = { deliveryMode: "draftInbox", platform: "tiktok" } as const;
    expect(codesOf({ ...draft, autoAddMusic: true })).toEqual(["tiktok_music_needs_direct_post"]);
    expect(codesOf({ ...draft, autoAddMusic: false })).toEqual([]);
  });

  it("takes the number of an X community, not its address", () => {
    expect(codesOf({ communityId: "1493446837214187523", platform: "x" })).toEqual([]);
    for (const communityId of ["", "https://x.com/i/communities/1", "12345678901234567890"]) {
      expect(codesOf({ communityId, platform: "x" })).toEqual(["x_community_id_invalid"]);
    }
  });

  it("asks for a page administrator on LinkedIn's first comment only", () => {
    expect(platformRules.linkedin.followUps?.comment?.needs).toBe("pageAdministrator");
    expect(platformRules.facebook.followUps?.comment).toEqual({
      textLimits: [{ maximum: 63_206, unit: "codePoints" }],
    });
  });

  it("lets only mentioned people reply on Bluesky when the first post mentions someone", () => {
    const limited = { platform: "bluesky", replies: "limited", replyMentioned: true } as const;
    expect(blueskyHandlesIn("@Ada.example.com, @ada.example.com and @nobody")).toEqual([
      "ada.example.com",
    ]);
    expect(codesOf(limited, { text: "With @ada.example.com" })).toEqual([]);
    expect(codesOf(limited, { text: "With @ada" })).toEqual([
      "bluesky_reply_mentioned_needs_a_handle",
    ]);
  });
});
