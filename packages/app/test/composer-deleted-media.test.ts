import { describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import {
  ComposerDraft,
  ComposerView,
  makeDefaultComposerDraft,
} from "../src/features/composer/ComposerView.ts";

const Message = UiSchema.TaggedEnum({ Noop: {}, ToggleMedia: { mediaId: Schema.String } });

const ComposerWithDeletedFile = Html.component({
  message: Message,
  model: Schema.Struct({ draft: ComposerDraft }),
  name: "ComposerDeletedMediaProbe",
}).make({
  init: ($) =>
    $.set({ draft: { ...makeDefaultComposerDraft([], "UTC"), mediaIds: ["med_deleted"] } }),
  update: {
    Noop: ($) => $.model,

    ToggleMedia: ($, { mediaId }) =>
      $.evolve({
        draft: {
          ...$.model.draft,
          mediaIds: $.model.draft.mediaIds.filter((id) => id !== mediaId),
        },
      }),
  },
  view: (h, model) =>
    ComposerView(h, {
      connections: [],
      draft: model.draft,
      mediaAssets: [],
      onChangeFirstComment: () => Message.Noop(),
      onChangeInstagramFormat: () => Message.Noop(),
      onChangeScheduledAt: () => Message.Noop(),
      onChangeText: () => Message.Noop(),
      onChangeThreadFollowUp: () => Message.Noop(),
      onChangeTiktokMode: () => Message.Noop(),
      onChangeTitle: () => Message.Noop(),
      onChangeXOverride: () => Message.Noop(),
      onMoveXLinkToReply: Message.Noop(),
      onRemoveXLinksForCloud: Message.Noop(),
      onSaveDraft: Message.Noop(),
      onSchedulePost: Message.Noop(),
      onSelectPreviewPlatform: () => Message.Noop(),
      onSubmitForReview: Message.Noop(),
      onToggleMedia: (mediaId) => Message.ToggleMedia({ mediaId }),
      onTogglePlatform: () => Message.Noop(),
      onToggleXLinkCapConfirmed: () => Message.Noop(),
      previewPlatform: null,
      savedNotice: null,
      timeZone: "UTC",
      xLinkPostsBlockedOnCloud: false,
    }),
});

describe("a draft with a deleted file", () => {
  it.effect("shows the file and lets a person remove it", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(ComposerWithDeletedFile, {});
      scene.expect(Locator.text("File not in this list")).toExist();
      scene.click(HtmlLocator.role("button", { name: /File not in this list/u }));
      scene.expect(Locator.text("File not in this list")).toBeAbsent();
    }).pipe(Effect.scoped),
  );
});
