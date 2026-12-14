import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Calendar as CalendarIcon, Clock } from "lucide";
import { pad2 } from "#lib/calendar";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatCivilShortDate } from "#lib/intl-cache";
import {
  Calendar,
  CalendarHeading,
  CalendarMonthGrid,
  CalendarNav,
  CalendarNext,
  CalendarPrevious,
  CalendarRoot,
} from "#ui/calendar";
import { Popover, PopoverPopup, PopoverPortal, PopoverPositioner } from "#ui/popover";
import { TimeField, TimeFieldInput, TimeOfDay } from "#ui/time-field";

const FALLBACK_TODAY_ISO = "2026-12-14";
const decodeTimeOfDay = Schema.decodeUnknownOption(TimeOfDay);

const parseLocalDateTime = (
  raw: string,
): { readonly dateIso: string; readonly time: string } | null => {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/u.exec(raw.trim());
  if (match === null) {
    return null;
  }
  const dateIso = match[1];
  const time = match[2];
  if (dateIso === undefined || time === undefined) {
    return null;
  }
  return { dateIso, time };
};

const isoToUtcMidnight = (iso: string): DateTime.Utc => {
  const parsed = DateTime.make(`${iso}T00:00:00Z`);
  return parsed._tag === "Some"
    ? parsed.value
    : DateTime.makeUnsafe(`${FALLBACK_TODAY_ISO}T00:00:00Z`);
};

const monthStartOf = (date: DateTime.Utc): DateTime.Utc => {
  const year = DateTime.getPartUtc(date, "year");
  const month = DateTime.getPartUtc(date, "month");
  return DateTime.makeUnsafe(`${year}-${pad2(month)}-01T00:00:00Z`);
};

const addDaysUtc = (date: DateTime.Utc, days: number): DateTime.Utc => DateTime.add(date, { days });

const compactZoneLabel = (zone: string): string => {
  const segments = zone.split("/");
  const last = segments.at(-1) ?? zone;
  return last.replaceAll("_", " ");
};

const TodayIsoCommand = Command.make("peal/schedule-picker/TodayIso", {}, () =>
  Effect.map(DateTime.now, (now) => {
    const parts = DateTime.toParts(DateTime.setZone(now, DateTime.zoneMakeLocal()));
    return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
  }),
);

const ScheduleDateTimePickerProps = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  open: Schema.Boolean,
  value: Schema.String,
  label: Schema.String,
  variant: Schema.optionalKey(Schema.Literals(["pill", "field"])),
  disabled: Schema.optionalKey(Schema.Boolean),
  invalid: Schema.optionalKey(Schema.Boolean),
  describedBy: Schema.optionalKey(Schema.String),
  timeZoneLabel: Schema.optionalKey(Schema.String),
});

const ScheduleDateTimePickerModel = Schema.Struct({
  todayIso: Schema.String,
  monthIso: Schema.String,
});

const ScheduleDateTimePickerMsg = UiSchema.TaggedEnum({
  LoadedToday: { todayIso: Schema.String },
  RequestedOpen: {},
  RequestedClose: {},
  PickedDate: { dateIso: Schema.String },
  ChangedMonth: { monthIso: Schema.String },
  ChangedTime: { time: Schema.String },
});

const ScheduleDateTimePickerEvents = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  Changed: { value: Schema.String },
});

const formatTriggerLabel = (raw: string, todayIso: string): string => {
  const parsed = parseLocalDateTime(raw);
  if (parsed === null) {
    return t("composer.schedule.pickDate");
  }
  const todayUtc = isoToUtcMidnight(todayIso);
  const tomorrowIso = DateTime.formatIsoDateUtc(addDaysUtc(todayUtc, 1));
  let dayLabel: string;
  if (parsed.dateIso === todayIso) {
    dayLabel = t("composer.schedule.today");
  } else if (parsed.dateIso === tomorrowIso) {
    dayLabel = t("composer.schedule.tomorrow");
  } else {
    dayLabel = formatCivilShortDate(DateTime.toEpochMillis(isoToUtcMidnight(parsed.dateIso)));
  }
  return `${dayLabel}, ${parsed.time}`;
};

/**
 * Reusable Peal-branded schedule date & time picker backed by `#ui/popover`,
 * `#ui/calendar`, and `#ui/time-field`. Replaces raw browser `<input type="datetime-local">`
 * popups across `+ New post`, `+ New article`, and `ArticleInspector`.
 */
export const ScheduleDateTimePicker = Html.component({
  name: "ScheduleDateTimePicker",
  restore: false,
  props: ScheduleDateTimePickerProps,
  model: ScheduleDateTimePickerModel,
  message: ScheduleDateTimePickerMsg,
  events: ScheduleDateTimePickerEvents,
}).make({
  init: ($) => {
    const parsed = parseLocalDateTime($.props.value);
    const initialDate = isoToUtcMidnight(parsed?.dateIso ?? FALLBACK_TODAY_ISO);
    const initialMonth = DateTime.formatIsoDateUtc(monthStartOf(initialDate));
    return $.set({
      todayIso: parsed?.dateIso ?? FALLBACK_TODAY_ISO,
      monthIso: initialMonth,
    }).run(
      TodayIsoCommand.make({}).pipe(
        Command.map((todayIso) => ScheduleDateTimePickerMsg.LoadedToday({ todayIso })),
      ),
    );
  },
  update: {
    LoadedToday: ($, { todayIso }) => {
      const parsed = parseLocalDateTime($.props.value);
      const anchor = isoToUtcMidnight(parsed?.dateIso ?? todayIso);
      return $.evolve({
        todayIso,
        monthIso: DateTime.formatIsoDateUtc(monthStartOf(anchor)),
      });
    },

    RequestedOpen: ($) => {
      const parsed = parseLocalDateTime($.props.value);
      const anchor = isoToUtcMidnight(parsed?.dateIso ?? $.model.todayIso);
      return $.evolve({
        monthIso: DateTime.formatIsoDateUtc(monthStartOf(anchor)),
      }).emit(ScheduleDateTimePickerEvents.RequestedOpen());
    },

    RequestedClose: ($) => $.emit(ScheduleDateTimePickerEvents.RequestedClose()),

    PickedDate: ($, { dateIso }) => {
      const parsed = parseLocalDateTime($.props.value);
      const time = parsed?.time ?? "09:00";
      return $.evolve({
        monthIso: DateTime.formatIsoDateUtc(monthStartOf(isoToUtcMidnight(dateIso))),
      }).emit(ScheduleDateTimePickerEvents.Changed({ value: `${dateIso}T${time}` }));
    },

    ChangedMonth: ($, { monthIso }) => $.evolve({ monthIso }),

    ChangedTime: ($, { time }) => {
      const hhmm = time.slice(0, 5);
      if (!/^\d{2}:\d{2}$/u.test(hhmm)) {
        return $.model;
      }
      const parsed = parseLocalDateTime($.props.value);
      const dateIso = parsed?.dateIso ?? $.model.todayIso;
      return $.emit(ScheduleDateTimePickerEvents.Changed({ value: `${dateIso}T${hhmm}` }));
    },
  },
  view: (h, model) => {
    const parsed = parseLocalDateTime(h.props.value);
    const todayUtc = isoToUtcMidnight(model.todayIso);
    const selectedDateUtc = parsed !== null ? isoToUtcMidnight(parsed.dateIso) : null;
    const monthUtc = isoToUtcMidnight(model.monthIso);
    const activeTime = parsed?.time ?? "09:00";
    const activeTimeOfDay = Option.getOrNull(decodeTimeOfDay(activeTime));
    const variant = h.props.variant ?? "pill";

    return Popover(h, {
      key: `schedule-dt-popover-${h.props.id ?? variant}`,
      props: {
        open: h.props.open,
        side: "bottom",
        align: "start",
        sideOffset: 6,
      },
      onEmit: {
        RequestedOpen: () => ScheduleDateTimePickerMsg.RequestedOpen(),
        RequestedClose: () => ScheduleDateTimePickerMsg.RequestedClose(),
        Settled: () => undefined,
      },
      view: (popover) =>
        h.div.class("inline-flex").children(
          popover
            .trigger({
              element: h.button
                .attrs({
                  id: h.props.id,
                  type: "button",
                  "aria-label": h.props.label,
                  "aria-invalid": h.props.invalid === true ? "true" : undefined,
                  "aria-describedby": h.props.invalid === true ? h.props.describedBy : undefined,
                  disabled: h.props.disabled === true ? "" : undefined,
                })
                .class(
                  cn(
                    "inline-flex cursor-pointer items-center gap-1.5 border-[0.5px] font-medium " +
                      "whitespace-nowrap tabular-nums transition-[background-color,border-color,color] duration-120 " +
                      "disabled:cursor-not-allowed disabled:opacity-45",
                    variant === "pill"
                      ? "border-hairline bg-surface-overlay-control text-ink-primary hover:bg-surface-overlay-active h-6 rounded-full px-2 text-[12px] leading-[1.35]"
                      : "rounded-control border-control bg-canvas text-ink-primary hover:bg-surface-subtle h-7 w-full justify-between px-2.5 text-xs",
                    h.props.open && "border-brand/60 bg-surface-overlay-active",
                    h.props.invalid === true && "border-danger-text/70 text-danger-text",
                  ),
                ),
            })
            .children(
              icon(h, CalendarIcon, { class: "size-3 shrink-0 text-ink-tertiary" }),
              h.span
                .class("truncate leading-[1.35]")
                .children(formatTriggerLabel(h.props.value, model.todayIso)),
            ),

          popover.mounted &&
            PopoverPortal(h, popover)?.children(
              PopoverPositioner(h, popover).children(
                PopoverPopup(h, popover, {
                  size: "filter",
                  class: "w-[260px] overflow-hidden rounded-[12px] p-3",
                }).children(
                  // Peal brand-matched Calendar month grid
                  Calendar(h, {
                    key: "schedule-calendar",
                    props: {
                      value: selectedDateUtc,
                      month: monthUtc,
                      today: todayUtc,
                      min: todayUtc,
                      firstDayOfWeek: 1,
                    },
                    onEmit: {
                      Picked: ({ date }) =>
                        ScheduleDateTimePickerMsg.PickedDate({
                          dateIso: DateTime.formatIsoDateUtc(date),
                        }),
                      RequestedMonth: ({ month }) =>
                        ScheduleDateTimePickerMsg.ChangedMonth({
                          monthIso: DateTime.formatIsoDateUtc(month),
                        }),
                    },
                    view: (calendar) => {
                      const [firstMonth] = calendar.months;
                      return CalendarRoot(h, calendar, { class: "w-full gap-2" }).children(
                        CalendarNav(h, { class: "px-0.5" }).children(
                          CalendarHeading(h, firstMonth),
                          h.div.class("flex items-center gap-0.5").children(
                            CalendarPrevious(h, calendar, {
                              class: "size-6 rounded-full",
                            }),
                            CalendarNext(h, calendar, {
                              class: "size-6 rounded-full",
                            }),
                          ),
                        ),
                        CalendarMonthGrid(h, calendar, firstMonth),
                      );
                    },
                  }),

                  // Brand-matched Peal TimeField footer
                  h.div
                    .class(
                      "mt-2.5 flex items-center justify-between gap-2 border-t-[0.5px] border-hairline pt-2.5",
                    )
                    .children(
                      h.div
                        .class("flex min-w-0 items-center gap-1.5")
                        .children(
                          icon(h, Clock, { class: "size-3 shrink-0 text-ink-tertiary" }),
                          h.span
                            .class("text-[12px] font-medium text-ink-secondary")
                            .children(t("composer.schedule.timeLabel")),
                          h.props.timeZoneLabel !== undefined &&
                            h.props.timeZoneLabel !== "" &&
                            h.span
                              .class("truncate text-[10.5px] text-ink-tertiary")
                              .children(compactZoneLabel(h.props.timeZoneLabel)),
                        ),
                      TimeField(h, {
                        key: `schedule-time-field-${h.props.id ?? variant}`,
                        props: {
                          name: `schedule-time-${h.props.id ?? variant}`,
                          value: activeTimeOfDay,
                          hourCycle: "h23",
                          disabled: h.props.disabled === true,
                        },
                        onEmit: {
                          Committed: ({ time }) =>
                            time !== null
                              ? ScheduleDateTimePickerMsg.ChangedTime({ time })
                              : undefined,
                        },
                        view: (timeField) =>
                          TimeFieldInput(h, timeField, {
                            label: t("composer.schedule.timeLabel"),
                            placeholder: "09:00",
                            class:
                              "h-7 w-[72px] rounded-control border-[0.5px] border-control bg-canvas px-2 " +
                              "text-center text-xs font-medium text-ink-primary tabular-nums",
                          }),
                      }),
                    ),
                ),
              ),
            ),
        ),
    });
  },
});
