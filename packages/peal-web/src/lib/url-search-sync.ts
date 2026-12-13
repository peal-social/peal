import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

const UrlSearchSyncProps = Schema.Struct({
  view: Schema.NullOr(Schema.String),
  filter: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const UrlSearchSyncEvents = UiSchema.TaggedEnum({
  Changed: {
    view: Schema.NullOr(Schema.String),
    filter: Schema.NullOr(Schema.String),
  },
});

/**
 * Keyed zero-DOM observer component that reconciles external URL search param
 * changes (sidebar navigation, Command Palette jumps, browser Back/Forward)
 * into screens mounted under a stable workspace key.
 */
export const UrlSearchSync = Html.component({
  name: "UrlSearchSync",
  restore: false,
  props: UrlSearchSyncProps,
  model: Schema.Null,
  message: UiSchema.TaggedEnum({}),
  events: UrlSearchSyncEvents,
}).make({
  init: ($) =>
    $.set(null).emit(
      UrlSearchSyncEvents.Changed({
        view: $.props.view,
        filter: $.props.filter ?? null,
      }),
    ),
  update: {},
  view: (h) => h.span.attr("aria-hidden", "true").class("hidden"),
});
