import {
  enterpriseFacts,
  enterpriseFaqItems,
  enterpriseNumbers,
  enterpriseSteps,
  enterpriseText,
  everyPlanFeatures,
  selfHostingFacts,
} from "./enterprise-data.ts";
import { legalEntity } from "./legal-entity.ts";

const bullets = (lines: readonly string[]): string =>
  lines.map((line) => `- ${line}`).join("\n");

/** The Enterprise page for agents, from the same data as `/enterprise`. */
export const enterpriseMarkdown = (siteOrigin: string): string => {
  const linkTo = (link: { readonly href: string; readonly label: string }) =>
    `[${link.label}](${siteOrigin}${link.href})`;

  const questions = enterpriseFaqItems.map((item) => {
    const more = item.link === undefined ? "" : `\n\n${linkTo(item.link)}`;

    return `### ${item.question}\n\n${item.answer}${more}`;
  });

  return [
    `> Documentation Index: ${siteOrigin}/llms.txt\n> Canonical URL: ${siteOrigin}/enterprise`,
    "# Peal for Enterprise",
    enterpriseText,
    bullets(
      enterpriseNumbers.map(({ label, value }) => `${label}: ${String(value)}`)
    ),
    "## Set up a workspace",
    enterpriseSteps
      .map(
        ({ text, title }, index) =>
          `${String(index + 1)}. **${title}**: ${text}`
      )
      .join("\n"),
    "## Access",
    bullets(enterpriseFacts.map(({ link, text }) => `${text} ${linkTo(link)}`)),
    "## On every plan",
    bullets(everyPlanFeatures.flat()),
    "## On your own server",
    bullets(selfHostingFacts.flat()),
    "## Questions",
    ...questions,
    "## Talk to us",
    `Write to ${legalEntity.email} with the number of accounts and X posts you need.\n`,
  ].join("\n\n");
};
