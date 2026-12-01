import { describe, expect, it } from "@effect/vitest";

import {
  emptyDraft,
  messageIdFor,
  refusedFrom,
  sendingFrom,
  sentFrom,
} from "#agent/drafts.ts";

const skills = [{ name: "Tone", skillId: "s1" }];

describe("a conversation's draft", () => {
  it("empties the field while the message is on its way, and keeps what is written after", () => {
    const sending = sendingFrom({ ...emptyDraft, skills, text: "Hello" });

    expect(sending).toStrictEqual({ ...emptyDraft, sending: true });
    expect(sentFrom({ ...sending, text: "Next" })).toStrictEqual({
      ...emptyDraft,
      text: "Next",
    });
  });

  it("puts a refused message back, with why", () => {
    const refused = refusedFrom(
      sendingFrom(emptyDraft),
      { skills, text: "Hello" },
      { _tag: "Refused", key: "MissingPermission" },
      "m1"
    );

    expect(refused).toStrictEqual({
      refusal: { _tag: "Refused", key: "MissingPermission" },
      retry: null,
      sending: false,
      skills,
      text: "Hello",
    });
  });

  it("never overwrites what the person wrote meanwhile", () => {
    const refused = refusedFrom(
      { ...sendingFrom(emptyDraft), text: "Other" },
      { skills, text: "Hello" },
      { _tag: "Refused", key: "generic" },
      "m1"
    );

    expect(refused.text).toBe("Other");
    expect(refused.skills).toStrictEqual([]);
  });

  it("sends a lost message again under its id, only with the same words", () => {
    const lost = refusedFrom(
      sendingFrom(emptyDraft),
      { skills: [], text: "Hello" },
      { _tag: "Unknown", commandId: "send:m1" },
      "m1"
    );

    expect(messageIdFor(lost, "Hello", () => "m2")).toBe("m1");
    expect(messageIdFor(lost, "Hello again", () => "m2")).toBe("m2");
    expect(messageIdFor(emptyDraft, "Hello", () => "m3")).toBe("m3");
  });
});
