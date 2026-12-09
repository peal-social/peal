import { describe, expect, it } from "vitest";

import type {
  PostTarget,
  TargetOptions,
  YouTubeOptions,
} from "../src/index.ts";

// A target's options are typed per platform, so a client builds them with
// the platform's own fields and narrows a read one on `platform`.
// `peal-sdk:typecheck` holds this file to it: each constant's type is what
// the SDK accepts, and its value says what that type must be.

type Accepts<T, V> = [V] extends [T] ? true : false;

const refusesUnknownPlatform: Accepts<TargetOptions["platform"], "myspace"> =
  false;

const refusesUnknownPrivacy: Accepts<
  NonNullable<YouTubeOptions["privacy"]>,
  "friends"
> = false;

const pinterestHasBoard: "boardId" extends keyof Extract<
  TargetOptions,
  { platform: "pinterest" }
>
  ? true
  : false = true;

/** The title of a read target's options, when they are YouTube's. */
const youTubeTitleOf = (
  target: Pick<PostTarget, "options">
): string | undefined =>
  target.options?.platform === "youtube" ? target.options.title : undefined;

describe("a target's options", () => {
  it("take only the platforms and values the API knows", () => {
    expect(refusesUnknownPlatform).toBe(false);
    expect(refusesUnknownPrivacy).toBe(false);
    expect(pinterestHasBoard).toBe(true);
  });

  it("narrow on their platform", () => {
    const target = {
      options: {
        platform: "youtube",
        title: "Synthetic title",
        privacy: "unlisted",
      },
    } satisfies Pick<PostTarget, "options">;

    expect(youTubeTitleOf(target)).toBe("Synthetic title");
  });
});
