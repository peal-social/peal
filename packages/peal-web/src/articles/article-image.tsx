"use client";

import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import type { ReactNodeViewProps } from "@tiptap/react";
import { Option, Schema } from "effect";
import { ImageIcon } from "lucide-react";

const readText = Schema.decodeUnknownOption(Schema.String);

type Json = typeof Schema.Json.Type;

/** A text attribute of a node, or nothing. */
export const textAttribute = (
  attributes: Readonly<Record<string, Json>>,
  name: string
): string => Option.getOrElse(readText(attributes[name]), () => "");

// The image as the editor shows it: by its description, as the media
// model gives members no address to show a file at yet; never an address
// stored in the article.
const ArticleImageView = ({ node }: ReactNodeViewProps) => {
  const alt = textAttribute(node.attrs, "alt");

  return (
    <NodeViewWrapper className="my-2" data-drag-handle="">
      <div className="bg-muted text-muted-foreground flex items-center gap-2 rounded-md p-4 text-sm">
        <ImageIcon aria-hidden className="size-4" />
        {alt}
      </div>
    </NodeViewWrapper>
  );
};

/**
 * An image of the workspace's library in an article's body: the node the
 * blogs model takes (`image`, with `assetId` and `alt`), nothing else.
 */
export const ArticleImage = Node.create({
  addAttributes: () => ({
    alt: { default: "" },
    assetId: { default: null },
  }),
  addNodeView() {
    return ReactNodeViewRenderer(ArticleImageView);
  },
  atom: true,
  draggable: true,
  group: "block",
  name: "image",
  renderHTML: ({ node }) => [
    "figure",
    { "data-asset-id": textAttribute(node.attrs, "assetId") },
  ],
});
