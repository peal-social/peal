import { describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Tooltip, TooltipEvents } from "effect/ui/kit";
import { Locator } from "effect/ui/testing";
import { CalendarEvent, CalendarEventText } from "#pages/posts/calendar-event.ts";

// A calendar event reads nothing: the cell shows what the posts' list
// holds, and the post's first line is read (`Details`) only inside the
// event's tooltip, while it is open (DESIGN.md, Calendar). A scene settles
// only once every query of its component has a result, so a component that
// read `Details` could not be checked here without `loaded("details")`.

const postId = "post_00000000000000000000000000000001";

const props = {
  channels: "Northwind Bluesky",
  href: `/ws/posts/${postId}`,
  outside: false,
  postId,
  tone: "brand" as const,
  when: "Not scheduled",
};

const created = (text: string) => ({
  _tag: "Created" as const,
  approvedSubject: null,
  authorId: null,
  content: {
    overrides: {},
    parts: [{ altTexts: [], delaySeconds: 0, media: [], overrides: [], text }],
  },
  requests: 0,
  revision: 1,
  status: { _tag: "Draft" as const },
  targets: [],
  workspaceId: "ws_1f7abae8d4fc420e99c99744895f3b10",
});

describe("CalendarEvent", () => {
  it.effect(
    "shows the list's channels and opens no read until its tooltip opens, then one, gone when it closes",
    () =>
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(CalendarEvent, props);
        const textRead = Locator.attr("data-slot", "calendar-event-text-slot");

        // Mounted with no query result given: the event reads nothing.
        scene
          .expect(HtmlLocator.role("link", { name: "Northwind Bluesky, Not scheduled" }))
          .toHaveText("Northwind Bluesky")
          .expect(textRead)
          .toHaveCount(0);

        // Hover or focus opens the tooltip: it says the channels and the
        // time at once, and its one `CalendarEventText` reads the text.
        scene
          .childEmit(Tooltip, "tooltip", TooltipEvents.RequestedOpen())
          .expect(HtmlLocator.role("tooltip"))
          .toHaveText(/Northwind Bluesky · Not scheduled/u)
          .expect(textRead)
          .toHaveCount(1)
          .childEmit(Tooltip, "tooltip", TooltipEvents.RequestedClose())
          .expect(textRead)
          .toHaveCount(0);
      }),
  );
});

describe("CalendarEventText", () => {
  it.effect("shows the post's first line once its Details are read, nothing before", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(CalendarEventText, { postId });
      const text = Locator.attr("data-slot", "calendar-event-text");

      scene
        .keepPending("details")
        .expect(text)
        .toHaveText("")
        .loaded("details", {
          cursor: 1,
          state: Option.some(created("\nSpring sale starts today\nAll week long.")),
        } as never)
        .expect(text)
        .toHaveText("Spring sale starts today");
    }),
  );
});
