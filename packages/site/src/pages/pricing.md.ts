import {
  marketingPricingCards,
  marketingPricingMeta,
} from "@peal/ui/marketing";
import type { APIRoute } from "astro";

import {
  marketingFaqItems,
  planComparisonColumns,
  planComparisonRows,
} from "../lib/marketing-data.ts";
import { SITE_ORIGIN } from "../lib/site-content.ts";
import { markdownResponse } from "../lib/text-response.ts";

const formatCell = (value: boolean | string): string => {
  if (value === true) {
    return "Yes";
  }

  return value === false ? "No" : value;
};

const tableRow = (cells: readonly string[]): string =>
  `| ${cells.join(" | ")} |`;

/** The pricing page for agents, from the same data as `/pricing`. */
export const GET: APIRoute = () =>
  markdownResponse(
    [
      `> Documentation Index: ${SITE_ORIGIN}/llms.txt`,
      "",
      "# Peal pricing",
      "",
      marketingPricingMeta.billingNote,
      "",
      ...marketingPricingCards.map(
        (card) => `- **${card.name}** (${card.priceLabel}): ${card.description}`
      ),
      "",
      "## Compare the plans",
      "",
      tableRow(["", ...planComparisonColumns]),
      tableRow(["---", ...planComparisonColumns.map(() => "---")]),
      ...planComparisonRows.map((row) =>
        tableRow([row.feature, ...row.values.map(formatCell)])
      ),
      "",
      "## Questions",
      "",
      ...marketingFaqItems.flatMap((item) => [
        `### ${item.question}`,
        "",
        item.answer,
        "",
      ]),
    ].join("\n")
  );
