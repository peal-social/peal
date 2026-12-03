import { describe, expect, it } from "@effect/vitest";
import { RouteRefused } from "#api/server-route.ts";
import { generationErrorKey, videoErrorKey } from "#assistant/generations.ts";
import { makingErrorKey } from "#assistant/making.ts";

describe(makingErrorKey, () => {
  it.each([
    [{ kind: "AssistantUnavailable" }, "unavailable"],
    [{ kind: "OwnLimitReached" }, "ownLimit"],
    [{ kind: "UsageRefused" }, "quota"],
    [{ kind: "AskRejected", reason: "voiceNotOffered" }, "voiceNotOffered"],
    [{ kind: "AskRejected", reason: "prompt" }, "tooLong"],
    [{ kind: "MakingFailed", reason: "settingsRefused" }, "settings"],
    [{ kind: "MakingFailed", reason: "keyUnreadable" }, "keyUnreadable"],
    [{ kind: "MakingFailed", reason: "timedOut" }, "provider"],
    [{ kind: "Unavailable" }, "generic"],
  ] as const)("words %o as %s", (refused, key) => {
    expect(makingErrorKey(RouteRefused.make(refused))).toBe(key);
  });
});

describe(generationErrorKey, () => {
  it.each([
    ["GenerationBusy", undefined, "busy"],
    ["GenerationsExhausted", undefined, "allowance"],
    ["PaymentMethodRequired", undefined, "payment"],
    ["BriefRejected", "prompt", "empty"],
    ["BriefRejected", "editTooLong", "editTooLong"],
    ["BriefRejected", "slideLength", "tooLong"],
    ["Something", undefined, "generic"],
  ] as const)("words %s (%s) as %s", (tag, problem, key) => {
    expect(generationErrorKey(tag, problem)).toBe(key);
  });

  it.each([
    ["payment", "generic"],
    ["editInvalid", "generic"],
    ["busy", "busy"],
  ] as const)(
    "a slideshow's own refusal reads as the generic one in the videos' words: %s",
    (key, worded) => {
      expect(videoErrorKey(key)).toBe(worded);
    },
  );
});
