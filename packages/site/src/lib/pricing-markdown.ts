import {
  marketingPricingCards,
  marketingPricingMeta,
} from "@peal/ui/marketing";

import {
  enterpriseCell,
  enterprisePlan,
  marketingFaqItems,
  planComparisonColumns,
  planComparisonRows,
} from "./marketing-data.ts";

const formatCell = (value: boolean | string): string => {
  if (value === true) {
    return "Yes";
  }

  return value === false ? "No" : value.replaceAll("\n", ", ");
};

const tableRow = (cells: readonly string[]): string =>
  `| ${cells.join(" | ")} |`;

/** The pricing page for agents, from the same data as `/pricing`. */
export const pricingMarkdown = (siteOrigin: string): string =>
  [
    `> Documentation Index: ${siteOrigin}/llms.txt`,
    `> Canonical URL: ${siteOrigin}/pricing`,
    "",
    "# Peal pricing",
    "",
    marketingPricingMeta.billingNote,
    "",
    ...marketingPricingCards.map(
      (card) => `- **${card.name}** (${card.priceLabel}): ${card.description}`
    ),
    `- **${enterprisePlan.name}** (${enterprisePlan.priceLabel}): ${enterprisePlan.description}`,
    "",
    "## Compare the plans",
    "",
    tableRow(["", ...planComparisonColumns, enterprisePlan.name]),
    tableRow(["---", "---", ...planComparisonColumns.map(() => "---")]),
    ...planComparisonRows.map((row) =>
      tableRow([
        row.feature,
        ...row.values.map(formatCell),
        formatCell(enterpriseCell(row)),
      ])
    ),
    "",
    "## Questions",
    "",
    ...marketingFaqItems.flatMap((item) => [
      `### ${item.question}`,
      "",
      item.answer,
      ...(item.link === undefined
        ? []
        : ["", `[${item.link.label}](${siteOrigin}${item.link.href})`]),
      "",
    ]),
  ].join("\n");
