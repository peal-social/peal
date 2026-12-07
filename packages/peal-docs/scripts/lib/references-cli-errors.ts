// Collectors for public API error codes (`peal-contract/ErrorCatalogue`) and
// CLI commands (`packages/peal-cli/out/help.txt`).
import { errorCatalogue } from "peal-contract/ErrorCatalogue";
import type { CatalogueEntry } from "peal-contract/ErrorCatalogue";

import { readPackageFile } from "./cli-utils.ts";

export interface ErrorCodesSummary {
  readonly count: number;
  readonly entries: readonly CatalogueEntry[];
  readonly statuses: readonly number[];
}

export const collectErrorCodes = (): ErrorCodesSummary => {
  const entries = errorCatalogue();

  const statuses = [...new Set(entries.map((entry) => entry.status))].toSorted(
    (left, right) => left - right
  );

  return { count: entries.length, entries, statuses };
};

export interface CliCommandDoc {
  readonly command: string;
  readonly group: string;
  readonly description: string;
  readonly usage: string;
  readonly flags: readonly {
    readonly flag: string;
    readonly description: string;
  }[];
  readonly subcommands: readonly {
    readonly name: string;
    readonly description: string;
  }[];
}

const sectionOf = (body: string, heading: string): string => {
  const pattern = new RegExp(
    `^${heading}\\n(?<content>[\\s\\S]*?)(?=\\n[A-Z][A-Z ]+\\n|$)`,
    "mu"
  );

  return pattern.exec(body)?.groups?.["content"] ?? "";
};

const parseIndentedLine = (
  line: string
): { readonly name: string; readonly description: string } | undefined => {
  const match =
    /^\s{2}(?<name>\S+(?:,\s*-\S)?(?:\s+<[^>]+>)?)\s{2,}(?<desc>.+)$/u.exec(
      line
    );

  const groups = match?.groups;

  if (groups === undefined) {
    return undefined;
  }

  const name = groups["name"]?.trim();
  const description = groups["desc"]?.trim();

  return name === undefined || description === undefined
    ? undefined
    : { description, name };
};

const parseIndentedPairs = (
  block: string
): readonly { readonly name: string; readonly description: string }[] =>
  block.split("\n").flatMap((line) => {
    const parsed = parseIndentedLine(line);

    return parsed === undefined ? [] : [parsed];
  });

const parseCliSection = (section: string): CliCommandDoc | undefined => {
  const lines = section.split("\n");
  const command = (lines[0] ?? "").replace(/\s+--help\s*$/u, "").trim();

  if (command === "") {
    return undefined;
  }

  const body = lines.slice(1).join("\n");

  const description = sectionOf(body, "DESCRIPTION")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .join(" ");

  const usage = sectionOf(body, "USAGE").trim();

  const flags = parseIndentedPairs(sectionOf(body, "FLAGS")).map((item) => ({
    description: item.description,
    flag: item.name,
  }));

  const subcommands = parseIndentedPairs(sectionOf(body, "SUBCOMMANDS"));
  const group = command.split(/\s+/u)[1] ?? "root";

  return { command, description, flags, group, subcommands, usage };
};

export const collectCliCommands = (): readonly CliCommandDoc[] => {
  const help = readPackageFile("peal-cli/out/help.txt");
  const sections = help.split(/^\$ /mu).slice(1);

  return sections.flatMap((section) => {
    const parsed = parseCliSection(section);

    return parsed === undefined ? [] : [parsed];
  });
};
