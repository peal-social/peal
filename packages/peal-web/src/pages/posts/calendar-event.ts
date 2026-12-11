import { Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { PostId } from "peal-domain-shared/Post.id";
import { uiTooltip } from "peal-ui/effect/overlays";
import { calendarEventClass, uiCalendarEventBody } from "peal-ui/effect/workspace/calendar";
import { PublishingUI } from "#api/domain-ui.ts";
import { firstLineOf } from "#pages/posts/post-actions.ts";

/**
 * A post's first line in its calendar event's tooltip (DESIGN.md,
 * Calendar): the one place the calendar reads a post's `Details`, drawn
 * only while that tooltip is open, so a month opens no read until a
 * pointer rests on an event or focus reaches it. Nothing while the text
 * is read, or for a post without text.
 */
export const CalendarEventText = Html.component({
  message: Schema.Never,
  model: Schema.Null,
  name: "CalendarEventText",
  props: Schema.Struct({ postId: Schema.String }),
  queries: {
    details: {
      args: ({ props }) => ({ key: PostId.make(props.postId) }),
      query: PublishingUI.Details,
    },
  },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const line = Option.match(AsyncResult.value(h.queries.details), {
      onNone: () => "",
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () => "",
          onSome: (post) =>
            post._tag === "Created" ? firstLineOf(post.content.parts[0]?.text ?? "") : "",
        }),
    });

    return line === ""
      ? h.span.attr("data-slot", "calendar-event-text").class("hidden")
      : h.span
          .attr("data-slot", "calendar-event-text")
          .class("font-medium text-foreground")
          .children(line);
  },
});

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
  postId: Schema.String,
  /** The post's page. */
  href: Schema.String,
  /** Where it goes: its channels' names, or the post's name when none is known. */
  channels: Schema.String,
  /** When it goes out, written whole, for the tooltip and the event's name. */
  when: Schema.String,
  /** The time shown before the channels, in the week view and the "+N" popover. */
  time: Schema.optional(Schema.String),
  tone: ToneSchema,
  /** In a day outside the month shown. */
  outside: Schema.Boolean,
});

/**
 * A post in the calendar (DESIGN.md, Calendar): a link to its page drawn as
 * an event row with what the posts' list holds, its status dot, its time in
 * the week view and its channels; the link is named by the channels and
 * when it goes out. Its tooltip says the same and, while it is open, reads
 * the post's first line (`CalendarEventText`): the only read an event opens.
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

    return uiTooltip(h, {
      content: h.span
        .attr("data-slot", "calendar-event-tooltip")
        .class("flex min-w-0 flex-col gap-0.5")
        .children(
          open &&
            h.span
              .attr("data-slot", "calendar-event-text-slot")
              .class("contents")
              .children(CalendarEventText(h, { key: "text", props: { postId: props.postId } })),
          h.span.children(`${props.channels} · ${props.when}`),
        ),
      href: props.href,
      key: "tooltip",
      label: `${props.channels}, ${props.when}`,
      onClose: () => CalendarEventMsg.ClosedTooltip(),
      onOpen: () => CalendarEventMsg.OpenedTooltip(),
      open,
      trigger: uiCalendarEventBody(h, {
        title: props.channels,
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
