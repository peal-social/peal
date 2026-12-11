import { Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { PostId } from "peal-domain-shared/Post.id";
import { uiTooltip } from "peal-ui/effect/overlays";
import { calendarEventClass, uiCalendarEventBody } from "peal-ui/effect/workspace/calendar";
import { PublishingUI } from "#api/domain-ui.ts";
import { firstLineOf } from "#pages/posts/post-actions.ts";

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
  /** The time shown before the text, in the week and day views. */
  time: Schema.optional(Schema.String),
  tone: ToneSchema,
  /** In a day outside the month shown. */
  outside: Schema.Boolean,
});

/**
 * The line an event shows for a post: its text's first line, or where it
 * goes while the text is being read, or when it has none.
 */
export const eventTitleOf = (firstLine: string, channels: string): string =>
  firstLine === "" ? channels : firstLine;

/**
 * What an event's tooltip says, and its name for assistive tech: the
 * post's first line, then its channels and when it goes out (the channels
 * once when the post has no text to show).
 */
export const eventLabelOf = (
  firstLine: string,
  channels: string,
  when: string,
  separator: string,
): string => [...(firstLine === "" ? [] : [firstLine]), channels, when].join(separator);

/**
 * A post in the calendar (DESIGN.md, Calendar): a link to its page drawn as
 * an event row, its status dot, its time in the week and day views, and its
 * text's first line, which its own `Details` read gives (as the post page's
 * title does); until then, and for a post without text, its channels. A
 * tooltip carries the whole first line, the channels and the time, which
 * also name the link.
 */
export const CalendarEvent = Html.component({
  message: CalendarEventMsg,
  model: Schema.Boolean,
  name: "CalendarEvent",
  props: CalendarEventProps,
  queries: {
    details: {
      args: ({ props }) => ({ key: PostId.make(props.postId) }),
      query: PublishingUI.Details,
    },
  },
  restore: false,
}).make({
  init: () => false,
  update: {
    ClosedTooltip: ($) => $.set(false),
    OpenedTooltip: ($) => $.set(true),
  },
  view: (h, open) => {
    const props = h.props;
    const firstLine = Option.match(AsyncResult.value(h.queries.details), {
      onNone: () => "",
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () => "",
          onSome: (post) =>
            post._tag === "Created" ? firstLineOf(post.content.parts[0]?.text ?? "") : "",
        }),
    });

    return uiTooltip(h, {
      href: props.href,
      key: "tooltip",
      label: eventLabelOf(firstLine, props.channels, props.when, " · "),
      onClose: () => CalendarEventMsg.ClosedTooltip(),
      onOpen: () => CalendarEventMsg.OpenedTooltip(),
      open,
      trigger: uiCalendarEventBody(h, {
        title: eventTitleOf(firstLine, props.channels),
        tone: props.tone,
        ...(props.time !== undefined ? { time: props.time } : {}),
      }),
      triggerAriaLabel: eventLabelOf(firstLine, props.channels, props.when, ", "),
      triggerClassName: calendarEventClass(props.outside),
      triggerSlot: "calendar-event",
      wrap: true,
      wrapperClassName: "flex w-full min-w-0",
    });
  },
});
