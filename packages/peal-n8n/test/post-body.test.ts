import { describe, expect, it } from "vitest";

import type { PostFields } from "../nodes/shared/post-body";
import {
  additionalFieldsOf,
  listOf,
  postBody,
  scheduleOf,
  timeZoneOf,
} from "../nodes/shared/post-body";

const socialAccountId = "0193b1c2-0000-7000-8000-000000000001";

const fields = (overrides: Partial<PostFields> = {}): PostFields => ({
  additional: additionalFieldsOf({}),
  queueId: "",
  scheduledAt: "",
  socialAccountIds: [socialAccountId],
  text: "Hello from n8n",
  timeZone: "Europe/Paris",
  when: "now",
  ...overrides,
});

describe(postBody, () => {
  it("publishes now in the time zone given, one target per social account", () => {
    expect(postBody(fields())).toStrictEqual({
      body: {
        content: { parts: [{ text: "Hello from n8n" }] },
        schedule: { timeZone: "Europe/Paris", type: "now" },
        targets: [{ socialAccountId }],
      },
      ok: true,
    });
  });

  it("schedules a time without an offset on the time zone's clock", () => {
    const result = postBody(
      fields({ scheduledAt: "2026-12-01T09:30", when: "at" })
    );

    expect(result.ok && result.body.schedule).toStrictEqual({
      date: "2026-12-01",
      time: "09:30",
      timeZone: "Europe/Paris",
      type: "wallClock",
    });
  });

  it("schedules a time with an offset at that instant, keeping the time zone", () => {
    const result = postBody(
      fields({ scheduledAt: "2026-12-01T09:30:00+01:00", when: "at" })
    );

    expect(result.ok && result.body.schedule).toStrictEqual({
      at: "2026-12-01T08:30:00.000Z",
      timeZone: "Europe/Paris",
      type: "at",
    });
  });

  it("puts the post on a queue's next free time", () => {
    const result = postBody(fields({ queueId: " queue-1 ", when: "queue" }));

    expect(result.ok && result.body.schedule).toStrictEqual({
      queueId: "queue-1",
      type: "nextSlot",
    });
    expect(postBody(fields({ when: "queue" }))).toStrictEqual({
      message: "Choose the queue whose next free time the post takes",
      ok: false,
    });
  });

  it("saves a draft without a schedule or duplicate check", () => {
    const result = postBody(
      fields({
        additional: additionalFieldsOf({ allowDuplicate: true }),
        when: "draft",
      })
    );

    expect(result).toStrictEqual({
      body: {
        content: { parts: [{ text: "Hello from n8n" }] },
        targets: [{ socialAccountId }],
      },
      ok: true,
    });
  });

  it("explains a time zone or a date it can't read", () => {
    expect(postBody(fields({ timeZone: "Mars/Olympus" }))).toStrictEqual({
      message: '"Mars/Olympus" is not a time zone, such as Europe/Paris',
      ok: false,
    });
    expect(
      postBody(fields({ scheduledAt: "next week", when: "at" }))
    ).toStrictEqual({
      message: '"next week" is not a date and time, such as 2026-12-01T09:30',
      ok: false,
    });
  });

  it("asks for at least one social account", () => {
    expect(postBody(fields({ socialAccountIds: [] }))).toStrictEqual({
      message: "Choose at least one social account to post to",
      ok: false,
    });
  });

  it("carries media and their alt texts, texts per account, follow-ups and the duplicate check", () => {
    const additional = additionalFieldsOf({
      allowDuplicate: false,
      followUps: {
        followUp: [
          { delaySeconds: 90.7, text: "Second post" },
          { delaySeconds: 99_999, text: "Third post" },
          { text: "" },
        ],
      },
      media: {
        item: [
          { altText: "A cube", mediaId: " media-1 " },
          { altText: "", mediaId: "media-2" },
          { mediaId: "" },
        ],
      },
      textPerSocialAccount: {
        override: [
          { socialAccountId, text: "Hello, Bluesky" },
          { socialAccountId: "", text: "Dropped" },
        ],
      },
    });

    expect(postBody(fields({ additional }))).toStrictEqual({
      body: {
        allowDuplicate: false,
        content: {
          parts: [
            {
              altTexts: [{ mediaId: "media-1", text: "A cube" }],
              media: ["media-1", "media-2"],
              overrides: [{ socialAccountId, text: "Hello, Bluesky" }],
              text: "Hello from n8n",
            },
            { delaySeconds: 90, text: "Second post" },
            { delaySeconds: 86_400, text: "Third post" },
          ],
        },
        schedule: { timeZone: "Europe/Paris", type: "now" },
        targets: [{ socialAccountId }],
      },
      ok: true,
    });
  });
});

describe(scheduleOf, () => {
  it("answers the schedule of the Schedule operation, at a time or on a queue", () => {
    expect(
      scheduleOf({
        queueId: "",
        scheduledAt: "2026-07-01T18:00",
        timeZone: "America/New_York",
        when: "at",
      })
    ).toStrictEqual({
      body: {
        date: "2026-07-01",
        time: "18:00",
        timeZone: "America/New_York",
        type: "wallClock",
      },
      ok: true,
    });
    expect(
      scheduleOf({
        queueId: "queue-1",
        scheduledAt: "",
        timeZone: "UTC",
        when: "queue",
      })
    ).toStrictEqual({
      body: { queueId: "queue-1", type: "nextSlot" },
      ok: true,
    });
  });
});

describe(timeZoneOf, () => {
  it("prefers the field, then the workflow's time zone", () => {
    expect(timeZoneOf(" Asia/Tokyo ", "Europe/Paris")).toBe("Asia/Tokyo");
    expect(timeZoneOf("", "Europe/Paris")).toBe("Europe/Paris");
  });
});

describe(listOf, () => {
  it("splits on commas and drops empty values", () => {
    expect(listOf(" a, b,,c ")).toStrictEqual(["a", "b", "c"]);
    expect(listOf(undefined)).toStrictEqual([]);
  });
});
