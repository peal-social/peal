import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { uiTooltip } from "peal-ui/effect/overlays";
import { calendarEventClass, uiCalendarEventBody } from "peal-ui/effect/workspace/calendar";

const CalendarEventMsg = UiSchema.TaggedEnum({
  ClosedTooltip: {},
  OpenedTooltip: {},
});

const ToneSchema = Schema.Literals([
  "brand",
  "destructive",
  "neutral",
  "success",
  "unconfirmed",
  "warning",
]);

export const CalendarEventProps = Schema.Struct({
  /** The post's page. */
  href: Schema.String,
  /** The first line of what it says, as the posts' list keeps it; null for a post with no text. */
  firstLine: Schema.NullOr(Schema.String),
  /** Where it goes: its channels' names, or the post's name when none is known. */
  channels: Schema.String,
  /** When it goes out, written whole, for the tooltip and the event's name. */
  when: Schema.String,
  /** The time shown before the first line, in the week view and the "+N" popover. */
  time: Schema.optional(Schema.String),
  tone: ToneSchema,
  /** In a day outside the month shown. */
  outside: Schema.Boolean,
});

/**
 * A post in the calendar (DESIGN.md, Calendar): a link to its page drawn as
 * an event row with what the posts' list holds, its status dot, its time in
 * the week view and the "+N" popover, and its first line, or its channels
 * for a post with no text. The link is named by the first line, the
 * channels and when it goes out; its tooltip says them. It reads nothing.
 */
export const CalendarEvent = Html.component({
  message: CalendarEventMsg,
  model: Schema.Boolean,
  name: "CalendarEvent",
  props: CalendarEventProps,
  restore: false,
}).make({
  init: () => false,
  update: {
    ClosedTooltip: ($) => $.set(false),
    OpenedTooltip: ($) => $.set(true),
  },
  view: (h, open) => {
    const props = h.props;
    const line = props.firstLine ?? "";

    return uiTooltip(h, {
      content: h.span
        .attr("data-slot", "calendar-event-tooltip")
        .class("flex min-w-0 flex-col gap-0.5")
        .children(
          open &&
            line !== "" &&
            h.span
              .attr("data-slot", "calendar-event-text")
              .attr("dir", "auto")
              .class("font-medium text-foreground")
              .children(line),
          h.span.children(`${props.channels} · ${props.when}`),
        ),
      href: props.href,
      key: "tooltip",
      label:
        line === ""
          ? `${props.channels}, ${props.when}`
          : `${line}, ${props.channels}, ${props.when}`,
      onClose: () => CalendarEventMsg.ClosedTooltip(),
      onOpen: () => CalendarEventMsg.OpenedTooltip(),
      open,
      trigger: uiCalendarEventBody(h, {
        title: line === "" ? props.channels : line,
        tone: props.tone,
        ...(props.time !== undefined ? { time: props.time } : {}),
      }),
      triggerClassName: calendarEventClass(props.outside),
      triggerSlot: "calendar-event",
      wrap: true,
      wrapperClassName: "flex w-full min-w-0",
    });
  },
});
