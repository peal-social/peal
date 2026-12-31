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
    `${marketingPricingMeta.billingNote} Ad accounts don't count toward your social account limit.`,
    "",
    ...marketingPricingCards.map(
      (card) => `- **${card.name}** (${card.priceLabel}): ${card.description}`
    ),
    `- **${enterprisePlan.name}** (${enterprisePlan.priceLabel}): ${enterprisePlan.description}`,
    "",
    "Using Peal unmodified as a standalone service or integrating via our Apache-2.0 SDKs requires no commercial license. Modifying or embedding the server inside a proprietary product? Talk to us about a Commercial License at mailto:hello@peal.social?subject=Commercial%20License.",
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
