import { describe, expect, it } from "@effect/vitest";
import { eventLabelOf, eventTitleOf } from "#pages/posts/calendar-event.ts";

const channels = "Northwind Bluesky · Northwind Mastodon";

describe(eventTitleOf, () => {
  it("shows the post's first line once it is read", () => {
    expect(eventTitleOf("Spring sale starts today", channels)).toBe("Spring sale starts today");
  });

  it("shows where the post goes while its text is read, or when it has none", () => {
    expect(eventTitleOf("", channels)).toBe(channels);
  });
});

describe(eventLabelOf, () => {
  it("names the post by its first line, then its channels and when it goes out", () => {
    expect(eventLabelOf("Spring sale starts today", channels, "Not scheduled", ", ")).toBe(
      `Spring sale starts today, ${channels}, Not scheduled`,
    );
  });

  it("names the channels once when there is no first line to show", () => {
    expect(eventLabelOf("", channels, "Not scheduled", " · ")).toBe(`${channels} · Not scheduled`);
  });
});
