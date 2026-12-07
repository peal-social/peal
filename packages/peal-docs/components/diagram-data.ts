// Shared definitions and SVG layout preparation for Peal's zero-JS `<Diagram>`
// component and its agent-facing Markdown serializer (`agents.markdownComponents`
// in `blume.config.ts`), so visual diagrams and `.md` / `llms-full.txt` mirrors
// stay in lockstep.
import {
  partnerMultitenantDiagram,
  webhookFlowDiagram,
} from "./diagram-variants-api.ts";
import {
  platformArchitectureDiagram,
  postLifecycleDiagram,
} from "./diagram-variants-core.ts";
import type {
  DiagramDefinition,
  DiagramEdge,
  DiagramNode,
  DiagramTone,
  DiagramVariant,
} from "./diagram-variants-core.ts";

export type { DiagramVariant } from "./diagram-variants-core.ts";

export const diagramDefinitions: Readonly<
  Record<DiagramVariant, DiagramDefinition>
> = {
  "partner-multitenant": partnerMultitenantDiagram,
  "platform-architecture": platformArchitectureDiagram,
  "post-lifecycle": postLifecycleDiagram,
  "webhook-flow": webhookFlowDiagram,
};

export const isDiagramVariant = (value: string): value is DiagramVariant =>
  Object.hasOwn(diagramDefinitions, value);

interface PreparedDiagramEdge {
  readonly className: string;
  readonly d: string;
  readonly dashArray: string | undefined;
}

interface PreparedDiagramNode {
  readonly centerX: number;
  readonly className: string;
  readonly eyebrow: string | undefined;
  readonly eyebrowY: number;
  readonly height: number;
  readonly label: string;
  readonly labelY: number;
  readonly subStartY: number;
  readonly sublabelLines: readonly {
    readonly dy: number;
    readonly text: string;
  }[];
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

interface PreparedDiagramEdgeLabel {
  readonly className: string;
  readonly label: string;
  readonly labelX: number;
  readonly labelY: number;
  readonly pillHeight: number;
  readonly pillWidth: number;
  readonly pillX: number;
  readonly pillY: number;
}

const toneClass = (tone: DiagramTone): string => `peal-diagram-tone-${tone}`;

const edgePillWidth = (label: string): number =>
  Math.ceil(label.length * 6.2) + 14;

const nodeYOffsets = (
  hasEyebrow: boolean,
  subCount: number
): readonly [number, number, number] => {
  if (hasEyebrow) {
    if (subCount >= 2) {
      return [-22, -3, 13];
    }

    return subCount === 1 ? [-16, 3, 19] : [-7, 11, 19];
  }

  if (subCount >= 2) {
    return [-16, -11, 5];
  }

  return subCount === 1 ? [-16, -4, 12] : [-16, 4.5, 19];
};

const prepareEdge = (edge: DiagramEdge): PreparedDiagramEdge => ({
  className:
    edge.tone === undefined
      ? "peal-diagram-edge"
      : `peal-diagram-edge ${toneClass(edge.tone)}`,
  d: edge.d,
  dashArray: edge.dashed === true ? "4 4" : undefined,
});

const prepareNode = (node: DiagramNode): PreparedDiagramNode => {
  const centerX = node.x + node.width / 2;
  const midY = node.y + node.height / 2;
  const rawSublabels = node.sublabel ?? [];

  const [eyebrowOff, labelOff, subOff] = nodeYOffsets(
    node.eyebrow !== undefined,
    rawSublabels.length
  );

  return {
    centerX,
    className: `peal-diagram-node ${toneClass(node.tone)}`,
    eyebrow: node.eyebrow,
    eyebrowY: midY + eyebrowOff,
    height: node.height,
    label: node.label,
    labelY: midY + labelOff,
    subStartY: midY + subOff,
    sublabelLines: rawSublabels.map((text, index) => ({
      dy: index === 0 ? 0 : 13.5,
      text,
    })),
    width: node.width,
    x: node.x,
    y: node.y,
  };
};

const prepareEdgeLabel = (
  edge: DiagramEdge
): PreparedDiagramEdgeLabel | undefined => {
  if (
    edge.label === undefined ||
    edge.labelX === undefined ||
    edge.labelY === undefined
  ) {
    return undefined;
  }

  const pillWidth = edgePillWidth(edge.label);
  const pillHeight = 18;

  return {
    className:
      edge.tone === undefined
        ? "peal-diagram-edge-label"
        : `peal-diagram-edge-label ${toneClass(edge.tone)}`,
    label: edge.label,
    labelX: edge.labelX,
    labelY: edge.labelY,
    pillHeight,
    pillWidth,
    pillX: edge.labelX - pillWidth / 2,
    pillY: edge.labelY - 12.5,
  };
};

export const prepareDiagramLayout = (definition: DiagramDefinition) => ({
  edgeLabels: definition.edges.flatMap((edge) => {
    const prepared = prepareEdgeLabel(edge);

    return prepared === undefined ? [] : [prepared];
  }),
  edges: definition.edges.map(prepareEdge),
  nodes: definition.nodes.map(prepareNode),
});

/** Agent-facing Markdown representation used by `agents.markdownComponents`. */
export const diagramMarkdown = (props: {
  readonly caption?: string | undefined;
  readonly title?: string | undefined;
  readonly variant?: string | undefined;
}): string => {
  const variant =
    props.variant !== undefined && isDiagramVariant(props.variant)
      ? props.variant
      : "platform-architecture";

  const def = diagramDefinitions[variant];
  const heading = props.title ?? def.defaultTitle;
  const caption = props.caption ?? def.defaultCaption;

  return [
    `> **Diagram: ${heading}**`,
    `>`,
    `> ${caption}`,
    "",
    "```mermaid",
    def.mermaidFallback,
    "```",
  ].join("\n");
};
