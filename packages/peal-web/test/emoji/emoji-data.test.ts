import { describe, expect, it } from "@effect/vitest";
import { withCategoryGroups } from "#emoji/emoji-data.ts";

describe(withCategoryGroups, () => {
  it("names each category by its emojibase group, for the catalogues", () => {
    expect(
      withCategoryGroups({
        categories: [
          { index: 0, label: "smileys et émotions" },
          { index: 9, label: "drapeaux" },
        ],
        emojis: [],
      }),
    ).toStrictEqual({
      categories: [
        { index: 0, label: "smileysEmotion" },
        { index: 9, label: "flags" },
      ],
      emojis: [],
    });
  });
});
