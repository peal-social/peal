import { describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Tooltip, TooltipEvents } from "effect/ui/kit";
import { Locator } from "effect/ui/testing";
import { CalendarEvent } from "#pages/posts/calendar-event.ts";

// A calendar event reads nothing: the cell and its tooltip show what the
// posts' list holds, the post's first line and its channels (DESIGN.md,
// Calendar). A scene settles only once every query of its component has a
// result, so one that read `Details` could not settle here without
// `loaded("details")`.

const props = {
  channels: "Northwind Bluesky",
  firstLine: "Spring sale starts today",
  href: "/ws/posts/post_00000000000000000000000000000001",
  outside: false,
  tone: "brand" as const,
  when: "Not scheduled",
};

describe("CalendarEvent", () => {
  it.effect("shows the post's first line, and its tooltip says it with the channels and time", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(CalendarEvent, props);

      scene
        .expect(
          HtmlLocator.role("link", {
            name: "Spring sale starts today, Northwind Bluesky, Not scheduled",
          }),
        )
        .toHaveText("Spring sale starts today")
        .childEmit(Tooltip, "tooltip", TooltipEvents.RequestedOpen())
        .expect(Locator.attr("data-slot", "calendar-event-text"))
        .toHaveText("Spring sale starts today")
        .expect(HtmlLocator.role("tooltip"))
        .toHaveText(/Northwind Bluesky · Not scheduled/u);
    }),
  );

  it.effect("shows the channels for a post with no text, and its tooltip no first line", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(CalendarEvent, { ...props, firstLine: null });

      scene
        .expect(HtmlLocator.role("link", { name: "Northwind Bluesky, Not scheduled" }))
        .toHaveText("Northwind Bluesky")
        .childEmit(Tooltip, "tooltip", TooltipEvents.RequestedOpen())
        .expect(Locator.attr("data-slot", "calendar-event-text"))
        .toHaveCount(0)
        .expect(HtmlLocator.role("tooltip"))
        .toHaveText(/Northwind Bluesky · Not scheduled/u);
    }),
  );
});
