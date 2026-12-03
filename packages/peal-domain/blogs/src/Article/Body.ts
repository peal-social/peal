import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";

// From packages/peal-server/src/articles/domain/article-body.ts on main.
//
// An article's body is a document of the composer's rich-text editor, in
// the editor's own JSON (nodes with a `type`, their `content` and `attrs`,
// text with its `marks`), kept to the nodes and marks of the allow-list
// below. Anything else does not decode, so nothing a member pastes reaches
// a website but what the list holds. The server's adapters write the HTML
// and the Markdown a site takes from it, every text and attribute escaped.

/** The longest address a link takes. */
export const maxLinkLength = 2048;

/** The most text a body holds, in characters, all nodes together. */
export const maxBodyText = 200_000;

/** The most nodes a body holds, and how deep they nest. */
export const maxBodyNodes = 20_000;

export const maxBodyDepth = 8;

/** The longest description of an image. */
export const maxAltTextLength = 1000;

// A link leads to a page, or to an address to write to: never a script
// (`javascript:`) or a document of its own (`data:`).
const linkAddress = /^(?:https?:\/\/[^\s/?#]+[^\s]*|mailto:[^\s]+)$/iu;

// Text Postgres and JSON store as written: no NUL, no half of a surrogate pair.
const isStorable = (text: string) => !text.includes("\u0000") && text.isWellFormed();

const Text = Schema.String.check(
  Schema.makeFilter(isStorable, { expected: "text without NUL or lone surrogates" }),
);

const Link = Schema.Struct({
  type: Schema.Literal("link"),
  attrs: Schema.Struct({
    href: Schema.String.check(
      Schema.isMaxLength(maxLinkLength),
      Schema.makeFilter((href: string) => linkAddress.test(href), {
        expected: "an http, https or mailto address",
      }),
    ),
  }),
});

/** How text is set: bold, italic, struck, code, or a link. */
export const Mark = Schema.Union([
  Schema.Struct({ type: Schema.Literal("bold") }),
  Schema.Struct({ type: Schema.Literal("italic") }),
  Schema.Struct({ type: Schema.Literal("strike") }),
  Schema.Struct({ type: Schema.Literal("code") }),
  Link,
]);
export type Mark = typeof Mark.Type;

const TextNode = Schema.Struct({
  type: Schema.Literal("text"),
  text: Text,
  marks: Mark.pipe(Schema.Array, Schema.optionalKey),
});

const HardBreak = Schema.Struct({ type: Schema.Literal("hardBreak") });

const Inline = Schema.Union([TextNode, HardBreak]);
export type Inline = typeof Inline.Type;

const Paragraph = Schema.Struct({
  type: Schema.Literal("paragraph"),
  content: Inline.pipe(Schema.Array, Schema.optionalKey),
});
export type Paragraph = typeof Paragraph.Type;

// Level 1 is the article's title, which the site writes itself.
const Heading = Schema.Struct({
  type: Schema.Literal("heading"),
  attrs: Schema.Struct({ level: Schema.Literals([2, 3, 4]) }),
  content: Inline.pipe(Schema.Array, Schema.optionalKey),
});
export type Heading = typeof Heading.Type;

const HorizontalRule = Schema.Struct({ type: Schema.Literal("horizontalRule") });
export type HorizontalRule = typeof HorizontalRule.Type;

/** A file of the workspace's library, shown in the body. */
const Image = Schema.Struct({
  type: Schema.Literal("image"),
  attrs: Schema.Struct({
    alt: Text.check(Schema.isMaxLength(maxAltTextLength)),
    assetId: MediaAssetId,
  }),
});
export type Image = typeof Image.Type;

const CodeBlock = Schema.Struct({
  type: Schema.Literal("codeBlock"),
  content: Schema.Struct({ type: Schema.Literal("text"), text: Text }).pipe(
    Schema.Array,
    Schema.optionalKey,
  ),
});
export type CodeBlock = typeof CodeBlock.Type;

// The containers, over the image as decoded or as encoded: the only node
// whose encoded form differs (its file's id is branded once decoded).
interface ListItemOf<I> {
  readonly type: "listItem";
  readonly content: ReadonlyArray<BlockOf<I>>;
}

interface BulletListOf<I> {
  readonly type: "bulletList";
  readonly content: ReadonlyArray<ListItemOf<I>>;
}

interface OrderedListOf<I> {
  readonly type: "orderedList";
  readonly attrs?: { readonly start?: number };
  readonly content: ReadonlyArray<ListItemOf<I>>;
}

interface BlockquoteOf<I> {
  readonly type: "blockquote";
  readonly content: ReadonlyArray<BlockOf<I>>;
}

type BlockOf<I> =
  | BlockquoteOf<I>
  | BulletListOf<I>
  | CodeBlock
  | Heading
  | HorizontalRule
  | I
  | OrderedListOf<I>
  | Paragraph;

export type ListItem = ListItemOf<Image>;

/** A part of the body that stands on its own lines. */
export type Block = BlockOf<Image>;

type EncodedImage = typeof Image.Encoded;

const BlockSchema: Schema.Codec<Block, BlockOf<EncodedImage>> = Schema.suspend(() =>
  Schema.Union([
    Paragraph,
    Heading,
    BulletList,
    OrderedList,
    Blockquote,
    HorizontalRule,
    Image,
    CodeBlock,
  ]),
);

const ListItemSchema: Schema.Codec<ListItem, ListItemOf<EncodedImage>> = Schema.Struct({
  type: Schema.Literal("listItem"),
  content: Schema.Array(BlockSchema),
});

const BulletList: Schema.Codec<BulletListOf<Image>, BulletListOf<EncodedImage>> = Schema.Struct({
  type: Schema.Literal("bulletList"),
  content: Schema.Array(ListItemSchema),
});

const OrderedList: Schema.Codec<OrderedListOf<Image>, OrderedListOf<EncodedImage>> = Schema.Struct({
  type: Schema.Literal("orderedList"),
  attrs: Schema.optionalKey(
    Schema.Struct({
      start: Schema.optionalKey(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 })),
      ),
    }),
  ),
  content: Schema.Array(ListItemSchema),
});

const Blockquote: Schema.Codec<BlockquoteOf<Image>, BlockquoteOf<EncodedImage>> = Schema.Struct({
  type: Schema.Literal("blockquote"),
  content: Schema.Array(BlockSchema),
});

const none = (): ReadonlyArray<Block> => [];

/** The blocks a block holds, or none. */
const childrenOf: (block: Block) => ReadonlyArray<Block> = Match.type<Block>().pipe(
  Match.discriminatorsExhaustive("type")({
    blockquote: ({ content }) => content,
    bulletList: ({ content }) => content.flatMap((item) => item.content),
    codeBlock: none,
    heading: none,
    horizontalRule: none,
    image: none,
    orderedList: ({ content }) => content.flatMap((item) => item.content),
    paragraph: none,
  }),
);

const lengthOf = (
  content: ReadonlyArray<{ readonly type: string; readonly text?: string }> | undefined,
) => {
  let length = 0;
  for (const node of content ?? []) length += node.text?.length ?? 0;
  return length;
};

const noText = () => 0;

/** The characters a block holds itself, its children's left out. */
const textOf: (block: Block) => number = Match.type<Block>().pipe(
  Match.discriminatorsExhaustive("type")({
    blockquote: noText,
    bulletList: noText,
    codeBlock: ({ content }) => lengthOf(content),
    heading: ({ content }) => lengthOf(content),
    horizontalRule: noText,
    image: ({ attrs }) => attrs.alt.length,
    orderedList: noText,
    paragraph: ({ content }) => lengthOf(content),
  }),
);

interface Measure {
  readonly depth: number;
  readonly nodes: number;
  readonly text: number;
}

// How much the blocks hold, and how deep they nest, walked without
// recursion so a deep document cannot exhaust the stack.
const measure = (blocks: ReadonlyArray<Block>): Measure => {
  let nodes = 0;
  let text = 0;
  let depth = 0;
  const waiting: Array<{ readonly block: Block; readonly depth: number }> = blocks.map((block) => ({
    block,
    depth: 1,
  }));
  for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
    nodes += 1;
    text += textOf(next.block);
    depth = Math.max(depth, next.depth);
    for (const child of childrenOf(next.block))
      waiting.push({ block: child, depth: next.depth + 1 });
  }
  return { depth, nodes, text };
};

/**
 * An article's body: the editor's document, its nodes and marks on the
 * allow-list, within the bounds above.
 */
export const Body = Schema.Struct({
  type: Schema.Literal("doc"),
  content: Schema.Array(BlockSchema),
}).check(
  Schema.makeFilter(
    ({ content }) => {
      const { depth, nodes, text } = measure(content);
      return depth <= maxBodyDepth && nodes <= maxBodyNodes && text <= maxBodyText;
    },
    {
      expected: `a body of at most ${maxBodyText} characters, ${maxBodyNodes} nodes and ${maxBodyDepth} levels`,
    },
  ),
);
export type Body = typeof Body.Type;

/** A body with nothing in it. */
export const emptyBody: Body = { type: "doc", content: [] };

/** How many characters the body's text holds. */
export const textLengthOf = (body: Body): number => measure(body.content).text;

/** The library's files the body shows, in order, once each. */
export const assetsOf = (body: Body): ReadonlyArray<MediaAssetId> => {
  const found: Array<MediaAssetId> = [];
  const waiting = body.content.toReversed();
  for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
    if (next.type === "image" && !found.includes(next.attrs.assetId))
      found.push(next.attrs.assetId);
    waiting.push(...childrenOf(next).toReversed());
  }
  return found;
};

// An empty paragraph, where an image was: a list item or a quote keeps a
// block, so the document stays the editor's.
const emptyParagraph: Block = { type: "paragraph" };

/**
 * The body without the library's file: each image showing it becomes an
 * empty paragraph, the rest as it was. Bodies nest no deeper than
 * `maxBodyDepth`, so the walk may recurse.
 */
export const bodyWithout = (body: Body, assetId: MediaAssetId): Body => {
  const blocks = (content: ReadonlyArray<Block>): Array<Block> =>
    content.map((block) => blockWithout(block));
  const items = (content: ReadonlyArray<ListItem>): Array<ListItem> =>
    content.map((item) => ({ ...item, content: blocks(item.content) }));
  const blockWithout: (block: Block) => Block = Match.type<Block>().pipe(
    Match.discriminatorsExhaustive("type")({
      blockquote: (quote) => ({ ...quote, content: blocks(quote.content) }),
      bulletList: (list) => ({ ...list, content: items(list.content) }),
      codeBlock: (block) => block,
      heading: (block) => block,
      horizontalRule: (block) => block,
      image: (image) => (image.attrs.assetId === assetId ? emptyParagraph : image),
      orderedList: (list) => ({ ...list, content: items(list.content) }),
      paragraph: (block) => block,
    }),
  );
  return { ...body, content: blocks(body.content) };
};
