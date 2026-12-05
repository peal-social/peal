import { Effect, Schema } from "effect";
import { Command, Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Minus, Plus } from "lucide";

import { graduatedTotal } from "../lib/graduated";
import type { PriceBand } from "../lib/graduated";
import { PricingChanged } from "../lib/site/measurement/pricing-changed";
import { makeIslandHydrator } from "./astro-client";
import { cx } from "./cx";
import { icon } from "./icon";
import { buttonClasses } from "./primitives";
import {
  AccountPricerSidePlanSchema,
  AccountPricerTextSchema,
  PriceBandSchema,
} from "./site-types";

const AccountPricerIslandPropsSchema = Schema.Struct({
  bands: Schema.Array(PriceBandSchema),
  cloudItems: Schema.optional(Schema.Array(Schema.String)),
  cta: Schema.optional(
    Schema.Struct({
      href: Schema.String,
      label: Schema.String,
    })
  ),
  initial: Schema.Number,
  locale: Schema.String,
  max: Schema.Number,
  sidePlans: Schema.Array(AccountPricerSidePlanSchema),
  text: AccountPricerTextSchema,
});

const AccountPricerModel = Schema.Struct({
  accounts: Schema.Number,
  seq: Schema.Number,
});

const AccountPricerMsg = UiSchema.TaggedEnum({
  SetAccounts: { accounts: Schema.Number },
  Settle: { accounts: Schema.Number, band: Schema.Number, seq: Schema.Number },
  Step: { delta: Schema.Number },
});

const ScheduleSettleCmd = Command.make(
  "PealAccountPricerSettle",
  {
    args: {
      accounts: Schema.Number,
      band: Schema.Number,
      seq: Schema.Number,
    },
  },
  ({ accounts, band, seq }) =>
    Effect.sleep("2 seconds").pipe(
      Effect.as(AccountPricerMsg.Settle({ accounts, band, seq }))
    )
);

const DispatchPricingChangedCmd = Command.make(
  "PealAccountPricerDispatch",
  { args: { accounts: Schema.Number, band: Schema.Number } },
  ({ accounts, band }) =>
    Effect.sync(() => {
      globalThis.dispatchEvent?.(new PricingChanged({ accounts, band }));

      return Component.noop;
    })
);

const steps = 1000;
const weights = [1, 1.3, 1.7, 1.7];
const largest = 99_999_999;

const stopTones = ["bg-sun", "bg-lavender", "bg-brand", "bg-brand"] as const;

const fill = (template: string, values: Readonly<Record<string, string>>) =>
  template.replaceAll(
    /\{(?<name>\w+)\}/gu,
    (whole, name: string) => values[name] ?? whole
  );

interface Segment {
  readonly band: PriceBand;
  readonly end: number;
  readonly first: number;
  readonly from: number;
  readonly start: number;
  readonly to: number;
}

const segmentsOf = (bands: readonly PriceBand[], max: number): Segment[] => {
  const total = bands.reduce(
    (sum, _band, index) => sum + (weights[index] ?? 1),
    0
  );

  const segments: Segment[] = [];
  let start = 0;
  let from = 0;

  for (const [index, band] of bands.entries()) {
    const end = start + (steps * (weights[index] ?? 1)) / total;
    const to = band.upTo ?? max;

    segments.push({ band, end, first: from + 1, from, start, to });
    start = end;
    from = to;
  }

  return segments;
};

const isOpen = (segment: Segment) => segment.band.upTo === null;

const accountsAt = (segments: readonly Segment[], position: number) => {
  const segment =
    segments.find((each) => position <= each.end) ?? segments.at(-1);

  if (segment === undefined) {
    return 0;
  }

  const share = Math.max(
    0,
    (position - segment.start) / (segment.end - segment.start)
  );

  return Math.round(
    isOpen(segment)
      ? segment.from * (segment.to / segment.from) ** share
      : segment.from + share * (segment.to - segment.from)
  );
};

const positionOf = (segments: readonly Segment[], accounts: number) => {
  const segment =
    segments.find((each) => accounts <= each.to) ?? segments.at(-1);

  if (segment === undefined) {
    return 0;
  }

  const share = Math.min(
    1,
    isOpen(segment)
      ? Math.log(Math.max(accounts, segment.from) / segment.from) /
          Math.log(segment.to / segment.from)
      : (accounts - segment.from) / (segment.to - segment.from)
  );

  return segment.start + share * (segment.end - segment.start);
};

const bandIndexOf = (bands: readonly PriceBand[], accounts: number) =>
  Math.max(
    0,
    bands.findIndex((band) => band.upTo === null || accounts <= band.upTo)
  );

const clampAccounts = (value: number) =>
  Math.min(largest, Math.max(0, Math.round(Number.isNaN(value) ? 0 : value)));

export const AccountPricerIsland = Html.component({
  message: AccountPricerMsg,
  model: AccountPricerModel,
  name: "PealAccountPricer",
  props: AccountPricerIslandPropsSchema,
}).make({
  init: ({ props }) => ({ accounts: props.initial, seq: 0 }),
  update: {
    SetAccounts: ($, { accounts }) => {
      const next = clampAccounts(accounts);
      const seq = $.model.seq + 1;
      const band = bandIndexOf($.props.bands, next);

      return $.evolve({ accounts: next, seq }).run(
        ScheduleSettleCmd.make({ accounts: next, band, seq })
      );
    },
    Settle: ($, { accounts, band, seq }) =>
      seq === $.model.seq
        ? $.run(DispatchPricingChangedCmd.make({ accounts, band }))
        : $.model,
    Step: ($, { delta }) => {
      const next = clampAccounts($.model.accounts + delta);
      const seq = $.model.seq + 1;
      const band = bandIndexOf($.props.bands, next);

      return $.evolve({ accounts: next, seq }).run(
        ScheduleSettleCmd.make({ accounts: next, band, seq })
      );
    },
  },
  view: (h, model) => {
    const { bands, cloudItems, cta, locale, max, sidePlans, text } = h.props;
    const { accounts } = model;
    const segments = segmentsOf(bands, max);
    const position = positionOf(segments, accounts);
    const bandIndex = bandIndexOf(bands, accounts);
    const band = bands[bandIndex];
    const total = graduatedTotal(bands, accounts);
    const percent = `${String((position / steps) * 100)}%`;

    const count = (value: number) =>
      new Intl.NumberFormat(locale).format(value);

    const dollars = (cents: number) =>
      new Intl.NumberFormat(locale, {
        currency: "USD",
        maximumFractionDigits: 2,
        minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
        style: "currency",
      }).format(cents / 100);

    const averageLabel = fill(text.average, {
      price: dollars(total / Math.max(1, accounts)),
    });

    const valueText = fill(text.valueText, { count: count(accounts) });

    return h.div.attr("data-slot", "account-pricer").children(
      h.div
        .class(
          "border-border flex flex-col items-center gap-10 border-b px-6 py-10 sm:px-8 sm:py-12"
        )
        .children(
          h.div.class("flex flex-col items-center gap-2").children(
            h.label
              .attr("for", "peal-account-count")
              .class(
                "text-muted-foreground font-mono text-xs tracking-[0.04em]"
              )
              .children(text.label),
            h.div.class("flex items-center gap-3").children(
              h.button
                .attrs({
                  "aria-label": text.decrease,
                  type: "button",
                })
                .prop("disabled", accounts === 0)
                .class(buttonClasses("outline", "icon"))
                .on("click", () => AccountPricerMsg.Step({ delta: -1 }))
                .children(icon(h, Minus, "size-4 shrink-0")),
              h.input
                .attrs({
                  id: "peal-account-count",
                  inputmode: "numeric",
                  max: String(largest),
                  min: "0",
                  type: "number",
                })
                .prop("value", String(accounts))
                .style({ "--digits": `${String(accounts).length + 1}ch` })
                .class(
                  "text-foreground h-auto w-(--digits) min-w-[3ch] border-0 bg-transparent p-0 text-center text-5xl font-semibold tracking-[-0.025em] tabular-nums outline-none [&::-webkit-inner-spin-button]:appearance-none"
                )
                .on("input", ({ value }) =>
                  AccountPricerMsg.SetAccounts({
                    accounts: Math.trunc(Number(value)),
                  })
                ),
              h.button
                .attrs({
                  "aria-label": text.increase,
                  type: "button",
                })
                .prop("disabled", accounts >= largest)
                .class(buttonClasses("outline", "icon"))
                .on("click", () => AccountPricerMsg.Step({ delta: 1 }))
                .children(icon(h, Plus, "size-4 shrink-0"))
            )
          ),
          h.div.class("w-full").children(
            h.div
              .class(
                "relative flex h-16 w-full touch-none items-end pb-3 select-none"
              )
              .children(
                h.div
                  .class("bg-border relative h-1.5 w-full rounded-full")
                  .style({ "--filled": percent })
                  .children(
                    h.span
                      .attr("aria-hidden", "true")
                      .class(
                        "absolute inset-0 rounded-full bg-[linear-gradient(90deg,var(--brand),var(--lavender)_70%,var(--sun))] [clip-path:inset(0_calc(100%-var(--filled))_0_0_round_999px)] transition-[clip-path] duration-150 ease-out motion-reduce:transition-none"
                      ),
                    ...segments.slice(1).map((segment) => {
                      const passed = position >= segment.start;

                      return h.span
                        .key(String(segment.start))
                        .attr("aria-hidden", "true")
                        .class(
                          "bg-background absolute top-1/2 left-(--stop) grid -translate-x-1/2 -translate-y-1/2 grid-cols-2 gap-px p-px"
                        )
                        .style({
                          "--stop": `${String((segment.start / steps) * 100)}%`,
                        })
                        .children(
                          ...stopTones.map((tone, index) =>
                            h.span
                              .key(`${tone}-${String(index)}`)
                              .class(
                                cx(
                                  "size-[5px] transition-colors duration-200 motion-reduce:transition-none",
                                  passed ? tone : "bg-border"
                                )
                              )
                          )
                        );
                    }),
                    h.span
                      .attr("aria-hidden", "true")
                      .class(
                        "pointer-events-none absolute top-1/2 left-(--filled) -translate-x-1/2 -translate-y-1/2"
                      )
                      .children(
                        h.span.class(
                          "bg-background border-brand block size-5 rounded-[3px] border-[3px]"
                        ),
                        h.span
                          .class(
                            "bg-foreground text-background absolute bottom-full left-1/2 mb-3 flex -translate-x-1/2 items-center gap-1.5 rounded-[6px] px-2 py-1 font-mono text-[11px] whitespace-nowrap tabular-nums"
                          )
                          .children(
                            valueText,
                            h.span.class("opacity-60").children("·"),
                            h.span.children(
                              band === undefined || band.monthly === 0
                                ? text.free
                                : fill(text.perAccount, {
                                    price: dollars(band.monthly),
                                  })
                            )
                          )
                      ),
                    h.input
                      .attrs({
                        "aria-label": text.label,
                        "aria-valuetext": valueText,
                        max: String(steps),
                        min: "0",
                        step: "1",
                        type: "range",
                      })
                      .prop("value", String(Math.round(position)))
                      .class(
                        "absolute inset-x-0 -top-4 h-10 w-full cursor-pointer opacity-0"
                      )
                      .on("input", ({ value }) =>
                        AccountPricerMsg.SetAccounts({
                          accounts: accountsAt(segments, Number(value)),
                        })
                      )
                  )
              ),
            h.ol
              .attr("aria-hidden", "true")
              .class(
                "mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:relative sm:block sm:h-11"
              )
              .children(
                ...segments.map((segment, index) =>
                  h.li
                    .key(String(segment.start))
                    .class(
                      cx(
                        "flex flex-col gap-0.5 rounded-[4px] font-mono text-xs tabular-nums transition-colors duration-200 sm:absolute sm:top-0 sm:left-(--stop) sm:-ms-1.5 sm:px-1.5 sm:py-1",
                        index === bandIndex
                          ? "text-foreground bg-brand-tint"
                          : "text-muted-foreground"
                      )
                    )
                    .style({
                      "--stop": `${String((segment.start / steps) * 100)}%`,
                    })
                    .children(
                      h.span.children(
                        segment.band.upTo === null
                          ? fill(text.last, { from: count(segment.first) })
                          : fill(text.range, {
                              from: count(segment.first),
                              to: count(segment.to),
                            })
                      ),
                      h.span.class("opacity-80").children(
                        segment.band.monthly === 0
                          ? text.free
                          : fill(text.perAccount, {
                              price: dollars(segment.band.monthly),
                            })
                      )
                    )
                )
              )
          )
        ),
      h.div
        .class(
          "grid lg:grid-cols-3 lg:grid-rows-[auto_auto_auto_1fr] lg:gap-y-6"
        )
        .children(
          h.div
            .class(
              "border-border flex flex-col gap-6 border-b p-6 sm:p-8 lg:row-span-4 lg:grid lg:grid-rows-subgrid lg:border-e lg:border-b-0"
            )
            .children(
              h.div.children(
                h.h3
                  .class("text-foreground text-[15px] font-semibold")
                  .children(text.cloud.title),
                h.p
                  .class("text-muted-foreground mt-1 text-sm")
                  .children(text.cloud.line)
              ),
              h.div.children(
                h.div
                  .attr("aria-hidden", "true")
                  .children(
                    h.p
                      .class("flex flex-wrap items-baseline gap-x-2")
                      .children(
                        h.span
                          .class(
                            "text-foreground text-[40px] leading-none font-semibold tracking-[-0.025em] tabular-nums"
                          )
                          .children(total === 0 ? text.free : dollars(total)),
                        total === 0
                          ? null
                          : h.span
                              .class("text-muted-foreground text-sm")
                              .children(`${text.perMonth} · ${text.excluded}`)
                      ),
                    total === 0
                      ? null
                      : h.p
                          .class(
                            "text-muted-foreground mt-2 text-sm tabular-nums"
                          )
                          .children(averageLabel)
                  ),
                h.p
                  .attr("aria-live", "polite")
                  .class("sr-only")
                  .children(
                    total === 0
                      ? text.free
                      : `${dollars(total)} ${text.perMonth} ${text.excluded}. ${averageLabel}`
                  )
              ),
              cta === undefined
                ? h.span
                : h.a
                    .attrs({
                      "data-measure-cta": "get_started",
                      "data-measure-place": "pricing",
                      href: cta.href,
                    })
                    .class(buttonClasses("default", "default", "w-fit"))
                    .children(cta.label),
              cloudItems === undefined
                ? h.span
                : h.ul
                    .class(
                      "border-border text-muted-foreground flex flex-col gap-1.5 border-t pt-5 text-sm"
                    )
                    .children(
                      ...cloudItems.map((item) =>
                        h.li
                          .key(item)
                          .class("flex gap-2")
                          .children(
                            h.span
                              .attr("aria-hidden", "true")
                              .class("bg-brand mt-[7px] size-[5px] shrink-0"),
                            item
                          )
                      )
                    )
            ),
          ...sidePlans.map((plan, index) =>
            h.div
              .key(plan.title)
              .class(
                cx(
                  "border-border flex flex-col gap-6 p-6 sm:p-8 lg:row-span-4 lg:grid lg:grid-rows-subgrid",
                  index < sidePlans.length - 1
                    ? "border-b lg:border-e lg:border-b-0"
                    : undefined
                )
              )
              .children(
                h.div.children(
                  h.h3
                    .class("text-foreground text-[15px] font-semibold")
                    .children(plan.title),
                  h.p
                    .class("text-muted-foreground mt-1 text-sm")
                    .children(plan.line)
                ),
                h.p
                  .class(
                    "text-foreground text-[40px] leading-none font-semibold tracking-[-0.025em]"
                  )
                  .children(plan.price),
                plan.action === undefined
                  ? h.span
                  : h.a
                      .attrs(
                        plan.action.measure === undefined
                          ? { href: plan.action.href }
                          : {
                              "data-measure-cta": plan.action.measure,
                              "data-measure-place": "pricing",
                              href: plan.action.href,
                            }
                      )
                      .class(buttonClasses("outline", "default", "w-fit"))
                      .children(plan.action.label),
                h.ul
                  .class(
                    "border-border text-muted-foreground flex flex-col gap-1.5 border-t pt-5 text-sm"
                  )
                  .children(
                    ...plan.items.map((item) =>
                      h.li
                        .key(item)
                        .class("flex gap-2")
                        .children(
                          h.span
                            .attr("aria-hidden", "true")
                            .class("bg-brand mt-[7px] size-[5px] shrink-0"),
                          item
                        )
                    )
                  )
              )
          )
        )
    );
  },
});

export const hydrateAccountPricer = makeIslandHydrator(AccountPricerIsland);
