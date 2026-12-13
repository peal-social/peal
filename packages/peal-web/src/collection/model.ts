import * as Schema from "effect/Schema";
import type { IconNode } from "lucide";

export const FilterOperatorSchema = Schema.Literals(["is", "is_not"]);
export type FilterOperator = typeof FilterOperatorSchema.Type;

export const FilterRuleSchema = Schema.Struct({
  facet: Schema.String,
  operator: FilterOperatorSchema,
  values: Schema.Array(Schema.String),
});
export type FilterRule = typeof FilterRuleSchema.Type;

export const SortDirectionSchema = Schema.Literals(["asc", "desc"]);
export type SortDirection = typeof SortDirectionSchema.Type;

export const CollectionDisplaySchema = Schema.Struct({
  layout: Schema.String,
  groupBy: Schema.String,
  orderBy: Schema.String,
  orderDirection: SortDirectionSchema,
  showEmptyGroups: Schema.Boolean,
  properties: Schema.Array(Schema.String),
});
export type CollectionDisplay = typeof CollectionDisplaySchema.Type;

export interface FacetOption {
  readonly value: string;
  readonly label: string;
  readonly color?: string | undefined;
  readonly iconNode?: IconNode | undefined;
}

export interface FacetSpec<T> {
  readonly id: string;
  readonly label: string;
  readonly options: ReadonlyArray<FacetOption>;
  /** Extracts all facet values present on an item (single or multi-valued). */
  readonly extract: (item: T) => ReadonlyArray<string>;
}

export interface GroupBucketSpec {
  readonly id: string;
  readonly label: string;
  readonly color?: string | undefined;
  readonly iconNode?: IconNode | undefined;
}

export interface GroupSpec<T> {
  readonly id: string;
  readonly label: string;
  /** Ordered list of known buckets (preserves order & supports Show empty groups). */
  readonly buckets: ReadonlyArray<GroupBucketSpec>;
  readonly bucketOf: (item: T) => string;
}

export interface SortSpec<T> {
  readonly id: string;
  readonly label: string;
  /** Ascending comparator; reversed automatically when `orderDirection === "desc"`. */
  readonly compare: (a: T, b: T) => number;
}

export interface DisplayPropertySpec {
  readonly id: string;
  readonly label: string;
}

export interface ViewTabSpec {
  readonly id: string;
  readonly label: string;
}

export interface LayoutSpec {
  readonly id: string;
  readonly label: string;
  readonly iconNode: IconNode;
}

export interface ItemGroup<T> {
  readonly id: string;
  readonly label: string;
  readonly color?: string | undefined;
  readonly iconNode?: IconNode | undefined;
  readonly items: ReadonlyArray<T>;
}

const matchesRule = <T>(item: T, rule: FilterRule, facet: FacetSpec<T>): boolean => {
  if (rule.values.length === 0) {
    return true;
  }
  const itemValues = facet.extract(item);
  const hit = rule.values.some((selected) => itemValues.includes(selected));
  return rule.operator === "is" ? hit : !hit;
};

/**
 * Applies active filter rules across items (AND across facets, OR within values
 * for `is`, NOR within values for `is_not`). Unknown facets are safely ignored.
 */
export const applyFilters = <T>(
  items: ReadonlyArray<T>,
  rules: ReadonlyArray<FilterRule>,
  facets: ReadonlyArray<FacetSpec<T>>,
): ReadonlyArray<T> => {
  if (rules.length === 0) {
    return items;
  }
  const byId = new Map(facets.map((facet) => [facet.id, facet]));
  const active = rules.flatMap((rule) => {
    const facet = byId.get(rule.facet);
    return facet !== undefined && rule.values.length > 0 ? [{ rule, facet }] : [];
  });
  if (active.length === 0) {
    return items;
  }
  return items.filter((item) => active.every(({ rule, facet }) => matchesRule(item, rule, facet)));
};

/**
 * Computes live per-option item counts for `facetId`, applying every OTHER active
 * filter rule so users see accurate counts when selecting or multi-selecting values.
 */
export const countFacetOptions = <T>(
  items: ReadonlyArray<T>,
  rules: ReadonlyArray<FilterRule>,
  facetId: string,
  facets: ReadonlyArray<FacetSpec<T>>,
): ReadonlyMap<string, number> => {
  const target = facets.find((facet) => facet.id === facetId);
  if (target === undefined) {
    return new Map();
  }
  const otherRules = rules.filter((rule) => rule.facet !== facetId);
  const base = applyFilters(items, otherRules, facets);
  const counts = new Map<string, number>();
  for (const option of target.options) {
    counts.set(option.value, 0);
  }
  for (const item of base) {
    const seen = new Set(target.extract(item));
    for (const val of seen) {
      counts.set(val, (counts.get(val) ?? 0) + 1);
    }
  }
  return counts;
};

/**
 * Toggles a single value in a facet rule; adds the rule if missing, removes
 * the rule cleanly when its last value is toggled off.
 */
export const toggleFilterValue = (
  rules: ReadonlyArray<FilterRule>,
  facet: string,
  value: string,
): ReadonlyArray<FilterRule> => {
  const index = rules.findIndex((rule) => rule.facet === facet);
  if (index === -1) {
    return [...rules, { facet, operator: "is", values: [value] }];
  }
  const current = rules[index]!;
  const exists = current.values.includes(value);
  const nextValues = exists
    ? current.values.filter((v) => v !== value)
    : [...current.values, value];
  if (nextValues.length === 0) {
    return rules.filter((_, i) => i !== index);
  }
  return rules.map((rule, i) => (i === index ? { ...rule, values: nextValues } : rule));
};

export const toggleFilterOperator = (
  rules: ReadonlyArray<FilterRule>,
  facet: string,
): ReadonlyArray<FilterRule> =>
  rules.map((rule) =>
    rule.facet === facet ? { ...rule, operator: rule.operator === "is" ? "is_not" : "is" } : rule,
  );

export const removeFilterFacet = (
  rules: ReadonlyArray<FilterRule>,
  facet: string,
): ReadonlyArray<FilterRule> => rules.filter((rule) => rule.facet !== facet);

/**
 * Serializes active filter rules into a deterministic, URL-safe search param
 * string (`facet:op:v1,v2;facet2:op:v3`), URI-encoding tokens so special chars
 * never collide with delimiters.
 */
export const serializeFilters = (rules: ReadonlyArray<FilterRule>): string | undefined => {
  const parts = rules.flatMap((rule) =>
    rule.values.length > 0
      ? [
          `${encodeURIComponent(rule.facet)}:${rule.operator}:${rule.values
            .map((v) => encodeURIComponent(v))
            .join(",")}`,
        ]
      : [],
  );
  return parts.length === 0 ? undefined : parts.join(";");
};

/**
 * Parses URL filter strings back into validated `FilterRule[]`, dropping
 * malformed segments, unknown facets, and unknown option values safely.
 */
export const parseFilters = <T>(
  encoded: string | undefined,
  facets: ReadonlyArray<FacetSpec<T>>,
): ReadonlyArray<FilterRule> => {
  if (encoded === undefined || encoded.trim() === "") {
    return [];
  }
  const byId = new Map(facets.map((facet) => [facet.id, facet]));
  const result: Array<FilterRule> = [];
  const seenFacets = new Set<string>();

  for (const segment of encoded.split(";")) {
    const pieces = segment.split(":");
    if (pieces.length !== 3) {
      continue;
    }
    const [rawFacet, rawOp, rawValues] = pieces;
    if (rawFacet === undefined || rawOp === undefined || rawValues === undefined) {
      continue;
    }
    if (rawOp !== "is" && rawOp !== "is_not") {
      continue;
    }
    let facetId: string;
    try {
      facetId = decodeURIComponent(rawFacet);
    } catch {
      continue;
    }
    if (seenFacets.has(facetId)) {
      continue;
    }
    const spec = byId.get(facetId);
    if (spec === undefined) {
      continue;
    }
    const validOptions = new Set(spec.options.map((opt) => opt.value));
    const values: Array<string> = [];
    for (const rawVal of rawValues.split(",")) {
      if (rawVal === "") {
        continue;
      }
      let decoded: string;
      try {
        decoded = decodeURIComponent(rawVal);
      } catch {
        continue;
      }
      if (validOptions.has(decoded) && !values.includes(decoded)) {
        values.push(decoded);
      }
    }
    if (values.length > 0) {
      seenFacets.add(facetId);
      result.push({ facet: facetId, operator: rawOp, values });
    }
  }
  return result;
};

/**
 * Sorts and groups items according to the active `CollectionDisplay` settings.
 * When `groupBy === "none"` (or matches no `GroupSpec`), returns a single flat
 * unheaded bucket (`id: "__all__"`).
 */
export const groupAndSortItems = <T>(
  items: ReadonlyArray<T>,
  options: {
    readonly display: CollectionDisplay;
    readonly groups: ReadonlyArray<GroupSpec<T>>;
    readonly sorts: ReadonlyArray<SortSpec<T>>;
  },
): ReadonlyArray<ItemGroup<T>> => {
  const sortSpec = options.sorts.find((s) => s.id === options.display.orderBy) ?? options.sorts[0];
  const sorted =
    sortSpec === undefined
      ? [...items]
      : [...items].sort((a, b) => {
          const cmp = sortSpec.compare(a, b);
          return options.display.orderDirection === "asc" ? cmp : -cmp;
        });

  if (options.display.groupBy === "none") {
    return sorted.length === 0 ? [] : [{ id: "__all__", label: "", items: sorted }];
  }

  const groupSpec = options.groups.find((g) => g.id === options.display.groupBy);
  if (groupSpec === undefined) {
    return sorted.length === 0 ? [] : [{ id: "__all__", label: "", items: sorted }];
  }

  const buckets = new Map<string, Array<T>>();
  for (const bucket of groupSpec.buckets) {
    buckets.set(bucket.id, []);
  }
  const extraBuckets = new Map<string, Array<T>>();
  for (const item of sorted) {
    const key = groupSpec.bucketOf(item);
    const known = buckets.get(key);
    if (known !== undefined) {
      known.push(item);
    } else {
      const extra = extraBuckets.get(key);
      if (extra !== undefined) {
        extra.push(item);
      } else {
        extraBuckets.set(key, [item]);
      }
    }
  }

  const output: Array<ItemGroup<T>> = [];
  for (const bucket of groupSpec.buckets) {
    const bucketItems = buckets.get(bucket.id) ?? [];
    if (bucketItems.length > 0 || options.display.showEmptyGroups) {
      output.push({
        id: bucket.id,
        label: bucket.label,
        color: bucket.color,
        iconNode: bucket.iconNode,
        items: bucketItems,
      });
    }
  }
  for (const [id, bucketItems] of extraBuckets) {
    output.push({ id, label: id, items: bucketItems });
  }
  return output;
};

/**
 * Intersects `selectedIds` with currently visible (non-filtered, non-collapsed)
 * item IDs so SelectionBar counts and bulk actions never operate on hidden rows.
 */
export const pruneSelection = (
  selectedIds: ReadonlyArray<string>,
  visibleIds: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  if (selectedIds.length === 0) {
    return [];
  }
  const visible = new Set(visibleIds);
  return selectedIds.filter((id) => visible.has(id));
};

export const toggleArrayValue = (
  values: ReadonlyArray<string>,
  target: string,
): ReadonlyArray<string> =>
  values.includes(target) ? values.filter((v) => v !== target) : [...values, target];
