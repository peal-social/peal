import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import {
  defaultDashboardWidgets,
  isDefaultDashboard,
  reorderWidgets,
  stepWidget,
} from "../src/screens/analytics/dashboard.ts";
import {
  AreaLineChart,
  BarChart,
  Sparkline,
  buildAreaPath,
  buildSmoothPath,
  computeYAxisTicks,
  formatCompactNumber,
} from "../src/ui/chart.ts";

describe("#ui/chart pure math & geometry", () => {
  it("formats compact axis numbers deterministically across engines", () => {
    expect(formatCompactNumber(0)).toBe("0");
    expect(formatCompactNumber(950)).toBe("950");
    expect(formatCompactNumber(1_200)).toBe("1.2K");
    expect(formatCompactNumber(12_400)).toBe("12K");
    expect(formatCompactNumber(1_500_000)).toBe("1.5M");
    expect(formatCompactNumber(-2_400)).toBe("-2.4K");
  });

  it("computes clean monotone Y-axis scales", () => {
    const small = computeYAxisTicks(7, 3);
    expect(small.max).toBeGreaterThanOrEqual(7);
    expect(small.ticks[0]).toBe(0);
    expect(small.ticks.at(-1)).toBe(small.max);

    const large = computeYAxisTicks(9_400, 3);
    expect(large.max).toBeGreaterThanOrEqual(9_400);
    expect(large.ticks.length).toBeGreaterThanOrEqual(2);
  });

  it("builds valid SVG paths for 0, 1, 2, and monotone multi-point series", () => {
    expect(buildSmoothPath([])).toBe("");
    expect(buildSmoothPath([{ x: 10, y: 20 }])).toBe("M10.0 20.0");
    expect(
      buildSmoothPath([
        { x: 0, y: 100 },
        { x: 50, y: 20 },
      ]),
    ).toBe("M0.0 100.0 L50.0 20.0");

    const curve = buildSmoothPath([
      { x: 0, y: 100 },
      { x: 50, y: 40 },
      { x: 100, y: 40 },
      { x: 150, y: 10 },
    ]);
    expect(curve).toContain("M0.0 100.0");
    expect(curve).toContain("C");

    const area = buildAreaPath(curve, 0, 150, 120);
    expect(area.endsWith("L150.0 120.0 L0.0 120.0 Z")).toBe(true);
    expect(buildAreaPath("", 0, 150, 120)).toBe("");
  });

  it("reorders and steps analytics dashboard widgets cleanly", () => {
    const defaults = defaultDashboardWidgets();
    expect(isDefaultDashboard(defaults)).toBe(true);
    expect(defaults.length).toBe(9);
    expect(defaultDashboardWidgets("posting").length).toBe(9);
    expect(defaultDashboardWidgets("inbox").length).toBe(7);
    expect(defaultDashboardWidgets("short-links").length).toBe(4);

    const moved = reorderWidgets(defaults, defaults[2]!.id, 0);
    expect(moved.slice(0, 3).map((w) => w.id)).toEqual([
      defaults[2]!.id,
      defaults[0]!.id,
      defaults[1]!.id,
    ]);
    expect(isDefaultDashboard(moved)).toBe(false);

    const stepped = stepWidget(moved, defaults[2]!.id, 1);
    expect(stepped.slice(0, 3).map((w) => w.id)).toEqual([
      defaults[0]!.id,
      defaults[2]!.id,
      defaults[1]!.id,
    ]);
  });
});

describe("#ui/chart interactive components", () => {
  it.effect("renders AreaLineChart, BarChart (horizontal & vertical), and Sparkline cleanly", () =>
    Effect.gen(function* () {
      const ChartShowcase = Html.component({
        name: "ChartShowcase",
        restore: false,
        props: Schema.Struct({}),
        model: Schema.Null,
        message: Schema.Never,
      }).make({
        init: () => null,
        update: {},
        view: (h) =>
          h.div.children(
            Sparkline(h, { values: [10, 20, 15, 35] }),
            AreaLineChart(h, {
              key: "area-demo",
              props: {
                points: [
                  { label: "2026-12-01", value: 400 },
                  { label: "2026-12-02", value: 950 },
                  { label: "2026-12-03", value: 720 },
                ],
                ariaLabel: "Views: 3 days",
                seriesLabel: "Views",
                emptyLabel: "No data",
              },
            }),
            BarChart(h, {
              key: "bar-h-demo",
              props: {
                items: [
                  { id: "ig", label: "Instagram", value: 8200, detail: "412 engagements" },
                  { id: "li", label: "LinkedIn", value: 6400, detail: "248 engagements" },
                ],
                ariaLabel: "Channel impressions",
                valueLabel: "Impressions",
                emptyLabel: "No channels",
                orientation: "horizontal",
              },
            }),
            BarChart(h, {
              key: "bar-v-demo",
              props: {
                items: [
                  { id: "d1", label: "12-01", value: 14 },
                  { id: "d2", label: "12-02", value: 28 },
                ],
                ariaLabel: "Daily clicks",
                valueLabel: "Clicks",
                emptyLabel: "No clicks",
                orientation: "vertical",
              },
            }),
          ),
      });

      const play = yield* HtmlPlay.make(ChartShowcase, {});

      yield* play.expect(HtmlLocator.role("img", { name: "Views: 3 days" })).toHaveCount(1);
      yield* play.expect(HtmlLocator.role("img", { name: "Channel impressions" })).toHaveCount(1);
      yield* play.expect(HtmlLocator.role("img", { name: "Daily clicks" })).toHaveCount(1);
      yield* play.expect(Locator.text("2,070")).toHaveCount(1);
      yield* play.expect(Locator.text("8,200")).toHaveCount(1);
      yield* play.expect(Locator.text("42")).toHaveCount(1);
    }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect("renders empty labels when chart series are empty", () =>
    Effect.gen(function* () {
      const EmptyShowcase = Html.component({
        name: "EmptyShowcase",
        restore: false,
        props: Schema.Struct({}),
        model: Schema.Null,
        message: Schema.Never,
      }).make({
        init: () => null,
        update: {},
        view: (h) =>
          h.div.children(
            AreaLineChart(h, {
              key: "area-empty",
              props: {
                points: [],
                ariaLabel: "Empty area",
                seriesLabel: "Views",
                emptyLabel: "No trend snapshots.",
              },
            }),
            BarChart(h, {
              key: "bar-empty",
              props: {
                items: [],
                ariaLabel: "Empty bars",
                valueLabel: "Clicks",
                emptyLabel: "No clicks yet.",
              },
            }),
          ),
      });

      const play = yield* HtmlPlay.make(EmptyShowcase, {});
      yield* play.expect(Locator.text("No trend snapshots.")).toHaveCount(1);
      yield* play.expect(Locator.text("No clicks yet.")).toHaveCount(1);
    }).pipe(Effect.provide(TestHost.layer())),
  );
});
