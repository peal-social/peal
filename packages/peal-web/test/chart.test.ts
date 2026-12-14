import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import {
  defaultConfigForDataset,
  percentileOf,
  pivotToCsv,
  pivotToMarkdown,
  type InsightsPivotResult,
} from "../src/screens/analytics/engine.ts";
import {
  BarChart,
  InsightsStackedChart,
  buildAreaPath,
  buildSmoothPath,
  computeLogAxisTicks,
  computeYAxisTicks,
  formatCompactNumber,
} from "../src/ui/chart.ts";

describe("#ui/chart & Insights engine pure math", () => {
  it("formats compact axis numbers deterministically across engines", () => {
    expect(formatCompactNumber(0)).toBe("0");
    expect(formatCompactNumber(950)).toBe("950");
    expect(formatCompactNumber(1_200)).toBe("1.2K");
    expect(formatCompactNumber(12_400)).toBe("12K");
    expect(formatCompactNumber(1_500_000)).toBe("1.5M");
    expect(formatCompactNumber(-2_400)).toBe("-2.4K");
  });

  it("computes clean linear and logarithmic Y-axis scales", () => {
    const small = computeYAxisTicks(7, 3);
    expect(small.max).toBeGreaterThanOrEqual(7);
    expect(small.ticks[0]).toBe(0);
    expect(small.ticks.at(-1)).toBe(small.max);

    const logAxis = computeLogAxisTicks(25_000);
    expect(logAxis.ticks).toEqual([1, 10, 100, 1_000, 10_000, 100_000]);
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

  it("computes percentiles, defaults per dataset, and Markdown/CSV exports cleanly", () => {
    expect(percentileOf([1, 2, 3, 4, 10], 50)).toBe(3);
    expect(percentileOf([1, 2, 3, 4, 10], 95)).toBe(10);
    expect(percentileOf([], 50)).toBeNull();

    expect(defaultConfigForDataset("posts").slice).toBe("platform");
    expect(defaultConfigForDataset("audience").chartStyle).toBe("line");
    expect(defaultConfigForDataset("inbox").measure).toBe("unanswered");
    expect(defaultConfigForDataset("short-links").slice).toBe("link");

    const samplePivot: InsightsPivotResult = {
      measure: "impressions",
      measureLabel: "Impressions",
      sliceLabel: "Platform",
      acrossAllLabel: "Across all platforms",
      unitLabel: "impressions",
      heroTotal: 14_660,
      heroFormatted: "14,660",
      isPercent: false,
      chartMode: "bars",
      columns: [
        { key: "peal", label: "Peal", color: "#415eee", total: 14_660, formattedTotal: "14,660" },
      ],
      rows: [
        {
          key: "instagram",
          label: "Instagram",
          color: "#e1306c",
          total: 8_240,
          formattedTotal: "8,240",
          cells: { peal: { value: 8_240, formatted: "8,240", sharePct: 100 } },
          recordIds: ["p1"],
        },
      ],
      chartSlices: [],
      lineSeries: [],
      recordLookup: {},
    };

    const md = pivotToMarkdown(samplePivot, "Analytics · Impressions");
    expect(md).toContain("| Platform | Impressions | Peal |");
    expect(md).toContain("| **Across all platforms** | **14,660** | 14,660 |");
    expect(md).toContain("| Instagram | 8,240 | 8,240 |");

    const csv = pivotToCsv(samplePivot);
    expect(csv).toContain("Platform,Impressions,Peal");
    expect(csv).toContain('Instagram,"8,240","8,240"');
  });
});

describe("#ui/chart interactive components", () => {
  it.effect("renders InsightsStackedChart (bars + line crosshair) and BarChart cleanly", () =>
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
            InsightsStackedChart(h, {
              slices: [
                {
                  key: "instagram",
                  label: "Instagram",
                  color: "#e1306c",
                  total: 8_240,
                  formattedTotal: "8,240",
                  segments: [
                    {
                      key: "likes",
                      label: "Likes",
                      color: "#415eee",
                      value: 6_000,
                      formatted: "6,000",
                      sharePct: 72.8,
                    },
                    {
                      key: "saves",
                      label: "Saves",
                      color: "#e5a93c",
                      value: 2_240,
                      formatted: "2,240",
                      sharePct: 27.2,
                    },
                  ],
                },
                {
                  key: "linkedin",
                  label: "LinkedIn",
                  color: "#0a66c2",
                  total: 3_100,
                  formattedTotal: "3,100",
                  segments: [
                    {
                      key: "likes",
                      label: "Likes",
                      color: "#415eee",
                      value: 3_100,
                      formatted: "3,100",
                      sharePct: 100,
                    },
                  ],
                },
              ],
              chartMode: "bars",
              ariaLabel: "Impressions by Platform",
              emptyLabel: "No data",
              hoveredSlice: "instagram",
              hoveredSegment: "likes",
              selectedSlice: null,
              selectedSegment: null,
              onHover: () => undefined as never,
              onSelect: () => undefined as never,
            }),
            InsightsStackedChart(h, {
              slices: [
                {
                  key: "2026-12-01",
                  label: "2026-12-01",
                  color: "#415eee",
                  total: 400,
                  formattedTotal: "400",
                  segments: [],
                },
                {
                  key: "2026-12-02",
                  label: "2026-12-02",
                  color: "#415eee",
                  total: 950,
                  formattedTotal: "950",
                  segments: [],
                },
              ],
              lineSeries: [{ key: "views", label: "Views", color: "#415eee", values: [400, 950] }],
              chartMode: "line",
              isDateAxis: true,
              ariaLabel: "Views by Date",
              emptyLabel: "No data",
              hoveredSlice: "2026-12-02",
              hoveredSegment: null,
              selectedSlice: null,
              selectedSegment: null,
              onHover: () => undefined as never,
              onSelect: () => undefined as never,
            }),
            BarChart(h, {
              key: "bar-v-demo",
              props: {
                items: [
                  { id: "d1", label: "12-01", value: 42 },
                  { id: "d2", label: "12-02", value: 88 },
                ],
                ariaLabel: "Daily short link clicks",
                valueLabel: "Clicks",
                emptyLabel: "No clicks",
              },
            }),
          ),
      });

      const play = yield* HtmlPlay.make(ChartShowcase, {});

      yield* play
        .expect(HtmlLocator.role("img", { name: "Impressions by Platform" }))
        .toHaveCount(1);
      yield* play.expect(Locator.text("72.8%")).toHaveCount(1);
      yield* play.expect(HtmlLocator.role("img", { name: "Views by Date" })).toHaveCount(1);
      yield* play
        .expect(HtmlLocator.role("img", { name: "Daily short link clicks" }))
        .toHaveCount(1);
    }).pipe(Effect.provide(TestHost.layer())),
  );
});
