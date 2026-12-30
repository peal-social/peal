import type { Html } from "effect/ui/html";
import type { TrendOutcome } from "../../state/AnalyticsTrend.ts";
import { AppMessage } from "../handlers/shared.ts";
import { notLoaded } from "./NotLoaded.ts";
import type { SectionNoticeContent } from "./SectionNotice.ts";

/** Holds the chart's place while its numbers load. */
const renderTrendSkeleton = (h: Html.H<AppMessage>) =>
  h.div
    .attr("role", "status")
    .class("h-[210px] motion-safe:animate-pulse rounded-xl bg-gray-100 dark:bg-obsidian-800")
    .children(h.span.class("sr-only").children("Loading the daily trend…"));

/** Says that a chart's numbers are loading, didn't load or are for other roles. */
export const trendNotice = (
  h: Html.H<AppMessage>,
  outcome: TrendOutcome | null,
): SectionNoticeContent<AppMessage> => {
  if (outcome === null) {
    return renderTrendSkeleton(h);
  }

  if (outcome._tag === "Failed") {
    return h.div.attr("role", "alert").children(
      notLoaded(h, {
        label: "The daily trend didn't load",
        onRetry: AppMessage.RetriedAnalyticsTrend(),
      }),
    );
  }

  return outcome._tag === "Forbidden"
    ? h.p
        .class("text-sm text-gray-500 dark:text-obsidian-400")
        .children("Your role can't see the daily trend.")
    : null;
};
