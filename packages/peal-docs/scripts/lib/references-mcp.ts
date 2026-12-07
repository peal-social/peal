// Collectors for MCP server tool catalog (`packages/peal-mcp/out/tools.json`,
// `ToolCatalog.ts`) and client visibility policies (`ProviderPolicy.ts`).
import { Schema } from "effect";

import { readPackageFile } from "./cli-utils.ts";

const McpAnnotationsSchema = Schema.Struct({
  destructiveHint: Schema.optional(Schema.Boolean),
  idempotentHint: Schema.optional(Schema.Boolean),
  openWorldHint: Schema.optional(Schema.Boolean),
  readOnlyHint: Schema.optional(Schema.Boolean),
  title: Schema.optional(Schema.String),
});

const McpToolSchema = Schema.Struct({
  annotations: Schema.optional(McpAnnotationsSchema),
  description: Schema.optional(Schema.String),
  name: Schema.String,
  title: Schema.optional(Schema.String),
});

const McpToolListSchema = Schema.Array(McpToolSchema);

type RawMcpTool = Schema.Schema.Type<typeof McpToolSchema>;

type RawMcpAnnotations = Schema.Schema.Type<typeof McpAnnotationsSchema>;

export interface McpToolRecord {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly tier: "core" | "extended" | "unknown";
  readonly readOnly: boolean;
  readonly destructive: boolean;
  readonly idempotent: boolean;
}

export interface McpProviderSummary {
  readonly provider: string;
  readonly profile: "strict" | "full";
  readonly maxTools: number;
  readonly allowTiers: readonly string[];
  readonly denyCategories: readonly string[];
}

interface CatalogToolMeta {
  readonly category: string;
  readonly tier: "core" | "extended";
}

const parseToolCatalogMeta = (
  catalogSource: string
): ReadonlyMap<string, CatalogToolMeta> => {
  const meta = new Map<string, CatalogToolMeta>();

  for (const match of catalogSource.matchAll(
    /"(?<name>[a-zA-Z0-9_-]+)":\s*(?<helper>core|extended)(?:Read|Write|Destructive)\(\s*"[^"]*"\s*,\s*"(?<category>[a-z-]+)"/gu
  )) {
    const { groups } = match;

    if (groups === undefined) {
      continue;
    }

    const { name } = groups;
    const { helper } = groups;
    const { category } = groups;

    if (
      name !== undefined &&
      category !== undefined &&
      (helper === "core" || helper === "extended")
    ) {
      meta.set(name, { category, tier: helper });
    }
  }

  return meta;
};

const extractMaxTools = (
  source: string,
  pattern: RegExp,
  fallback: string
): number => Number(pattern.exec(source)?.groups?.["max"] ?? fallback);

const extractStrictDenyCategories = (source: string): readonly string[] => {
  const raw =
    /strictDirectoryPolicy[\s\S]*?denyCategories:\s*\[(?<cats>[^\]]*)\]/u.exec(
      source
    )?.groups?.["cats"] ?? "";

  return [...raw.matchAll(/"(?<cat>[a-z-]+)"/gu)].flatMap((match) =>
    match.groups?.["cat"] === undefined ? [] : [match.groups["cat"]]
  );
};

interface PolicyLimits {
  readonly strictMax: number;
  readonly fullMax: number;
  readonly strictDeny: readonly string[];
}

const toProviderSummary = (
  match: RegExpExecArray,
  limits: PolicyLimits
): McpProviderSummary | undefined => {
  const provider = match.groups?.["provider"];
  const policy = match.groups?.["policy"];

  if (provider === undefined || policy === undefined) {
    return undefined;
  }

  const isStrict = policy === "strictDirectoryPolicy";

  return {
    allowTiers: isStrict ? ["core"] : ["core", "extended"],
    denyCategories: isStrict ? limits.strictDeny : [],
    maxTools: isStrict ? limits.strictMax : limits.fullMax,
    profile: isStrict ? "strict" : "full",
    provider,
  };
};

export const collectMcpProviderPolicies = (): readonly McpProviderSummary[] => {
  const source = readPackageFile("peal-mcp/src/ProviderPolicy.ts");

  const limits: PolicyLimits = {
    fullMax: extractMaxTools(
      source,
      /fullSafePolicy[\s\S]*?maxTools:\s*(?<max>\d+)/u,
      "140"
    ),
    strictDeny: extractStrictDenyCategories(source),
    strictMax: extractMaxTools(
      source,
      /strictDirectoryPolicy[\s\S]*?maxTools:\s*(?<max>\d+)/u,
      "40"
    ),
  };

  const policyBlock =
    /providerPolicies[\s\S]*?=\s*\{(?<body>[\s\S]*?)\};/u.exec(source)
      ?.groups?.["body"] ?? "";

  return [
    ...policyBlock.matchAll(
      /(?<provider>[a-z]+):\s*(?<policy>strictDirectoryPolicy|fullSafePolicy)/gu
    ),
  ].flatMap((match) => {
    const summary = toProviderSummary(match, limits);

    return summary === undefined ? [] : [summary];
  });
};

interface ToolFlags {
  readonly destructive: boolean;
  readonly idempotent: boolean;
  readonly readOnly: boolean;
}

const extractToolFlags = (annotations: RawMcpAnnotations): ToolFlags => ({
  destructive: annotations.destructiveHint ?? false,
  idempotent: annotations.idempotentHint ?? false,
  readOnly: annotations.readOnlyHint ?? false,
});

interface ToolClassification {
  readonly category: string;
  readonly tier: "core" | "extended" | "unknown";
}

const resolveToolClassification = (
  name: string,
  meta: CatalogToolMeta | undefined
): ToolClassification => {
  if (meta !== undefined) {
    return meta;
  }

  return {
    category: name.split("_")[0] ?? "other",
    tier: "unknown",
  };
};

const resolveToolTitle = (
  tool: RawMcpTool,
  annotations: RawMcpAnnotations
): string => tool.title ?? annotations.title ?? tool.name;

const toMcpToolRecord = (
  tool: RawMcpTool,
  meta: CatalogToolMeta | undefined
): McpToolRecord => {
  const annotations = tool.annotations ?? {};

  return {
    ...extractToolFlags(annotations),
    ...resolveToolClassification(tool.name, meta),
    description: tool.description ?? "",
    name: tool.name,
    title: resolveToolTitle(tool, annotations),
  };
};

export const collectMcpTools = (): readonly McpToolRecord[] => {
  const rawTools = Schema.decodeUnknownSync(
    Schema.fromJsonString(McpToolListSchema)
  )(readPackageFile("peal-mcp/out/tools.json"));

  const metaMap = parseToolCatalogMeta(
    readPackageFile("peal-mcp/src/ToolCatalog.ts")
  );

  return rawTools.map((tool) => toMcpToolRecord(tool, metaMap.get(tool.name)));
};
