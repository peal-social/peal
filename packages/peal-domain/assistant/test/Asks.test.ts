import { describe, expect, it } from "@effect/vitest";
import {
  keptAsDescription,
  maxDescriptionLength,
  maxImagePromptLength,
  maxVoiceOverTextLength,
  problemOfImage,
  problemOfVoiceOver,
} from "../src/Request/Asks.ts";

describe("what a member asks an image, a voice-over or a transcript of", () => {
  it("an image's prompt holds 1 to 1,000 characters once trimmed", () => {
    expect(problemOfImage("A lighthouse at dawn")).toBeUndefined();
    expect(problemOfImage("   ")).toBe("prompt");
    expect(problemOfImage("a".repeat(maxImagePromptLength))).toBeUndefined();
    expect(problemOfImage("a".repeat(maxImagePromptLength + 1))).toBe("prompt");
  });

  it("a voice-over's text holds 1 to 4,000 characters", () => {
    expect(problemOfVoiceOver("Welcome to the shop.", null, "openai")).toBeUndefined();
    expect(problemOfVoiceOver(" ", null, "openai")).toBe("text");
    expect(problemOfVoiceOver("a".repeat(maxVoiceOverTextLength + 1), null, "openai")).toBe("text");
  });

  it("a voice is one line, named only for a provider that takes one", () => {
    expect(problemOfVoiceOver("Hello", "alloy", "openai")).toBeUndefined();
    expect(problemOfVoiceOver("Hello", "alloy\nother", "openai")).toBe("voice");
    expect(problemOfVoiceOver("Hello", "", "elevenlabs")).toBe("voice");
    expect(problemOfVoiceOver("Hello", "alloy", "fal")).toBe("voiceNotOffered");
    expect(problemOfVoiceOver("Hello", null, "fal")).toBeUndefined();
  });

  it("a transcript is kept as the description only when asked and when it fits one", () => {
    expect(keptAsDescription(true, "Hello there")).toBe(true);
    expect(keptAsDescription(false, "Hello there")).toBe(false);
    expect(keptAsDescription(true, "a".repeat(maxDescriptionLength + 1))).toBe(false);
    expect(keptAsDescription(true, "  ")).toBe(false);
  });
});
