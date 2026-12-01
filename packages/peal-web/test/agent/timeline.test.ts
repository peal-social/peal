import { describe, expect, it } from "@effect/vitest";
import { DateTime, Schema } from "effect";
import type { Approval } from "peal-domain-agent/Approval/Change";
import type { DetailsState } from "peal-domain-agent/Conversation/Details.view";
import { MessageId } from "peal-domain-agent/Conversation/Message.id";
import { SkillId } from "peal-domain-agent/Skill/Skill";
import { PostId } from "peal-domain-shared/Post.id";

import { uuidV7Of } from "#agent/ids.ts";
import { approvalStateOf, markdownOf, timelineOf } from "#agent/timeline.ts";
import {
  noTranscript,
  TranscriptSchema,
  transcriptPath,
} from "#agent/transcript.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);

const now = at("2026-12-01T12:00:00Z");

const asked = (until: string): Approval => ({
  change: { _tag: "UnschedulePost", postId: PostId.make("post_1") },
  digest: "d1",
  outcome: null,
  status: "asked",
  summary: "Take the post's time back",
  until: at(until),
});

const details = (
  messages: readonly string[],
  approvals: Record<string, Approval> = {}
): DetailsState => ({
  approvals,
  messages: messages.map((iso, index) => ({
    at: at(iso),
    files: [],
    messageId: MessageId.make(`m${index}`),
    skills: [{ name: "Tone", skillId: SkillId.make("s1") }],
    text: `message ${index}`,
  })),
  starred: false,
  title: null,
  userId: null,
  workspaceId: null,
});

describe(timelineOf, () => {
  it("puts each answer after the person's message the session got before it", () => {
    const timeline = timelineOf(
      details(["2026-12-01T10:00:00Z", "2026-12-01T10:05:00Z"]),
      {
        messages: [
          { role: "agent", seq: 2, text: "Answer" },
          { role: "person", seq: 1 },
          { role: "person", seq: 3 },
          { role: "agent", seq: 4, text: "Second answer" },
        ],
        status: "idle",
      },
      now
    );

    expect(
      timeline.entries.map(({ _tag, text }) => [_tag, text])
    ).toStrictEqual([
      ["person", "message 0"],
      ["agent", "Answer"],
      ["person", "message 1"],
      ["agent", "Second answer"],
    ]);
    expect(timeline.working).toBeFalsy();
  });

  it("works while the person's last message has no answer after it", () => {
    const timeline = timelineOf(
      details(["2026-12-01T10:00:00Z"]),
      noTranscript,
      now
    );

    expect(timeline.working).toBeTruthy();
  });

  it("works while the session says so, even after an answer", () => {
    const timeline = timelineOf(
      details(["2026-12-01T10:00:00Z"]),
      {
        messages: [
          { role: "person", seq: 1 },
          { role: "agent", seq: 2, text: "On it" },
        ],
        status: "working",
      },
      now
    );

    expect(timeline.working).toBeTruthy();
  });

  it("shows nothing of the transcript's marks, only the person's messages", () => {
    const timeline = timelineOf(
      details([]),
      { messages: [{ role: "person", seq: 1 }], status: "idle" },
      now
    );

    expect(timeline.entries).toStrictEqual([]);
  });

  it("works while the person's last message has only earlier answers", () => {
    const timeline = timelineOf(
      details(["2026-12-01T10:00:00Z", "2026-12-01T10:05:00Z"]),
      {
        messages: [
          { role: "person", seq: 1 },
          { role: "agent", seq: 2, text: "Answer" },
          { role: "person", seq: 3 },
        ],
        status: "idle",
      },
      now
    );

    expect(timeline.working).toBeTruthy();
    expect(timeline.entries.at(-1)?._tag).toBe("person");
  });

  it("lists the changes that wait first", () => {
    const timeline = timelineOf(
      details([], {
        a: { ...asked("2026-12-01T11:00:00Z") },
        b: asked("2026-12-02T11:00:00Z"),
      }),
      noTranscript,
      now
    );

    expect(
      timeline.approvals.map(({ approvalId, state }) => [approvalId, state])
    ).toStrictEqual([
      ["b", "waiting"],
      ["a", "expired"],
    ]);
  });
});

describe(approvalStateOf, () => {
  it("reads each status, and a settled change by how it ended", () => {
    const base = asked("2026-12-02T00:00:00Z");

    expect(
      [
        { ...base, status: "requested" as const },
        base,
        { ...base, status: "approved" as const },
        {
          ...base,
          outcome: { _tag: "Applied" as const },
          status: "settled" as const,
        },
        {
          ...base,
          outcome: { _tag: "Changed" as const },
          status: "settled" as const,
        },
        {
          ...base,
          outcome: { _tag: "Refused" as const, reason: "PostNotFound" },
          status: "settled" as const,
        },
        { ...base, status: "rejected" as const },
        { ...base, status: "expired" as const },
        { ...base, status: "withdrawn" as const },
      ].map((approval) => approvalStateOf(approval, now))
    ).toStrictEqual([
      "preparing",
      "waiting",
      "approved",
      "applied",
      "changed",
      "refused",
      "declined",
      "expired",
      "withdrawn",
    ]);
  });
});

describe(markdownOf, () => {
  it("writes the title, then each message under who wrote it", () => {
    expect(
      markdownOf(
        [
          { _tag: "person", text: "Find my drafts" },
          { _tag: "agent", text: "You have **two**." },
          { _tag: "agent", text: " " },
        ],
        { agent: "Peal", person: "You", title: "Drafts" }
      )
    ).toBe(
      "# Drafts\n\n**You**\n\nFind my drafts\n\n**Peal**\n\nYou have **two**."
    );
  });
});

describe(uuidV7Of, () => {
  it("writes a version 7 id whose order follows time", () => {
    const random = new Uint8Array(10).fill(255);
    const first = uuidV7Of(1_700_000_000_000, random);
    const later = uuidV7Of(1_700_000_000_001, new Uint8Array(10));

    expect(first).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u
    );
    expect(first < later).toBeTruthy();
  });
});

describe("the transcript's route", () => {
  it("is the conversation's, its id escaped", () => {
    expect(transcriptPath("a/b")).toBe(
      "/api/agent/conversations/a%2Fb/transcript"
    );
  });

  it("reads a page after the last one read", () => {
    expect(transcriptPath("c1", 7)).toBe(
      "/api/agent/conversations/c1/transcript?after=7"
    );
  });

  it("decodes the server's answer, answers and marks in the session's order", () => {
    const decoded = Schema.decodeUnknownSync(TranscriptSchema)({
      messages: [
        { role: "person", seq: 1 },
        { role: "agent", seq: 2, text: "Hi" },
      ],
      status: "working",
    });

    expect(decoded.status).toBe("working");
    expect(decoded.messages).toStrictEqual([
      { role: "person", seq: 1 },
      { role: "agent", seq: 2, text: "Hi" },
    ]);
  });
});
