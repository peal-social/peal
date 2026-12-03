import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { digestOf } from "../src/Duplicates/Digest.ts";
import { FingerprintKept } from "../src/Duplicates/FingerprintKept.event.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import type { Content, Part } from "../src/Post/Content.ts";
import { CreatePost } from "../src/Post/CreatePost.command.ts";
import { SendPost } from "../src/Post/SendPost.command.ts";
import type { Destination } from "../src/Post/Target.ts";
import { ContentRejected } from "../src/Rules/ContentRejected.rejection.ts";
import type { KnownSocialAccount } from "../src/Rules/Known.context.ts";
import type { TargetOptions } from "../src/Rules/TargetOptions.ts";
import { UnknownMedia } from "../src/Rules/UnknownMedia.rejection.ts";
import { UnknownSocialAccounts } from "../src/Rules/UnknownSocialAccounts.rejection.ts";
import type { Violation } from "../src/Rules/Violation.ts";
import {
  socialAccounts,
  as,
  at,
  bluesky,
  created,
  file,
  granted,
  known,
  mastodon,
  paris,
  post,
  postId,
  scheduled,
  scheduler,
  story,
  t1,
  t2,
  ws,
} from "./fixtures.ts";

// Synthetic ids and text only.

const youtube = SocialAccountId.make("social-account-youtube");
const linkedin = SocialAccountId.make("social-account-linkedin");
const x = SocialAccountId.make("social-account-x");
const instagram = SocialAccountId.make("social-account-instagram");
const tiktok = SocialAccountId.make("social-account-tiktok");
const more: ReadonlyArray<KnownSocialAccount> = [
  ...socialAccounts,
  { socialAccountId: youtube, platform: "youtube", login: null },
  { socialAccountId: linkedin, platform: "linkedin", login: "linkedinProfile" },
  { socialAccountId: x, platform: "x", login: null },
  { socialAccountId: instagram, platform: "instagram", login: "instagramLogin" },
  { socialAccountId: tiktok, platform: "tiktok", login: null },
];
const page: ReadonlyArray<KnownSocialAccount> = [
  { socialAccountId: linkedin, platform: "linkedin", login: "linkedinPage" },
];

const photo = MediaAssetId.make("asset-photo");
const clip = MediaAssetId.make("asset-clip");

const part = (text: string, over: Partial<Part> = {}): Part => ({
  text,
  media: [],
  delaySeconds: 0,
  ...over,
});
const on = (socialAccountId: SocialAccountId, options?: TargetOptions): Destination => ({
  targetId: t1,
  socialAccountId,
  ...(options === undefined ? {} : { options }),
});

const send = (content: Content, targets: ReadonlyArray<Destination> = [on(mastodon)]) =>
  SendPost.make({
    postId,
    workspaceId: ws,
    content,
    targets,
    when: { _tag: "Instant", at: at("2026-11-30T10:00:00Z"), timeZone: paris },
    queueId: null,
    allowDuplicate: false,
  });

const kept = (socialAccountId: SocialAccountId, content: Content) =>
  Story.then(
    Fingerprints.ref(socialAccountId),
    FingerprintKept.make({ postId, digest: digestOf(content), at: at("2026-11-30T10:00:00Z") }),
  );

const rejects = (...violations: ReadonlyArray<Violation>) =>
  Story.rejected(ContentRejected.make({ violations }));

const sending = (
  content: Content,
  targets?: ReadonlyArray<Destination>,
  facts?: Parameters<typeof known>[0],
) =>
  [
    Story.clock("2026-11-30T09:00:00Z"),
    as(scheduler),
    granted(),
    known(facts),
    Story.when(send(content, targets)),
  ] as const;

describe("the text each platform takes", () => {
  it.effect(
    "a text longer than the platform takes is refused at scheduling, counted in its unit",
    () =>
      story(
        ...sending({ parts: [part("a".repeat(501))] }),
        rejects({
          _tag: "textTooLong",
          socialAccountId: mastodon,
          platform: "mastodon",
          length: 501,
          maximum: 500,
          unit: "codePoints",
        }),
        Story.then(post),
      ),
  );

  it.effect("each social account is checked on what it receives: an override's text there", () =>
    story(
      ...sending(
        {
          parts: [
            part("Short enough", {
              overrides: [{ socialAccountId: bluesky, text: "é".repeat(301) }],
            }),
          ],
        },
        [on(mastodon), { targetId: t2, socialAccountId: bluesky }],
      ),
      rejects({
        _tag: "textTooLong",
        socialAccountId: bluesky,
        platform: "bluesky",
        length: 301,
        maximum: 300,
        unit: "graphemes",
      }),
    ),
  );

  it.effect("a content warning counts with the text on Mastodon", () =>
    story(
      ...sending({ parts: [part("a".repeat(480))] }, [
        on(mastodon, { platform: "mastodon", contentWarning: "b".repeat(30) }),
      ]),
      rejects({
        _tag: "textTooLong",
        socialAccountId: mastodon,
        platform: "mastodon",
        length: 510,
        maximum: 500,
        unit: "codePoints",
      }),
    ),
  );

  it.effect("X counts a link as 23, whatever its length, and refuses more than 280", () =>
    story(
      ...sending(
        { parts: [part(`${"a".repeat(256)} https://peal.social/${"b".repeat(80)}`)] },
        [on(x)],
        { socialAccounts: more },
      ),
      Story.then(
        post,
        created({ parts: [part(`${"a".repeat(256)} https://peal.social/${"b".repeat(80)}`)] }, [
          on(x),
        ]),
        scheduled("2026-11-30T10:00:00Z"),
      ),
      kept(x, { parts: [part(`${"a".repeat(256)} https://peal.social/${"b".repeat(80)}`)] }),
    ),
  );

  it.effect("a draft may be longer than its platforms take: the rules wait for its time", () =>
    story(
      as(scheduler),
      known(),
      Story.when(
        CreatePost.make({
          postId,
          workspaceId: ws,
          content: { parts: [part("a".repeat(900))] },
          targets: [on(mastodon)],
        }),
      ),
      Story.then(post, created({ parts: [part("a".repeat(900))] })),
    ),
  );

  it.effect(
    "an override for a social account the post does not go to is refused, even on a draft",
    () =>
      story(
        as(scheduler),
        known(),
        Story.when(
          CreatePost.make({
            postId,
            workspaceId: ws,
            content: {
              parts: [part("Hello", { overrides: [{ socialAccountId: bluesky, text: "Hi" }] })],
            },
            targets: [on(mastodon)],
          }),
        ),
        rejects({ _tag: "overrideWithoutSocialAccount", socialAccountId: bluesky }),
      ),
  );

  it.effect("Instagram refuses more than 30 hashtags, and a post without a file", () =>
    story(
      ...sending(
        { parts: [part(Array.from({ length: 31 }, (_, n) => `#tag${n}`).join(" "))] },
        [on(instagram)],
        { socialAccounts: more },
      ),
      rejects(
        { _tag: "mediaRequired", socialAccountId: instagram, platform: "instagram" },
        {
          _tag: "tooManyHashtags",
          socialAccountId: instagram,
          platform: "instagram",
          count: 31,
          maximum: 30,
        },
      ),
    ),
  );
});

describe("the social accounts and files a post names", () => {
  it.effect("a social account the workspace has not connected is refused", () =>
    story(
      ...sending({ parts: [part("Hello")] }, [on(SocialAccountId.make("social-account-gone"))]),
      Story.rejected(
        UnknownSocialAccounts.make({
          socialAccountIds: [SocialAccountId.make("social-account-gone")],
        }),
      ),
    ),
  );

  it.effect("a file that is not the workspace's, or not ready, is refused", () =>
    story(
      ...sending({ parts: [part("Hello", { media: [photo] })] }),
      Story.rejected(UnknownMedia.make({ assetIds: [photo] })),
    ),
  );
});

describe("the files each platform takes", () => {
  it.effect("a video longer than X takes, and images with a video where Mastodon mixes none", () =>
    story(
      ...sending(
        { parts: [part("Watch", { media: [photo, clip] })] },
        [on(x), { targetId: t2, socialAccountId: mastodon }],
        {
          socialAccounts: more,
          files: [
            file("asset-photo"),
            file("asset-clip", { type: "video/mp4", durationMs: 150_000 }),
          ],
        },
      ),
      rejects(
        {
          _tag: "videoTooLong",
          socialAccountId: x,
          platform: "x",
          assetId: clip,
          durationMs: 150_000,
          maximumMs: 140_000,
        },
        { _tag: "mixedMedia", socialAccountId: x, platform: "x" },
        { _tag: "mixedMedia", socialAccountId: mastodon, platform: "mastodon" },
      ),
    ),
  );

  it.effect("an alt text longer than the platform keeps is refused", () =>
    story(
      ...sending(
        {
          parts: [
            part("Look", {
              media: [photo],
              altTexts: [{ assetId: photo, text: "d".repeat(1501) }],
            }),
          ],
        },
        undefined,
        { files: [file("asset-photo")] },
      ),
      rejects({
        _tag: "altTextTooLong",
        socialAccountId: mastodon,
        platform: "mastodon",
        assetId: photo,
        length: 1501,
        maximum: 1500,
      }),
    ),
  );
});

describe("polls", () => {
  const poll = { choices: ["Yes", "No"], durationMinutes: 60, multipleChoice: false };

  it.effect("a poll Mastodon takes schedules", () =>
    story(
      ...sending({ parts: [part("Which one?")], poll }),
      Story.then(
        post,
        created({ parts: [part("Which one?")], poll }),
        scheduled("2026-11-30T10:00:00Z"),
      ),
      kept(mastodon, { parts: [part("Which one?")], poll }),
    ),
  );

  it.effect("Bluesky takes no poll; a poll of one choice, or beside a file, is refused", () =>
    story(
      ...sending(
        { parts: [part("Which one?", { media: [photo] })], poll: { ...poll, choices: ["Only"] } },
        [on(mastodon), { targetId: t2, socialAccountId: bluesky }],
        { files: [file("asset-photo")] },
      ),
      rejects(
        {
          _tag: "pollChoiceCount",
          socialAccountId: mastodon,
          platform: "mastodon",
          count: 1,
          maximum: 4,
          minimum: 2,
        },
        { _tag: "pollWithMedia", socialAccountId: mastodon, platform: "mastodon" },
        { _tag: "pollNotSupported", socialAccountId: bluesky, platform: "bluesky" },
      ),
    ),
  );
});

describe("the parts after the first", () => {
  const firstComment: Content = { parts: [part("The post"), part("The first comment")] };

  it.effect("a LinkedIn profile takes a post alone; a company page takes a first comment", () =>
    story(
      ...sending(firstComment, [on(linkedin)], { socialAccounts: more }),
      rejects({
        _tag: "tooManyParts",
        socialAccountId: linkedin,
        platform: "linkedin",
        count: 2,
        maximum: 1,
      }),
      known({ socialAccounts: page }),
      Story.when(send(firstComment, [on(linkedin)])),
      Story.then(post, created(firstComment, [on(linkedin)]), scheduled("2026-11-30T10:00:00Z")),
      kept(linkedin, firstComment),
    ),
  );

  it.effect("a video made for kids takes no first comment", () =>
    story(
      ...sending(
        { parts: [part("The video", { media: [clip] }), part("A comment")] },
        [on(youtube, { platform: "youtube", title: "A title", madeForKids: true })],
        {
          socialAccounts: more,
          files: [file("asset-clip", { type: "video/mp4", durationMs: 60_000 })],
        },
      ),
      rejects({
        _tag: "commentsTurnedOff",
        socialAccountId: youtube,
        platform: "youtube",
        field: "madeForKids",
        part: 1,
      }),
    ),
  );

  it.effect("a reply in a thread is held to the platform's limits, named by its place", () =>
    story(
      ...sending({ parts: [part("First"), part("b".repeat(501), { delaySeconds: 60 })] }),
      rejects({
        _tag: "textTooLong",
        socialAccountId: mastodon,
        platform: "mastodon",
        part: 1,
        length: 501,
        maximum: 500,
        unit: "codePoints",
      }),
    ),
  );
});

describe("the options each platform takes", () => {
  it.effect(
    "YouTube needs a title and to know whether the video is made for kids, and a video",
    () =>
      story(
        ...sending({ parts: [part("A description")] }, [on(youtube)], { socialAccounts: more }),
        rejects(
          { _tag: "mediaRequired", socialAccountId: youtube, platform: "youtube" },
          { _tag: "optionMissing", socialAccountId: youtube, platform: "youtube", field: "title" },
          {
            _tag: "optionMissing",
            socialAccountId: youtube,
            platform: "youtube",
            field: "madeForKids",
          },
        ),
      ),
  );

  it.effect("options of another platform are refused as such", () =>
    story(
      ...sending({ parts: [part("Hello")] }, [on(mastodon, { platform: "bluesky" })]),
      rejects({
        _tag: "optionsForOtherPlatform",
        socialAccountId: mastodon,
        platform: "mastodon",
        optionsPlatform: "bluesky",
      }),
    ),
  );

  it.effect(
    "TikTok's commercial content says whose, and a thumbnail must be an image it takes",
    () =>
      story(
        ...sending(
          { parts: [part("A video", { media: [clip] })] },
          [
            on(tiktok, {
              platform: "tiktok",
              privacyLevel: "PUBLIC_TO_EVERYONE",
              commercialContent: true,
            }),
          ],
          {
            socialAccounts: more,
            files: [
              file("asset-clip", {
                type: "video/mp4",
                durationMs: 30_000,
                width: 1080,
                height: 1920,
              }),
            ],
          },
        ),
        rejects({
          _tag: "optionInvalid",
          socialAccountId: tiktok,
          platform: "tiktok",
          field: "commercialContent",
        }),
      ),
  );

  it.effect("a file an option names must be one the platform takes there", () =>
    story(
      ...sending(
        { parts: [part("A video", { media: [clip] })] },
        [
          on(youtube, {
            platform: "youtube",
            title: "A title",
            madeForKids: false,
            thumbnailMediaId: photo,
          }),
        ],
        {
          socialAccounts: more,
          files: [
            file("asset-clip", { type: "video/mp4", durationMs: 60_000 }),
            file("asset-photo", { type: "image/webp" }),
          ],
        },
      ),
      rejects({
        _tag: "optionInvalid",
        socialAccountId: youtube,
        platform: "youtube",
        field: "thumbnailMediaId",
      }),
    ),
  );

  it.effect("a LinkedIn company page refuses a post for connections only", () =>
    story(
      ...sending(
        { parts: [part("Hello")] },
        [on(linkedin, { platform: "linkedin", visibility: "connections" })],
        { socialAccounts: page },
      ),
      rejects({
        _tag: "optionInvalid",
        socialAccountId: linkedin,
        platform: "linkedin",
        field: "visibility",
      }),
    ),
  );
});

describe("what the platforms read is part of the approval's subject", () => {
  it.effect("a post scheduled with every rule kept keeps its options on its target", () =>
    story(
      ...sending({ parts: [part("Hello")] }, [
        on(mastodon, { platform: "mastodon", visibility: "unlisted" }),
      ]),
      Story.then(
        post,
        created({ parts: [part("Hello")] }, [
          on(mastodon, { platform: "mastodon", visibility: "unlisted" }),
        ]),
        scheduled("2026-11-30T10:00:00Z"),
      ),
      kept(mastodon, { parts: [part("Hello")] }),
    ),
  );
});
