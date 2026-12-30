import { assert, describe, it } from "@effect/vitest";
import { validateTikTokDisclosures } from "@peal/shared/PostText";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import type { ComposerDraft } from "../src/features/composer/ComposerView.ts";
import {
  composerStickyFooter,
  composerView,
  makeDefaultComposerDraft,
} from "../src/features/composer/ComposerView.ts";
import { plainIssue } from "../src/features/composer/IssueCopy.ts";
import { tikTokApprovalConsent } from "../src/features/composer/TikTokConsent.ts";
import { toReviewTarget } from "../src/state/ReviewContent.ts";
import type { SampleConnection, SampleMediaAsset } from "../src/state/WorkspaceData.ts";
import { ComposerTikTokOptions } from "../src/state/WorkspaceData.ts";

const connection: SampleConnection = {
  expiresInDays: 30,
  handle: "@northstar",
  health: "connected",
  id: "tt_1",
  name: "Northstar",
  platform: "tiktok",
  xAnalyticsOptIn: false,
};

const file = (contentType: SampleMediaAsset["contentType"]): SampleMediaAsset => ({
  altText: "",
  byteSize: 500_000,
  contentType,
  dimensions: "1080×1350",
  durationLabel: contentType === "video/mp4" ? "0:30" : null,
  filename: "launch.file",
  height: 1350,
  id: "med_1",
  width: 1080,
  zeroRecompression: true,
});

const creatorInfo = {
  canPost: true,
  commentDisabled: false,
  creatorNickname: "Northstar Studio",
  creatorUsername: "northstar",
  duetDisabled: false,
  maxVideoPostDurationSec: 600,
  privacyLevelOptions: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"],
  stitchDisabled: false,
};

const Message = UiSchema.TaggedEnum({
  ChangedOptions: { options: ComposerTikTokOptions },
  Noop: {},
});

const noop = () => Message.Noop();

/** The composer and its footer, keeping the TikTok settings a person picks. */
const composerWith = (input: {
  readonly asset?: SampleMediaAsset;
  readonly draft?: Partial<ComposerDraft>;
  readonly isTikTokLoading?: boolean;
  readonly options?: ComposerTikTokOptions;
}) => {
  const asset = input.asset ?? file("video/mp4");

  return Html.component({
    message: Message,
    model: ComposerTikTokOptions,
    name: "TikTokGuidelinesProbe",
  }).make({
    init: ($) => $.set(input.options ?? {}),
    update: {
      ChangedOptions: ($, { options }) => $.set(options),

      Noop: ($) => $.model,
    },
    view: (h, tiktokOptions) => {
      const options = {
        connections: [connection],
        draft: {
          ...makeDefaultComposerDraft([connection], "UTC"),
          mediaIds: [asset.id],
          text: "Launch day",
          ...input.draft,
          tiktokOptions,
        },
        isLiveMode: true,
        mediaAssets: [asset],
        onChangeFirstComment: noop,
        onChangeInstagramFormat: noop,
        onChangeScheduledAt: noop,
        onChangeText: noop,
        onChangeThreadFollowUp: noop,
        onChangeTiktokMode: noop,
        onChangeTiktokOptions: (next: ComposerTikTokOptions) =>
          Message.ChangedOptions({ options: next }),
        onChangeTitle: noop,
        onChangeXOverride: noop,
        onMoveXLinkToReply: noop(),
        onRemoveXLinksForCloud: noop(),
        onSaveDraft: noop(),
        onSchedulePost: noop(),
        onSelectPreviewPlatform: noop,
        onSubmitForReview: noop(),
        onToggleMedia: noop,
        onTogglePlatform: noop,
        onToggleXLinkCapConfirmed: noop,
        previewPlatform: null,
        tiktokCreatorInfo: input.isTikTokLoading === true ? null : creatorInfo,
        tiktokCreatorInfoStatus:
          input.isTikTokLoading === true ? ("loading" as const) : ("loaded" as const),
        timeZone: "UTC",
        xLinkPostsBlockedOnCloud: false,
      };

      return h.div.children(composerView(h, options), composerStickyFooter(h, options));
    },
  });
};

const consent = Locator.attr("data-slot", "tiktok-consent");

const choice = (name: string) => HtmlLocator.role("switch", { name });

// TikTok's audit checks each of these, and quotes the sentences word for word:
// https://developers.tiktok.com/docs/en/content-sharing-guidelines
describe("TikTok's required posting screen", () => {
  it.effect("asks for consent next to the button, with the branded policy when it applies", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(
        composerWith({ options: { privacyLevel: "PUBLIC_TO_EVERYONE" } }),
        {},
      );
      const musicOnly = "By posting, you agree to TikTok's Music Usage Confirmation.";
      scene.expect(consent).toHaveText(musicOnly);

      scene.click(choice("Disclose commercial content"));
      scene.click(choice("Your brand"));
      scene.expect(consent).toHaveText(musicOnly);
      scene
        .expect(Locator.text("Your photo/video will be labeled as 'Promotional content'."))
        .toExist();

      scene.click(choice("Branded content"));
      scene
        .expect(consent)
        .toHaveText(
          "By posting, you agree to TikTok's Branded Content Policy and Music Usage Confirmation.",
        );
      scene
        .expect(Locator.text("Your photo/video will be labeled as 'Paid partnership'."))
        .toExist();

      const inboxScene = yield* HtmlScene.make(
        composerWith({ draft: { tiktokMode: "draftInbox" } }),
        {},
      );
      inboxScene.expect(consent).toBeAbsent();
    }).pipe(Effect.scoped),
  );

  it.effect("says on hover why an unfinished disclosure can't be posted", () =>
    Effect.gen(function* () {
      const sentence =
        "You need to indicate if your content promotes yourself, a third party, or both.";
      const scene = yield* HtmlScene.make(
        composerWith({ options: { privacyLevel: "PUBLIC_TO_EVERYONE" } }),
        {},
      );
      const schedule = HtmlLocator.role("button", { name: "Schedule" });
      scene.expect(Locator.attr("aria-disabled", "true")).toBeAbsent();
      scene.expect(Locator.attr("title", sentence)).toBeAbsent();

      scene.click(choice("Disclose commercial content"));
      scene.expect(schedule).toHaveAttribute("aria-disabled", "true");
      scene.expect(Locator.attr("title", sentence)).toHaveCount(2);

      scene.click(choice("Your brand"));
      scene.expect(Locator.attr("aria-disabled", "true")).toBeAbsent();
    }).pipe(Effect.scoped),
  );

  it.effect("keeps branded content and a private audience apart, and says why", () =>
    Effect.gen(function* () {
      const privateScene = yield* HtmlScene.make(
        composerWith({ options: { commercialContent: true, privacyLevel: "SELF_ONLY" } }),
        {},
      );
      privateScene.expect(choice("Branded content")).toBeDisabled();
      privateScene
        .expect(
          Locator.text("Branded content visibility cannot be set to private.", { exact: false }),
        )
        .toExist();

      const brandedScene = yield* HtmlScene.make(
        composerWith({ options: { brandContent: true, commercialContent: true } }),
        {},
      );
      brandedScene
        .expect(Locator.attr("value", "SELF_ONLY"))
        .toHaveAttribute("title", "Branded content visibility cannot be set to private.");
      brandedScene.expect(Locator.attr("value", "SELF_ONLY")).toBeDisabled();
    }).pipe(Effect.scoped),
  );

  it.effect("allows no interaction before TikTok says which ones the creator has", () =>
    Effect.gen(function* () {
      const loadingScene = yield* HtmlScene.make(composerWith({ isTikTokLoading: true }), {});
      const loadedScene = yield* HtmlScene.make(composerWith({}), {});
      for (const name of ["Comment", "Duet", "Stitch"]) {
        loadingScene.expect(choice(name)).toBeDisabled();
        loadedScene.expect(choice(name)).toBeEnabled();
      }
    }).pipe(Effect.scoped),
  );

  it.effect("takes a title for photos, and lets a person clear it for a video", () =>
    Effect.gen(function* () {
      const title = Locator.attr("id", "composer-tiktok-photo-title");
      const photoScene = yield* HtmlScene.make(composerWith({ asset: file("image/jpeg") }), {});
      photoScene.type(title, "Launch");
      photoScene.expect(title).toHaveValue("Launch");

      const videoScene = yield* HtmlScene.make(
        composerWith({ options: { photoTitle: "Launch", privacyLevel: "PUBLIC_TO_EVERYONE" } }),
        {},
      );
      const schedule = HtmlLocator.role("button", { name: "Schedule" });
      videoScene.expect(schedule).toHaveAttribute("aria-disabled", "true");
      videoScene.type(title, "");
      videoScene.expect(title).toBeAbsent();
      videoScene.expect(Locator.attr("aria-disabled", "true")).toBeAbsent();
    }).pipe(Effect.scoped),
  );

  it("names a photo title that is too long in plain words", () => {
    const issue = validateTikTokDisclosures({
      photoTitle: "a".repeat(91),
      platform: "tiktok",
      privacyLevel: "SELF_ONLY",
    })[0];
    assert.isDefined(issue);
    assert.strictEqual(plainIssue(issue).message, "The title is over 90 characters.");
  });

  it.effect("asks an approver for the same consent, unless the post waits in the inbox", () =>
    Effect.gen(function* () {
      const approvalOf = (options: Readonly<Record<string, boolean | string>>) =>
        HtmlScene.make(
          Html.component({ message: Message, model: Schema.Null, name: "ApprovalProbe" }).make({
            init: ($) => $.set(null),
            update: {
              ChangedOptions: ($) => $.model,

              Noop: ($) => $.model,
            },
            view: (h) =>
              h.div.children(
                tikTokApprovalConsent(h, [toReviewTarget({ options, platform: "tiktok" })]),
              ),
          }),
          {},
        );

      const brandedScene = yield* approvalOf({
        brandContent: true,
        privacyLevel: "PUBLIC_TO_EVERYONE",
      });
      brandedScene
        .expect(consent)
        .toHaveText(
          "By posting, you agree to TikTok's Branded Content Policy and Music Usage Confirmation.",
        );
      const inboxScene = yield* approvalOf({ deliveryMode: "draftInbox" });
      inboxScene.expect(consent).toBeAbsent();
    }).pipe(Effect.scoped),
  );
});
