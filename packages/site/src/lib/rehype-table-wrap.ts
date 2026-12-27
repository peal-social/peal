type HastPropertyValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly (string | number)[];

interface HastProperties {
  readonly ariaLabel?: string;
  readonly class?: HastPropertyValue;
  readonly className?: HastPropertyValue;
  readonly role?: string;
  readonly tabIndex?: number | string;
  readonly tabindex?: number | string;
}

interface HastMdxAttributeExpression {
  readonly type?: string;
  readonly value?: string;
}

type HastMdxAttributeValue =
  | string
  | null
  | undefined
  | HastMdxAttributeExpression;

interface HastMdxAttribute {
  readonly name?: string;
  readonly type?: string;
  readonly value?: HastMdxAttributeValue;
}

interface HastNode {
  readonly attributes?: readonly HastMdxAttribute[];
  readonly children?: HastNode[];
  readonly name?: string | null;
  readonly properties?: HastProperties;
  readonly tagName?: string;
  readonly type: string;
  readonly value?: string;
}

type HastTransformer = (tree: HastNode) => void;

const WRAPPER_CLASS = "docs-table-wrap";

const containsClassToken = (value: string, token: string): boolean =>
  value.split(/\s+/u).some((part) => part === token);

const hasPropertyClass = (value: HastPropertyValue, token: string): boolean => {
  if (
    value === undefined ||
    value === null ||
    value === false ||
    value === true
  ) {
    return false;
  }

  if (Array.isArray(value)) {
    return value.some((entry) => containsClassToken(String(entry), token));
  }

  return containsClassToken(String(value), token);
};

const isMdxAttributeExpression = (
  value: HastMdxAttributeValue
): value is HastMdxAttributeExpression =>
  value !== null && value !== undefined && value instanceof Object;

const hasMdxClass = (
  attributes: readonly HastMdxAttribute[] | undefined,
  token: string
): boolean => {
  if (attributes === undefined) {
    return false;
  }

  for (const attr of attributes) {
    if (attr.name !== "class" && attr.name !== "className") {
      continue;
    }

    const { value } = attr;

    if (value === null || value === undefined) {
      continue;
    }

    if (isMdxAttributeExpression(value)) {
      continue;
    }

    if (containsClassToken(value, token)) {
      return true;
    }
  }

  return false;
};

const hasWrapperClass = (node: HastNode): boolean => {
  if (node.type === "element") {
    return (
      hasPropertyClass(node.properties?.className, WRAPPER_CLASS) ||
      hasPropertyClass(node.properties?.class, WRAPPER_CLASS)
    );
  }

  if (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") {
    return hasMdxClass(node.attributes, WRAPPER_CLASS);
  }

  return false;
};

const isTableNode = (node: HastNode): boolean => {
  if (node.type === "element" && node.tagName === "table") {
    return true;
  }

  return (
    (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") &&
    node.name === "table"
  );
};

// Where an identifier may wrap in a narrow cell: `BETTER_|AUTH_|SECRET`, `api/|oauth`, `delivery|Mode`.
const CODE_BREAK_PATTERN =
  /(?<=[\p{L}\p{N}][_.:=@-])(?=\p{L})|(?<=[\p{L}\p{N}/]\/)(?=\p{L})|(?<=\p{Ll})(?=\p{Lu})/u;

// Shorter names stay whole: any table column has room for them.
const LONGEST_WHOLE_NAME = 16;

const breakableText = (node: HastNode): HastNode[] =>
  node.type === "text" &&
  node.value !== undefined &&
  node.value.length > LONGEST_WHOLE_NAME
    ? node.value
        .split(CODE_BREAK_PATTERN)
        .flatMap((value, index): HastNode[] =>
          index === 0
            ? [{ type: "text", value }]
            : [
                { children: [], tagName: "wbr", type: "element" },
                { type: "text", value },
              ]
        )
    : [node];

const addCodeBreaks = (node: HastNode): void => {
  const { children } = node;

  if (children === undefined) {
    return;
  }

  if (node.type === "element" && node.tagName === "code") {
    children.splice(0, children.length, ...children.flatMap(breakableText));

    return;
  }

  for (const child of children) {
    addCodeBreaks(child);
  }
};

const createTableWrapper = (tableNode: HastNode): HastNode => ({
  children: [tableNode],
  properties: {
    ariaLabel: "Scrollable table",
    className: [WRAPPER_CLASS],
    role: "region",
    tabIndex: 0,
  },
  tagName: "div",
  type: "element",
});

const wrapTablesInTree = (node: HastNode): void => {
  const { children } = node;

  if (children === undefined || children.length === 0) {
    return;
  }

  const parentIsWrapper = hasWrapperClass(node);

  for (let index = 0; index < children.length; index += 1) {
    const child = children[index];

    if (child === undefined) {
      continue;
    }

    if (isTableNode(child)) {
      addCodeBreaks(child);

      if (!parentIsWrapper) {
        children[index] = createTableWrapper(child);
      }

      continue;
    }

    wrapTablesInTree(child);
  }
};

/**
 * Zero-dependency rehype plugin that wraps bare `<table>` elements in
 * `<div class="docs-table-wrap" tabindex="0" role="region" aria-label="Scrollable table">`
 * unless their parent already carries `.docs-table-wrap`.
 * Inline code in those tables gets `<wbr>` hints, so long names wrap between words.
 */
export const rehypeTableWrap =
  (): HastTransformer =>
  (tree: HastNode): void => {
    wrapTablesInTree(tree);
  };
