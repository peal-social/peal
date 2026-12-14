import { Editor, Node, type JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  Bold,
  Check,
  Code,
  Code2,
  Heading2,
  Heading3,
  Heading4,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Paperclip,
  Pilcrow,
  Quote,
  Redo2,
  Strikethrough,
  Undo2,
  Unlink,
} from "lucide";
import { cn } from "#lib/cn";
import { t, type MessageKey } from "#lib/i18n";
import { icon } from "#lib/icons";
import { shortEntityCode, webAddress } from "#lib/platforms";
import { registerPendingUploadFile } from "#sync/rest";
import { Button } from "#ui/button";
import { Input } from "#ui/input";
import { Textarea } from "#ui/textarea";
import {
  articleBodyPlainText,
  articleBodyToTiptapDoc,
  decodeArticleBodyJson,
  encodeArticleBodyJson,
  normalizeLinkHref,
  plainTextToTiptapDoc,
  tiptapDocToArticleBody,
  tiptapDocToPlainText,
} from "./body-codec.ts";

export {
  articleBodyPlainText,
  articleBodyToTiptapDoc,
  articleBodyWordCount,
  decodeArticleBodyJson,
  EMPTY_ARTICLE_BODY,
  encodeArticleBodyJson,
  normalizeLinkHref,
  plainTextToTiptapDoc,
  tiptapDocToArticleBody,
  tiptapDocToPlainText,
} from "./body-codec.ts";

export const EditorModeSchema = Schema.Literals(["plain", "rich"]);
export type EditorMode = typeof EditorModeSchema.Type;

export const EditorVariantSchema = Schema.Literals(["borderless", "document", "framed"]);
export type EditorVariant = typeof EditorVariantSchema.Type;

const FormatActionSchema = Schema.Literals([
  "paragraph",
  "heading2",
  "heading3",
  "heading4",
  "bold",
  "italic",
  "strike",
  "code",
  "blockquote",
  "codeBlock",
  "divider",
  "bulletList",
  "orderedList",
  "insertMedia",
  "attachFile",
  "setLink",
  "unsetLink",
  "undo",
  "redo",
  "focus",
]);
type FormatAction = typeof FormatActionSchema.Type;

export const PendingEditorImageSchema = Schema.Struct({
  seq: Schema.Int,
  assetId: Schema.String,
  alt: Schema.String,
  replacePos: Schema.optionalKey(Schema.Int),
});
export type PendingEditorImage = typeof PendingEditorImageSchema.Type;

export const PendingEditorContentSchema = Schema.Struct({
  seq: Schema.Int,
  bodyJson: Schema.String,
  mode: Schema.Literals(["insert", "replace"]),
});
export type PendingEditorContent = typeof PendingEditorContentSchema.Type;

const MediaUrlMapSchema = Schema.Record(Schema.String, Schema.String);
type MediaUrlMap = typeof MediaUrlMapSchema.Type;

const DroppedFileEventSchema = Schema.Struct({
  handle: Schema.String,
  fileName: Schema.String,
  contentType: Schema.String,
  byteSize: Schema.Int,
});

const ImageActionEventSchema = Schema.Struct({
  action: Schema.Literals(["replace"]),
  assetId: Schema.String,
  pos: Schema.Int,
});

const SVG_NS = "http://www.w3.org/2000/svg";

const makeInlineSvg = (paths: ReadonlyArray<string>): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "13");
  svg.setAttribute("height", "13");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.75");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
};

interface PealImageNodeOptions {
  readonly getMediaUrl: (assetId: string) => string | undefined;
  readonly isEditable: () => boolean;
  readonly onReplaceImage: (assetId: string, pos: number) => void;
  readonly registerRefresh: (el: HTMLElement, refresh: () => void) => void;
}

/**
 * True WYSIWYG TipTap image block node matching `peal-domain-blogs/Article/Body`'s
 * `{ type: "image", attrs: { assetId, alt } }` allow-list. Renders the actual
 * resolved image figure with a floating hover/selection action pill (edit alt
 * text, replace, open full size, remove) and an inline editable caption bar.
 */
const PealImageNode = Node.create<PealImageNodeOptions>({
  name: "image",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  addOptions() {
    return {
      getMediaUrl: () => undefined,
      isEditable: () => true,
      onReplaceImage: () => {},
      registerRefresh: () => {},
    };
  },
  addAttributes() {
    return {
      assetId: { default: null },
      alt: { default: "" },
    };
  },
  parseHTML() {
    return [{ tag: "figure[data-peal-asset-id]" }];
  },
  renderHTML({ HTMLAttributes }) {
    const assetId = Option.getOrElse(decodeString(HTMLAttributes["assetId"]), () => "");
    const alt = Option.getOrElse(decodeString(HTMLAttributes["alt"]), () => "").trim();
    const label = alt !== "" ? alt : shortEntityCode(assetId || "MEDIA");
    return [
      "figure",
      {
        "data-peal-asset-id": assetId,
        class: "peal-tiptap-figure",
        contenteditable: "false",
      },
      ["span", { class: "peal-tiptap-figure-fallback-label" }, label],
    ];
  },
  addNodeView() {
    return ({ node: initialNode, editor, getPos }) => {
      let currentNode = initialNode;
      let editingAlt = false;
      let loadFailed = false;
      let loadedUrl = "";

      const figure = document.createElement("figure");
      figure.className = "peal-tiptap-figure";
      figure.contentEditable = "false";

      const frame = document.createElement("div");
      frame.className = "peal-tiptap-figure-frame";

      const skeleton = document.createElement("div");
      skeleton.className = "peal-tiptap-figure-skeleton";
      const skeletonLabel = document.createElement("span");
      skeletonLabel.className = "peal-tiptap-figure-skeleton-label";
      skeletonLabel.textContent = t("composer.image.loading");
      skeleton.append(skeletonLabel);

      const img = document.createElement("img");
      img.className = "peal-tiptap-figure-img";
      img.draggable = false;
      img.loading = "lazy";
      img.hidden = true;

      const toolbar = document.createElement("div");
      toolbar.className = "peal-tiptap-figure-toolbar";
      toolbar.setAttribute("role", "toolbar");
      toolbar.setAttribute("aria-label", t("composer.image.actionsLabel"));

      const makeToolButton = (label: string, paths: ReadonlyArray<string>, onClick: () => void) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "peal-tiptap-figure-btn";
        btn.setAttribute("aria-label", label);
        btn.title = label;
        btn.append(makeInlineSvg(paths));
        btn.addEventListener("mousedown", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
        });
        btn.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          onClick();
        });
        return btn;
      };

      const caption = document.createElement("figcaption");
      caption.className = "peal-tiptap-figure-caption";

      const altInput = document.createElement("input");
      altInput.type = "text";
      altInput.className = "peal-tiptap-figure-alt-input";
      altInput.placeholder = t("composer.image.altPlaceholder");
      altInput.setAttribute("aria-label", t("composer.image.editAlt"));

      const commitAlt = () => {
        const nextAlt = altInput.value.trim();
        const prevAlt = Option.getOrElse(decodeString(currentNode.attrs["alt"]), () => "");
        if (nextAlt !== prevAlt) {
          const pos = getPos();
          if (pos !== undefined) {
            const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
              ...currentNode.attrs,
              alt: nextAlt,
            });
            editor.view.dispatch(tr);
          }
        }
        editingAlt = false;
        syncView();
      };

      altInput.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          commitAlt();
          editor.commands.focus();
        } else if (ev.key === "Escape") {
          ev.preventDefault();
          altInput.value = Option.getOrElse(decodeString(currentNode.attrs["alt"]), () => "");
          editingAlt = false;
          syncView();
          editor.commands.focus();
        }
      });
      altInput.addEventListener("blur", () => {
        if (editingAlt) {
          commitAlt();
        }
      });

      const altBtn = makeToolButton(
        t("composer.image.editAlt"),
        ["M4 7V4h16v3", "M9 20h6", "M12 4v16"],
        () => {
          editingAlt = true;
          syncView();
          altInput.focus();
          altInput.select();
        },
      );

      const replaceBtn = makeToolButton(
        t("composer.image.replace"),
        [
          "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8",
          "M21 3v5h-5",
          "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16",
          "M8 16H3v5",
        ],
        () => {
          const pos = getPos();
          const assetId = Option.getOrElse(decodeString(currentNode.attrs["assetId"]), () => "");
          if (pos !== undefined) {
            this.options.onReplaceImage(assetId, pos);
          }
        },
      );

      const openBtn = makeToolButton(
        t("composer.image.openFull"),
        ["M15 3h6v6", "M10 14 21 3", "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"],
        () => {
          const assetId = Option.getOrElse(decodeString(currentNode.attrs["assetId"]), () => "");
          const rawUrl = this.options.getMediaUrl(assetId);
          const safeUrl = rawUrl !== undefined ? webAddress(rawUrl) : null;
          if (safeUrl !== null) {
            globalThis.window?.open(safeUrl, "_blank", "noopener,noreferrer");
          }
        },
      );

      const removeBtn = makeToolButton(
        t("composer.image.remove"),
        ["M3 6h18", "M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6", "M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"],
        () => {
          const pos = getPos();
          if (pos !== undefined) {
            const tr = editor.state.tr.delete(pos, pos + currentNode.nodeSize);
            editor.view.dispatch(tr);
            editor.commands.focus();
          }
        },
      );
      removeBtn.classList.add("peal-tiptap-figure-btn-danger");

      toolbar.append(altBtn, replaceBtn, openBtn, removeBtn);
      frame.append(skeleton, img, toolbar);
      caption.append(altInput);
      figure.append(frame, caption);

      img.addEventListener("load", () => {
        loadFailed = false;
        img.hidden = false;
        skeleton.hidden = true;
      });
      img.addEventListener("error", () => {
        loadFailed = true;
        img.hidden = true;
        skeleton.hidden = false;
        skeletonLabel.textContent = t("composer.image.unavailable");
      });

      const syncView = () => {
        const assetId = Option.getOrElse(decodeString(currentNode.attrs["assetId"]), () => "");
        const alt = Option.getOrElse(decodeString(currentNode.attrs["alt"]), () => "");
        const editable = this.options.isEditable();
        figure.setAttribute("data-peal-asset-id", assetId);
        img.alt = alt || shortEntityCode(assetId || "MEDIA");
        if (document.activeElement !== altInput) {
          altInput.value = alt;
        }
        altInput.disabled = !editable;
        toolbar.hidden = !editable;

        const hasCaption = editingAlt || alt.trim() !== "";
        caption.hidden = !hasCaption;

        const resolvedRaw = this.options.getMediaUrl(assetId);
        const safeUrl = resolvedRaw !== undefined ? webAddress(resolvedRaw) : null;
        openBtn.hidden = safeUrl === null;

        if (safeUrl !== null) {
          if (loadedUrl !== safeUrl) {
            loadedUrl = safeUrl;
            loadFailed = false;
            img.src = safeUrl;
          }
          if (!loadFailed) {
            img.hidden = false;
            skeleton.hidden = true;
          }
        } else {
          loadedUrl = "";
          img.hidden = true;
          skeleton.hidden = false;
          skeletonLabel.textContent = t("composer.image.loading");
        }
      };

      this.options.registerRefresh(figure, syncView);
      syncView();

      return {
        dom: figure,
        update: (updatedNode) => {
          if (updatedNode.type.name !== "image") {
            return false;
          }
          currentNode = updatedNode;
          syncView();
          return true;
        },
        selectNode: () => {
          figure.classList.add("ProseMirror-selectednode");
          syncView();
        },
        deselectNode: () => {
          figure.classList.remove("ProseMirror-selectednode");
          editingAlt = false;
          syncView();
        },
        stopEvent: (event) => {
          const target = event.target;
          if (
            target instanceof globalThis.HTMLElement &&
            (target.closest(".peal-tiptap-figure-toolbar") !== null ||
              target.closest(".peal-tiptap-figure-caption") !== null)
          ) {
            return true;
          }
          return false;
        },
        ignoreMutation: () => true,
      };
    };
  },
});

const FormatStateSchema = Schema.Struct({
  heading2: Schema.Boolean,
  heading3: Schema.Boolean,
  heading4: Schema.Boolean,
  bold: Schema.Boolean,
  italic: Schema.Boolean,
  strike: Schema.Boolean,
  code: Schema.Boolean,
  link: Schema.Boolean,
  linkHref: Schema.String,
  blockquote: Schema.Boolean,
  codeBlock: Schema.Boolean,
  bulletList: Schema.Boolean,
  orderedList: Schema.Boolean,
  canUndo: Schema.Boolean,
  canRedo: Schema.Boolean,
});
type FormatState = typeof FormatStateSchema.Type;

const OverlayStateSchema = Schema.Struct({
  open: Schema.Boolean,
  x: Schema.Finite,
  y: Schema.Finite,
});
type OverlayState = typeof OverlayStateSchema.Type;

const SlashStateSchema = Schema.Struct({
  open: Schema.Boolean,
  query: Schema.String,
  x: Schema.Finite,
  y: Schema.Finite,
});
type SlashState = typeof SlashStateSchema.Type;

const SlashNavKeySchema = Schema.Literals(["up", "down", "enter", "escape"]);

const EditorCommandSchema = Schema.NullOr(
  Schema.Struct({
    seq: Schema.Int,
    action: FormatActionSchema,
    href: Schema.optionalKey(Schema.String),
    fromSlash: Schema.optionalKey(Schema.Boolean),
  }),
);
type EditorCommand = typeof EditorCommandSchema.Type;

type SlashGroup = "headings" | "lists" | "media" | "blocks";

interface SlashCommandItem {
  readonly id: FormatAction;
  readonly group: SlashGroup;
  readonly labelKey: MessageKey;
  readonly hint: string;
  readonly keywords: string;
  readonly glyph: typeof List;
  readonly richOnly: boolean;
}

const SLASH_COMMANDS: ReadonlyArray<SlashCommandItem> = [
  {
    id: "heading2",
    group: "headings",
    labelKey: "composer.toolbar.heading2",
    hint: "##",
    keywords: "h2 heading title section",
    glyph: Heading2,
    richOnly: true,
  },
  {
    id: "heading3",
    group: "headings",
    labelKey: "composer.toolbar.heading3",
    hint: "###",
    keywords: "h3 heading subheading",
    glyph: Heading3,
    richOnly: true,
  },
  {
    id: "heading4",
    group: "headings",
    labelKey: "composer.toolbar.heading4",
    hint: "####",
    keywords: "h4 heading small",
    glyph: Heading4,
    richOnly: true,
  },
  {
    id: "bulletList",
    group: "lists",
    labelKey: "composer.toolbar.bulletList",
    hint: "-",
    keywords: "ul bullet list unordered",
    glyph: List,
    richOnly: false,
  },
  {
    id: "orderedList",
    group: "lists",
    labelKey: "composer.toolbar.orderedList",
    hint: "1.",
    keywords: "ol numbered ordered list",
    glyph: ListOrdered,
    richOnly: false,
  },
  {
    id: "insertMedia",
    group: "media",
    labelKey: "composer.toolbar.insertMedia",
    hint: "",
    keywords: "image photo picture media insert upload visual",
    glyph: ImageIcon,
    richOnly: true,
  },
  {
    id: "attachFile",
    group: "media",
    labelKey: "composer.toolbar.attachFile",
    hint: "",
    keywords: "attach file files markdown md text pdf upload cover video",
    glyph: Paperclip,
    richOnly: true,
  },
  {
    id: "blockquote",
    group: "blocks",
    labelKey: "composer.toolbar.blockquote",
    hint: ">",
    keywords: "quote blockquote callout",
    glyph: Quote,
    richOnly: true,
  },
  {
    id: "codeBlock",
    group: "blocks",
    labelKey: "composer.toolbar.codeBlock",
    hint: "```",
    keywords: "code snippet pre block",
    glyph: Code2,
    richOnly: true,
  },
  {
    id: "divider",
    group: "blocks",
    labelKey: "composer.toolbar.divider",
    hint: "---",
    keywords: "hr divider separator line rule",
    glyph: Minus,
    richOnly: true,
  },
  {
    id: "paragraph",
    group: "blocks",
    labelKey: "composer.toolbar.paragraph",
    hint: "p",
    keywords: "text paragraph body normal",
    glyph: Pilcrow,
    richOnly: true,
  },
];

const filterSlashCommands = (mode: EditorMode, query: string): ReadonlyArray<SlashCommandItem> => {
  const normalized = query.trim().toLowerCase();
  return SLASH_COMMANDS.filter((item) => {
    if (mode === "plain" && item.richOnly) {
      return false;
    }
    if (normalized === "") {
      return true;
    }
    const label = t(item.labelKey).toLowerCase();
    return label.includes(normalized) || item.keywords.includes(normalized);
  });
};

const initialFormats: FormatState = {
  heading2: false,
  heading3: false,
  heading4: false,
  bold: false,
  italic: false,
  strike: false,
  code: false,
  link: false,
  linkHref: "",
  blockquote: false,
  codeBlock: false,
  bulletList: false,
  orderedList: false,
  canUndo: false,
  canRedo: false,
};

const formatsEqual = (a: FormatState, b: FormatState): boolean =>
  a.heading2 === b.heading2 &&
  a.heading3 === b.heading3 &&
  a.heading4 === b.heading4 &&
  a.bold === b.bold &&
  a.italic === b.italic &&
  a.strike === b.strike &&
  a.code === b.code &&
  a.link === b.link &&
  a.linkHref === b.linkHref &&
  a.blockquote === b.blockquote &&
  a.codeBlock === b.codeBlock &&
  a.bulletList === b.bulletList &&
  a.orderedList === b.orderedList &&
  a.canUndo === b.canUndo &&
  a.canRedo === b.canRedo;

const closedOverlay: OverlayState = { open: false, x: 0, y: 0 };
const closedSlash: SlashState = { open: false, query: "", x: 0, y: 0 };

const overlayEqual = (a: OverlayState, b: OverlayState): boolean =>
  a.open === b.open && a.x === b.x && a.y === b.y;

const slashEqual = (a: SlashState, b: SlashState): boolean =>
  a.open === b.open && a.query === b.query && a.x === b.x && a.y === b.y;

const decodeString = Schema.decodeUnknownOption(Schema.String);

const readFormatState = (editor: Editor, mode: EditorMode): FormatState => {
  if (mode === "plain") {
    return {
      ...initialFormats,
      bulletList: editor.isActive("bulletList"),
      orderedList: editor.isActive("orderedList"),
      canUndo: editor.can().undo(),
      canRedo: editor.can().redo(),
    };
  }
  const linkAttrs = editor.getAttributes("link");
  const href = Option.getOrElse(decodeString(linkAttrs["href"]), () => "");
  return {
    heading2: editor.isActive("heading", { level: 2 }),
    heading3: editor.isActive("heading", { level: 3 }),
    heading4: editor.isActive("heading", { level: 4 }),
    bold: editor.isActive("bold"),
    italic: editor.isActive("italic"),
    strike: editor.isActive("strike"),
    code: editor.isActive("code"),
    link: editor.isActive("link"),
    linkHref: href,
    blockquote: editor.isActive("blockquote"),
    codeBlock: editor.isActive("codeBlock"),
    bulletList: editor.isActive("bulletList"),
    orderedList: editor.isActive("orderedList"),
    canUndo: editor.can().undo(),
    canRedo: editor.can().redo(),
  };
};

const serializeEditorValue = (editor: Editor, mode: EditorMode): string => {
  const json = editor.getJSON();
  return mode === "rich"
    ? encodeArticleBodyJson(tiptapDocToArticleBody(json))
    : tiptapDocToPlainText(json);
};

const parseEditorValue = (value: string, mode: EditorMode): JSONContent =>
  mode === "rich"
    ? articleBodyToTiptapDoc(decodeArticleBodyJson(value))
    : plainTextToTiptapDoc(value);

const detectSlashMatch = (
  editor: Editor,
): { readonly from: number; readonly to: number; readonly query: string } | null => {
  const { selection } = editor.state;
  if (!selection.empty) {
    return null;
  }
  const { $from } = selection;
  if ($from.parent.type.name === "codeBlock") {
    return null;
  }
  const textBefore = $from.parent.textBetween(0, $from.parentOffset, "\n", "\0");
  const match = /(?:^|\s)\/([\p{L}\p{N}-]*)$/iu.exec(textBefore);
  if (match === null) {
    return null;
  }
  const query = match[1] ?? "";
  const slashLength = query.length + 1;
  return {
    from: selection.from - slashLength,
    to: selection.from,
    query,
  };
};

export const TIPTAP_ELEMENT_TAG = "peal-tiptap-editor";

let registered = false;

/**
 * Registers the `<peal-tiptap-editor>` custom element once in browser / DOM
 * environments. Supports both `"plain"` (Posts) and `"rich"` (Blogs) modes
 * with slash commands (`/`), floating selection bubble coordinates, and
 * `Cmd/Ctrl+Enter` submission.
 */
export const ensureTiptapElementRegistered = (): boolean => {
  if (
    typeof globalThis.customElements === "undefined" ||
    typeof globalThis.HTMLElement === "undefined"
  ) {
    return false;
  }
  if (registered || globalThis.customElements.get(TIPTAP_ELEMENT_TAG) !== undefined) {
    registered = true;
    return true;
  }

  class PealTiptapEditorElement extends globalThis.HTMLElement {
    #editor: Editor | null = null;
    #mode: EditorMode = "plain";
    #value = "";
    #lastPropValue: string | null = null;
    #disabled = false;
    #mountScheduled = false;
    #inputId = "quick-post-body";
    #editorLabel = t("posts.composer.bodyLabel");
    #placeholder = "";
    #invalid = false;
    #describedBy = "";
    #lastCommandSeq = 0;
    #lastImageSeq = 0;
    #lastContentSeq = 0;
    #mediaUrls: MediaUrlMap = {};
    #imageRefreshers = new WeakMap<HTMLElement, () => void>();
    #syncingFromProp = false;
    #lastFormats: FormatState | null = null;
    #lastBubble: OverlayState = closedOverlay;
    #lastSlash: SlashState = closedSlash;
    #slashRange: { readonly from: number; readonly to: number } | null = null;
    #dragDepth = 0;
    #dragListenersBound = false;

    get mode(): EditorMode {
      return this.#mode;
    }

    set mode(next: EditorMode) {
      const normalized: EditorMode = next === "rich" ? "rich" : "plain";
      if (this.#mode === normalized) {
        return;
      }
      this.#mode = normalized;
      if (this.#editor !== null) {
        this.#destroyEditor();
        this.#mountEditor();
      }
    }

    get value(): string {
      return this.#value;
    }

    set value(next: string) {
      const normalized = Option.getOrElse(Schema.decodeOption(Schema.String)(next), () => "");
      // Ignore redundant prop writes carrying the same parent value during local
      // overlay/format re-renders so in-flight user keystrokes (e.g. `/`) are
      // never overwritten before the parent receives `peal-input`.
      if (this.#lastPropValue === normalized) {
        return;
      }
      this.#lastPropValue = normalized;
      this.#value = normalized;
      if (this.#editor !== null && serializeEditorValue(this.#editor, this.#mode) !== normalized) {
        this.#syncingFromProp = true;
        try {
          this.#editor.commands.setContent(parseEditorValue(normalized, this.#mode), {
            emitUpdate: false,
          });
        } finally {
          this.#syncingFromProp = false;
        }
      }
    }

    get disabled(): boolean {
      return this.#disabled;
    }

    set disabled(next: boolean) {
      this.#disabled = Boolean(next);
      this.#editor?.setEditable(!this.#disabled, false);
      this.#syncAttributes();
    }

    get editorLabel(): string {
      return this.#editorLabel;
    }

    set editorLabel(next: string) {
      this.#editorLabel = next || t("posts.composer.bodyLabel");
      this.#syncAttributes();
    }

    get inputId(): string {
      return this.#inputId;
    }

    set inputId(next: string) {
      this.#inputId = next || "quick-post-body";
      this.#syncAttributes();
    }

    get placeholder(): string {
      return this.#placeholder;
    }

    set placeholder(next: string) {
      this.#placeholder = next ?? "";
      this.#syncAttributes();
    }

    get invalid(): boolean {
      return this.#invalid;
    }

    set invalid(next: boolean) {
      this.#invalid = Boolean(next);
      this.#syncAttributes();
    }

    get describedBy(): string {
      return this.#describedBy;
    }

    set describedBy(next: string) {
      this.#describedBy = next ?? "";
      this.#syncAttributes();
    }

    set editorCommand(cmd: EditorCommand) {
      if (cmd === null || cmd === undefined || cmd.seq <= this.#lastCommandSeq) {
        return;
      }
      this.#lastCommandSeq = cmd.seq;
      const editor = this.#editor;
      if (editor === null || this.#disabled) {
        return;
      }
      if (cmd.action === "focus") {
        editor.commands.focus("end");
        return;
      }
      const chain = editor.chain().focus();
      if (cmd.fromSlash === true && this.#slashRange !== null) {
        chain.deleteRange(this.#slashRange);
        this.#slashRange = null;
      }
      Match.value(cmd.action).pipe(
        Match.when("paragraph", () => {
          chain.setParagraph().run();
        }),
        Match.when("heading2", () => {
          chain.toggleHeading({ level: 2 }).run();
        }),
        Match.when("heading3", () => {
          chain.toggleHeading({ level: 3 }).run();
        }),
        Match.when("heading4", () => {
          chain.toggleHeading({ level: 4 }).run();
        }),
        Match.when("bold", () => {
          chain.toggleBold().run();
        }),
        Match.when("italic", () => {
          chain.toggleItalic().run();
        }),
        Match.when("strike", () => {
          chain.toggleStrike().run();
        }),
        Match.when("code", () => {
          chain.toggleCode().run();
        }),
        Match.when("blockquote", () => {
          chain.toggleBlockquote().run();
        }),
        Match.when("codeBlock", () => {
          chain.toggleCodeBlock().run();
        }),
        Match.when("divider", () => {
          chain.setHorizontalRule().run();
        }),
        Match.when("bulletList", () => {
          chain.toggleBulletList().run();
        }),
        Match.when("orderedList", () => {
          chain.toggleOrderedList().run();
        }),
        Match.when("insertMedia", () => {
          chain.run();
        }),
        Match.when("attachFile", () => {
          chain.run();
        }),
        Match.when("setLink", () => {
          const href = cmd.href !== undefined ? normalizeLinkHref(cmd.href) : null;
          if (href !== null) {
            chain.extendMarkRange("link").setLink({ href }).run();
          }
        }),
        Match.when("unsetLink", () => {
          chain.extendMarkRange("link").unsetLink().run();
        }),
        Match.when("undo", () => {
          chain.undo().run();
        }),
        Match.when("redo", () => {
          chain.redo().run();
        }),
        Match.orElse(() => {}),
      );
      this.#emitFormats(editor);
      this.#syncOverlays(editor);
    }

    set mediaUrls(next: MediaUrlMap | null | undefined) {
      const normalized = next ?? {};
      this.#mediaUrls = normalized;
      this.#refreshImageViews();
    }

    set pendingImage(next: PendingEditorImage | null) {
      if (next === null || next === undefined || next.seq <= this.#lastImageSeq) {
        return;
      }
      this.#lastImageSeq = next.seq;
      const editor = this.#editor;
      if (editor === null || this.#disabled || this.#mode !== "rich") {
        return;
      }
      if (next.replacePos !== undefined) {
        const existing = editor.state.doc.nodeAt(next.replacePos);
        if (existing !== null && existing.type.name === "image") {
          const tr = editor.state.tr.setNodeMarkup(next.replacePos, undefined, {
            assetId: next.assetId,
            alt:
              next.alt !== ""
                ? next.alt
                : Option.getOrElse(decodeString(existing.attrs["alt"]), () => ""),
          });
          editor.view.dispatch(tr);
          editor.commands.focus();
          this.#emitFormats(editor);
          this.#syncOverlays(editor);
          return;
        }
      }
      editor
        .chain()
        .focus()
        .insertContent({
          type: "image",
          attrs: { assetId: next.assetId, alt: next.alt },
        })
        .run();
      this.#emitFormats(editor);
      this.#syncOverlays(editor);
    }

    set pendingContent(next: PendingEditorContent | null) {
      if (next === null || next === undefined || next.seq <= this.#lastContentSeq) {
        return;
      }
      this.#lastContentSeq = next.seq;
      const editor = this.#editor;
      if (editor === null || this.#disabled || this.#mode !== "rich") {
        return;
      }
      const doc = articleBodyToTiptapDoc(decodeArticleBodyJson(next.bodyJson));
      if (next.mode === "replace") {
        editor.chain().focus().setContent(doc, { emitUpdate: true }).run();
      } else {
        const blocks = doc.content ?? [];
        if (blocks.length > 0) {
          editor.chain().focus().insertContent(blocks).run();
        }
      }
      this.#emitFormats(editor);
      this.#syncOverlays(editor);
    }

    #refreshImageViews(): void {
      const figures = this.querySelectorAll<HTMLElement>("figure[data-peal-asset-id]");
      for (const fig of figures) {
        this.#imageRefreshers.get(fig)?.();
      }
    }

    #dispatchFiles(files: FileList | null | undefined): boolean {
      if (
        this.#mode !== "rich" ||
        this.#disabled ||
        files === null ||
        files === undefined ||
        files.length === 0
      ) {
        return false;
      }
      const first = files[0];
      if (first === undefined) {
        return false;
      }
      const handle = SecureRandom.uuidV4Unsafe();
      registerPendingUploadFile(handle, first);
      this.dispatchEvent(
        new CustomEvent("peal-file-dropped", {
          detail: {
            handle,
            fileName: first.name || "attachment",
            contentType: first.type || "application/octet-stream",
            byteSize: first.size,
          },
          bubbles: false,
        }),
      );
      return true;
    }

    #onDragEnter = (event: DragEvent): void => {
      if (this.#mode !== "rich" || this.#disabled) {
        return;
      }
      const types = event.dataTransfer?.types;
      if (types === undefined || !Array.from(types).includes("Files")) {
        return;
      }
      event.preventDefault();
      this.#dragDepth += 1;
      this.setAttribute("data-drag-over", "true");
    };

    #onDragOver = (event: DragEvent): void => {
      if (this.#mode !== "rich" || this.#disabled) {
        return;
      }
      const types = event.dataTransfer?.types;
      if (types === undefined || !Array.from(types).includes("Files")) {
        return;
      }
      event.preventDefault();
      if (event.dataTransfer !== null) {
        event.dataTransfer.dropEffect = "copy";
      }
    };

    #onDragLeave = (): void => {
      this.#dragDepth = Math.max(0, this.#dragDepth - 1);
      if (this.#dragDepth === 0) {
        this.removeAttribute("data-drag-over");
      }
    };

    #onDropClear = (): void => {
      this.#dragDepth = 0;
      this.removeAttribute("data-drag-over");
    };

    connectedCallback(): void {
      if (!this.#dragListenersBound) {
        this.#dragListenersBound = true;
        this.addEventListener("dragenter", this.#onDragEnter);
        this.addEventListener("dragover", this.#onDragOver);
        this.addEventListener("dragleave", this.#onDragLeave);
        this.addEventListener("drop", this.#onDropClear);
      }
      if (this.#editor !== null || this.#mountScheduled) {
        return;
      }
      // Defer mount by one microtask so all initial properties (`mode`, `value`,
      // `placeholder`) and Effect UI event listeners (`peal-ready`, `peal-slash`)
      // are attached before TipTap initializes once with the final mode.
      this.#mountScheduled = true;
      queueMicrotask(() => {
        this.#mountScheduled = false;
        if (this.isConnected && this.#editor === null) {
          this.#mountEditor();
        }
      });
    }

    disconnectedCallback(): void {
      this.#mountScheduled = false;
      this.#dragDepth = 0;
      this.removeAttribute("data-drag-over");
      if (this.#dragListenersBound) {
        this.#dragListenersBound = false;
        this.removeEventListener("dragenter", this.#onDragEnter);
        this.removeEventListener("dragover", this.#onDragOver);
        this.removeEventListener("dragleave", this.#onDragLeave);
        this.removeEventListener("drop", this.#onDropClear);
      }
      this.#destroyEditor();
    }

    #mountEditor(): void {
      const host = document.createElement("div");
      host.className = "peal-tiptap-surface";
      this.replaceChildren(host);
      const isRich = this.#mode === "rich";
      try {
        const editor = new Editor({
          element: host,
          extensions: isRich
            ? [
                StarterKit.configure({
                  heading: { levels: [2, 3, 4] },
                  underline: false,
                  link: {
                    openOnClick: false,
                    autolink: true,
                    defaultProtocol: "https",
                    protocols: ["http", "https", "mailto"],
                  },
                }),
                PealImageNode.configure({
                  getMediaUrl: (assetId) => this.#mediaUrls[assetId],
                  isEditable: () => !this.#disabled,
                  onReplaceImage: (assetId, pos) => {
                    this.dispatchEvent(
                      new CustomEvent("peal-image-action", {
                        detail: { action: "replace", assetId, pos },
                        bubbles: false,
                      }),
                    );
                  },
                  registerRefresh: (el, refresh) => {
                    this.#imageRefreshers.set(el, refresh);
                  },
                }),
              ]
            : [
                StarterKit.configure({
                  bold: false,
                  italic: false,
                  strike: false,
                  underline: false,
                  code: false,
                  codeBlock: false,
                  blockquote: false,
                  heading: false,
                  horizontalRule: false,
                  link: false,
                }),
              ],
          content: parseEditorValue(this.#value, this.#mode),
          editable: !this.#disabled,
          editorProps: {
            attributes: this.#computeAttributes(),
            handleDrop: (_view, event) => {
              this.#dragDepth = 0;
              this.removeAttribute("data-drag-over");
              if (this.#dispatchFiles(event.dataTransfer?.files)) {
                event.preventDefault();
                return true;
              }
              return false;
            },
            handlePaste: (_view, event) => {
              if (this.#dispatchFiles(event.clipboardData?.files)) {
                event.preventDefault();
                return true;
              }
              return false;
            },
            handleKeyDown: (_view, event) => {
              if (this.#lastSlash.open) {
                const hasMatches =
                  filterSlashCommands(this.#mode, this.#lastSlash.query).length > 0;
                if (hasMatches && event.key === "ArrowDown") {
                  event.preventDefault();
                  event.stopPropagation();
                  this.#emitSlashNav("down");
                  return true;
                }
                if (hasMatches && event.key === "ArrowUp") {
                  event.preventDefault();
                  event.stopPropagation();
                  this.#emitSlashNav("up");
                  return true;
                }
                if (hasMatches && event.key === "Enter") {
                  event.preventDefault();
                  event.stopPropagation();
                  this.#emitSlashNav("enter");
                  return true;
                }
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  this.#slashRange = null;
                  this.#emitSlash(closedSlash);
                  this.#emitSlashNav("escape");
                  return true;
                }
              }
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                event.preventDefault();
                this.dispatchEvent(new CustomEvent("peal-submit", { detail: {}, bubbles: false }));
                return true;
              }
              return false;
            },
          },
          onUpdate: ({ editor: activeEditor }) => {
            if (this.#syncingFromProp) {
              return;
            }
            const nextValue = serializeEditorValue(activeEditor, this.#mode);
            this.#value = nextValue;
            this.dispatchEvent(
              new CustomEvent("peal-input", {
                detail: { value: nextValue },
                bubbles: false,
              }),
            );
            this.#emitFormats(activeEditor);
            this.#syncOverlays(activeEditor);
          },
          onSelectionUpdate: ({ editor: activeEditor }) => {
            if (!this.#syncingFromProp) {
              this.#emitFormats(activeEditor);
              this.#syncOverlays(activeEditor);
            }
          },
          onBlur: ({ event }) => {
            const related = event.relatedTarget;
            if (
              related instanceof globalThis.Node &&
              this.parentElement?.contains(related) === true
            ) {
              return;
            }
            this.#slashRange = null;
            this.#emitSlash(closedSlash);
            this.#emitBubble(closedOverlay);
          },
        });
        this.#editor = editor;
        this.#lastFormats = null;
        this.#syncAttributes();
        this.dispatchEvent(new CustomEvent("peal-ready", { detail: {}, bubbles: false }));
        this.#emitFormats(editor);
      } catch {
        this.#editor = null;
        this.replaceChildren();
      }
    }

    #destroyEditor(): void {
      this.#editor?.destroy();
      this.#editor = null;
      this.#lastFormats = null;
      this.#slashRange = null;
      this.#lastBubble = closedOverlay;
      this.#lastSlash = closedSlash;
      this.replaceChildren();
    }

    #computeAttributes() {
      return {
        id: this.#inputId,
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": this.#editorLabel,
        "aria-placeholder": this.#placeholder,
        ...(this.#disabled ? { "aria-disabled": "true" } : {}),
        ...(this.#invalid ? { "aria-invalid": "true" } : {}),
        ...(this.#describedBy !== "" ? { "aria-describedby": this.#describedBy } : {}),
        "data-placeholder": this.#placeholder,
      };
    }

    #syncAttributes(): void {
      const dom = this.#editor?.view.dom;
      if (dom === undefined) {
        return;
      }
      dom.id = this.#inputId;
      dom.setAttribute("role", "textbox");
      dom.setAttribute("aria-multiline", "true");
      dom.setAttribute("aria-label", this.#editorLabel);
      dom.setAttribute("aria-placeholder", this.#placeholder);
      dom.setAttribute("data-placeholder", this.#placeholder);
      dom.classList.toggle("peal-tiptap-disabled", this.#disabled);
      if (this.#disabled) {
        dom.setAttribute("aria-disabled", "true");
      } else {
        dom.removeAttribute("aria-disabled");
      }
      if (this.#invalid) {
        dom.setAttribute("aria-invalid", "true");
      } else {
        dom.removeAttribute("aria-invalid");
      }
      if (this.#describedBy !== "") {
        dom.setAttribute("aria-describedby", this.#describedBy);
      } else {
        dom.removeAttribute("aria-describedby");
      }
    }

    #emitFormats(editor: Editor): void {
      const next = readFormatState(editor, this.#mode);
      if (this.#lastFormats !== null && formatsEqual(this.#lastFormats, next)) {
        return;
      }
      this.#lastFormats = next;
      this.dispatchEvent(new CustomEvent("peal-formats", { detail: next, bubbles: false }));
    }

    #syncOverlays(editor: Editor): void {
      if (this.#disabled || !editor.isFocused) {
        this.#slashRange = null;
        this.#emitSlash(closedSlash);
        this.#emitBubble(closedOverlay);
        return;
      }
      const viewportW = globalThis.window?.innerWidth ?? 1280;
      const viewportH = globalThis.window?.innerHeight ?? 800;
      const slash = detectSlashMatch(editor);
      if (slash !== null) {
        this.#slashRange = { from: slash.from, to: slash.to };
        try {
          const coords = editor.view.coordsAtPos(slash.to);
          const menuW = 240;
          const menuH = 292;
          const x = Math.max(12, Math.min(viewportW - menuW - 12, Math.round(coords.left)));
          const spaceBelow = viewportH - coords.bottom;
          const y =
            spaceBelow < menuH && coords.top > menuH
              ? Math.max(12, Math.round(coords.top - menuH - 6))
              : Math.max(12, Math.round(coords.bottom + 6));
          this.#emitSlash({ open: true, query: slash.query, x, y });
        } catch {
          this.#emitSlash({ open: true, query: slash.query, x: 24, y: 120 });
        }
        this.#emitBubble(closedOverlay);
        return;
      }

      this.#slashRange = null;
      this.#emitSlash(closedSlash);

      const { selection } = editor.state;
      if (selection.empty) {
        this.#emitBubble(closedOverlay);
        return;
      }
      try {
        const domSel = globalThis.window?.getSelection();
        const domRect =
          domSel !== null && domSel !== undefined && domSel.rangeCount > 0
            ? domSel.getRangeAt(0).getBoundingClientRect()
            : null;
        const hasDomRect = domRect !== null && (domRect.width > 0 || domRect.height > 0);
        const start = hasDomRect ? null : editor.view.coordsAtPos(selection.from);
        const end = hasDomRect ? null : editor.view.coordsAtPos(selection.to);
        const leftEdge = hasDomRect ? domRect.left : Math.min(start!.left, end!.left);
        const rightEdge = hasDomRect ? domRect.right : Math.max(start!.right, end!.right);
        const topEdge = hasDomRect ? domRect.top : Math.min(start!.top, end!.top);
        const bottomEdge = hasDomRect ? domRect.bottom : Math.max(start!.bottom, end!.bottom);
        const bubbleW = this.#mode === "rich" ? 296 : 84;
        const centerX = (leftEdge + rightEdge) / 2;
        const x = Math.max(
          12,
          Math.min(viewportW - bubbleW - 12, Math.round(centerX - bubbleW / 2)),
        );
        const y =
          topEdge > 56
            ? Math.round(topEdge - 46)
            : Math.min(viewportH - 48, Math.round(bottomEdge + 8));
        this.#emitBubble({ open: true, x, y });
      } catch {
        this.#emitBubble(closedOverlay);
      }
    }

    #emitBubble(next: OverlayState): void {
      if (overlayEqual(this.#lastBubble, next)) {
        return;
      }
      this.#lastBubble = next;
      this.dispatchEvent(new CustomEvent("peal-bubble", { detail: next, bubbles: false }));
    }

    #emitSlash(next: SlashState): void {
      if (slashEqual(this.#lastSlash, next)) {
        return;
      }
      this.#lastSlash = next;
      this.dispatchEvent(new CustomEvent("peal-slash", { detail: next, bubbles: false }));
    }

    #emitSlashNav(key: typeof SlashNavKeySchema.Type): void {
      this.dispatchEvent(new CustomEvent("peal-slash-nav", { detail: { key }, bubbles: false }));
    }
  }

  globalThis.customElements.define(TIPTAP_ELEMENT_TAG, PealTiptapEditorElement);
  registered = true;
  return true;
};

export const PealTiptapSurface = Html.customElement({
  tag: TIPTAP_ELEMENT_TAG,
  properties: {
    mode: EditorModeSchema,
    value: Schema.String,
    disabled: Schema.Boolean,
    inputId: Schema.String,
    editorLabel: Schema.String,
    placeholder: Schema.String,
    invalid: Schema.Boolean,
    describedBy: Schema.String,
    editorCommand: EditorCommandSchema,
    mediaUrls: MediaUrlMapSchema,
    pendingImage: Schema.NullOr(PendingEditorImageSchema),
    pendingContent: Schema.NullOr(PendingEditorContentSchema),
  },
  events: {
    "peal-ready": Schema.Struct({}),
    "peal-input": Schema.Struct({ value: Schema.String }),
    "peal-formats": FormatStateSchema,
    "peal-bubble": OverlayStateSchema,
    "peal-slash": SlashStateSchema,
    "peal-slash-nav": Schema.Struct({ key: SlashNavKeySchema }),
    "peal-submit": Schema.Struct({}),
    "peal-file-dropped": DroppedFileEventSchema,
    "peal-image-action": ImageActionEventSchema,
  },
});

const RichEditorProps = Schema.Struct({
  inputId: Schema.String,
  mode: Schema.optionalKey(EditorModeSchema),
  variant: Schema.optionalKey(EditorVariantSchema),
  showToolbar: Schema.optionalKey(Schema.Boolean),
  label: Schema.optionalKey(Schema.String),
  value: Schema.String,
  placeholder: Schema.String,
  disabled: Schema.Boolean,
  invalid: Schema.Boolean,
  autofocus: Schema.optionalKey(Schema.Boolean),
  describedBy: Schema.optionalKey(Schema.String),
  minHeightClass: Schema.optionalKey(Schema.String),
  mediaUrls: Schema.optionalKey(MediaUrlMapSchema),
  pendingImage: Schema.optionalKey(Schema.NullOr(PendingEditorImageSchema)),
  pendingContent: Schema.optionalKey(Schema.NullOr(PendingEditorContentSchema)),
});

const RichEditorModel = Schema.Struct({
  richMounted: Schema.Boolean,
  formats: FormatStateSchema,
  bubble: OverlayStateSchema,
  slash: SlashStateSchema,
  slashIndex: Schema.Int,
  linkEditorOpen: Schema.Boolean,
  linkInput: Schema.String,
  commandSeq: Schema.Int,
  lastCommand: EditorCommandSchema,
});

const RichEditorMsg = UiSchema.TaggedEnum({
  RichReady: {},
  ValueChanged: { value: Schema.String },
  FallbackTextChanged: { value: Schema.String },
  FormatsUpdated: { formats: FormatStateSchema },
  BubbleUpdated: { bubble: OverlayStateSchema },
  SlashUpdated: { slash: SlashStateSchema },
  SlashNavPressed: { key: SlashNavKeySchema },
  SlashPicked: { action: FormatActionSchema },
  ToolbarAction: { action: FormatActionSchema },
  OpenedLinkEditor: {},
  ChangedLinkInput: { value: Schema.String },
  AppliedLink: {},
  RemovedLink: {},
  ClosedLinkEditor: {},
  SubmittedShortcut: {},
  FileDropped: DroppedFileEventSchema.fields,
  ImageActionRequested: ImageActionEventSchema.fields,
  Noop: {},
});

const RichEditorEvents = UiSchema.TaggedEnum({
  Changed: { value: Schema.String },
  Submitted: {},
  RequestedMedia: { kind: Schema.Literals(["media", "file"]) },
  RequestedReplaceImage: { assetId: Schema.String, pos: Schema.Int },
  DroppedFile: DroppedFileEventSchema.fields,
});

/**
 * Reusable lazy-loaded TipTap rich editor powering Posts (`mode: "plain"`),
 * Blogs (`mode: "rich"`), and full-canvas article writing.
 *
 * Features borderless typography, `/` slash commands with live filtering and
 * keyboard navigation, a floating selection formatting bubble with inline link
 * editing, Markdown shortcuts, `Cmd/Ctrl+Enter` submission, and an accessible
 * `<textarea>` fallback for SSR / headless test hosts.
 */
export const RichEditor = Html.component({
  name: "RichEditor",
  restore: false,
  props: RichEditorProps,
  model: RichEditorModel,
  message: RichEditorMsg,
  events: RichEditorEvents,
}).make({
  init: () => {
    ensureTiptapElementRegistered();
    return {
      richMounted: false,
      formats: initialFormats,
      bubble: closedOverlay,
      slash: closedSlash,
      slashIndex: 0,
      linkEditorOpen: false,
      linkInput: "",
      commandSeq: 0,
      lastCommand: null,
    };
  },
  update: {
    RichReady: ($) =>
      $.props.autofocus === true && !$.props.disabled
        ? $.evolve({
            richMounted: true,
            commandSeq: (seq) => seq + 1,
            lastCommand: { seq: $.model.commandSeq + 1, action: "focus" },
          })
        : $.evolve({ richMounted: true }),

    ValueChanged: ($, { value }) => $.emit(RichEditorEvents.Changed({ value })),

    FallbackTextChanged: ($, { value }) => {
      const mode = $.props.mode ?? "plain";
      const encoded =
        mode === "rich"
          ? encodeArticleBodyJson(tiptapDocToArticleBody(plainTextToTiptapDoc(value)))
          : value;
      return $.emit(RichEditorEvents.Changed({ value: encoded }));
    },

    FormatsUpdated: ($, { formats }) =>
      formatsEqual($.model.formats, formats) ? $.model : $.evolve({ formats }),

    BubbleUpdated: ($, { bubble }) => {
      if ($.model.linkEditorOpen && bubble.open) {
        return $.model;
      }
      const closeLink = !bubble.open && $.model.linkEditorOpen;
      if (overlayEqual($.model.bubble, bubble) && !closeLink) {
        return $.model;
      }
      return $.evolve({
        bubble,
        ...(closeLink ? { linkEditorOpen: false, linkInput: "" } : {}),
      });
    },

    SlashUpdated: ($, { slash }) =>
      slashEqual($.model.slash, slash)
        ? $.model
        : $.evolve({
            slash,
            slashIndex: 0,
          }),

    SlashNavPressed: ($, { key }) => {
      if (!$.model.slash.open) {
        return $.model;
      }
      const mode = $.props.mode ?? "plain";
      const items = filterSlashCommands(mode, $.model.slash.query);
      if (key === "escape" || items.length === 0) {
        return $.evolve({ slash: closedSlash, slashIndex: 0 });
      }
      if (key === "down") {
        return $.evolve({ slashIndex: ($.model.slashIndex + 1) % items.length });
      }
      if (key === "up") {
        return $.evolve({ slashIndex: ($.model.slashIndex - 1 + items.length) % items.length });
      }
      const picked = items[$.model.slashIndex] ?? items[0];
      if (picked === undefined) {
        return $.evolve({ slash: closedSlash, slashIndex: 0 });
      }
      const nextSeq = $.model.commandSeq + 1;
      const base = $.evolve({
        slash: closedSlash,
        slashIndex: 0,
        commandSeq: nextSeq,
        lastCommand: { seq: nextSeq, action: picked.id, fromSlash: true },
      });
      if (picked.id === "insertMedia" || picked.id === "attachFile") {
        return base.emit(
          RichEditorEvents.RequestedMedia({
            kind: picked.id === "insertMedia" ? "media" : "file",
          }),
        );
      }
      return base;
    },

    SlashPicked: ($, { action }) => {
      const nextSeq = $.model.commandSeq + 1;
      const base = $.evolve({
        slash: closedSlash,
        slashIndex: 0,
        commandSeq: nextSeq,
        lastCommand: { seq: nextSeq, action, fromSlash: true },
      });
      if (action === "insertMedia" || action === "attachFile") {
        return base.emit(
          RichEditorEvents.RequestedMedia({
            kind: action === "insertMedia" ? "media" : "file",
          }),
        );
      }
      return base;
    },

    ToolbarAction: ($, { action }) => {
      const nextSeq = $.model.commandSeq + 1;
      return $.evolve({
        commandSeq: nextSeq,
        lastCommand: { seq: nextSeq, action },
      });
    },

    OpenedLinkEditor: ($) =>
      $.evolve({
        linkEditorOpen: true,
        linkInput: $.model.formats.linkHref,
      }),

    ChangedLinkInput: ($, { value }) => $.evolve({ linkInput: value }),

    AppliedLink: ($) => {
      const normalized = normalizeLinkHref($.model.linkInput);
      if (normalized === null) {
        return $.evolve({ linkEditorOpen: false, linkInput: "" });
      }
      const nextSeq = $.model.commandSeq + 1;
      return $.evolve({
        linkEditorOpen: false,
        linkInput: "",
        commandSeq: nextSeq,
        lastCommand: { seq: nextSeq, action: "setLink", href: normalized },
      });
    },

    RemovedLink: ($) => {
      const nextSeq = $.model.commandSeq + 1;
      return $.evolve({
        linkEditorOpen: false,
        linkInput: "",
        commandSeq: nextSeq,
        lastCommand: { seq: nextSeq, action: "unsetLink" },
      });
    },

    ClosedLinkEditor: ($) => $.evolve({ linkEditorOpen: false, linkInput: "" }),

    SubmittedShortcut: ($) => $.emit(RichEditorEvents.Submitted()),

    FileDropped: ($, detail) => $.emit(RichEditorEvents.DroppedFile(detail)),

    ImageActionRequested: ($, { assetId, pos }) =>
      $.emit(RichEditorEvents.RequestedReplaceImage({ assetId, pos })),

    Noop: ($) => $.model,
  },
  view: (h, model) => {
    ensureTiptapElementRegistered();
    const mode: EditorMode = h.props.mode ?? "plain";
    const variant: EditorVariant = h.props.variant ?? "borderless";
    const isRich = mode === "rich";
    const describedBy = h.props.invalid ? (h.props.describedBy ?? "") : "";
    const fallbackValue = isRich
      ? articleBodyPlainText(decodeArticleBodyJson(h.props.value))
      : h.props.value;
    const slashItems = model.slash.open ? filterSlashCommands(mode, model.slash.query) : [];

    const formatButton = (
      action: Exclude<FormatAction, "focus" | "setLink" | "unsetLink">,
      label: string,
      glyph: typeof List,
      pressed: boolean | undefined,
      disabled: boolean,
    ) =>
      Button(h, {
        variant: pressed === true ? "pill-active" : "pill-ghost",
        size: "icon-xs",
        props: { disabled: h.props.disabled || !model.richMounted || disabled },
        onPress: RichEditorMsg.ToolbarAction({ action }),
      })
        .attrs({
          "aria-label": label,
          title: label,
          ...(pressed === undefined ? {} : { "aria-pressed": pressed ? "true" : "false" }),
        })
        .on("mousedown", RichEditorMsg.Noop(), { preventDefault: true })
        .children(icon(h, glyph, { class: "size-3.5" }));

    const minHeightClass =
      h.props.minHeightClass ?? (variant === "document" ? "min-h-[380px]" : "min-h-[120px]");

    const surfaceClasses = cn(
      "block w-full flex-1",
      minHeightClass,
      variant === "borderless" && "peal-tiptap-borderless",
      variant === "document" && "peal-tiptap-borderless peal-tiptap-document",
      model.richMounted ? "block" : "hidden",
    );

    const editorCanvas = h.div
      .class(
        cn(
          "relative flex flex-1 flex-col",
          variant === "framed" &&
            cn(
              "rounded-control bg-canvas overflow-hidden border transition-[border-color,box-shadow] duration-120",
              h.props.invalid
                ? "border-danger-text focus-within:border-danger-text focus-within:ring-danger/25 focus-within:ring-2"
                : "border-control focus-within:border-brand focus-within:ring-2 focus-within:ring-[var(--peal-focus-ring)]",
            ),
        ),
      )
      .children(
        h.props.showToolbar === true &&
          h.div
            .key("persistent-toolbar")
            .attrs({ role: "toolbar", "aria-label": t("composer.toolbar.label") })
            .class(
              "flex items-center justify-between gap-1 border-b-[0.5px] border-hairline px-2 py-1",
            )
            .children(
              h.div
                .class("flex flex-wrap items-center gap-0.5")
                .children(
                  ...(isRich
                    ? [
                        formatButton(
                          "heading2",
                          t("composer.toolbar.heading2"),
                          Heading2,
                          model.formats.heading2,
                          false,
                        ),
                        formatButton(
                          "heading3",
                          t("composer.toolbar.heading3"),
                          Heading3,
                          model.formats.heading3,
                          false,
                        ),
                        h.span.attr("aria-hidden", "true").class("mx-1 h-3.5 w-px bg-hairline"),
                        formatButton(
                          "bold",
                          t("composer.toolbar.bold"),
                          Bold,
                          model.formats.bold,
                          false,
                        ),
                        formatButton(
                          "italic",
                          t("composer.toolbar.italic"),
                          Italic,
                          model.formats.italic,
                          false,
                        ),
                        formatButton(
                          "strike",
                          t("composer.toolbar.strike"),
                          Strikethrough,
                          model.formats.strike,
                          false,
                        ),
                        formatButton(
                          "code",
                          t("composer.toolbar.code"),
                          Code,
                          model.formats.code,
                          false,
                        ),
                        h.span.attr("aria-hidden", "true").class("mx-1 h-3.5 w-px bg-hairline"),
                      ]
                    : []),
                  formatButton(
                    "bulletList",
                    t("composer.toolbar.bulletList"),
                    List,
                    model.formats.bulletList,
                    false,
                  ),
                  formatButton(
                    "orderedList",
                    t("composer.toolbar.orderedList"),
                    ListOrdered,
                    model.formats.orderedList,
                    false,
                  ),
                  ...(isRich
                    ? [
                        formatButton(
                          "blockquote",
                          t("composer.toolbar.blockquote"),
                          Quote,
                          model.formats.blockquote,
                          false,
                        ),
                        formatButton(
                          "codeBlock",
                          t("composer.toolbar.codeBlock"),
                          Code2,
                          model.formats.codeBlock,
                          false,
                        ),
                      ]
                    : []),
                  h.span.attr("aria-hidden", "true").class("mx-1 h-3.5 w-px bg-hairline"),
                  formatButton(
                    "undo",
                    t("composer.toolbar.undo"),
                    Undo2,
                    undefined,
                    !model.formats.canUndo,
                  ),
                  formatButton(
                    "redo",
                    t("composer.toolbar.redo"),
                    Redo2,
                    undefined,
                    !model.formats.canRedo,
                  ),
                ),
              !isRich &&
                h.span
                  .class("text-[11px] text-ink-tertiary tabular-nums")
                  .children(t("composer.charCount", { count: h.props.value.length })),
            ),

        PealTiptapSurface(h)
          .class(surfaceClasses)
          .mode(mode)
          .value(h.props.value)
          .disabled(h.props.disabled)
          .inputId(model.richMounted ? h.props.inputId : `${h.props.inputId}-rich`)
          .editorLabel(h.props.label ?? t("posts.composer.bodyLabel"))
          .placeholder(h.props.placeholder)
          .invalid(h.props.invalid)
          .describedBy(describedBy)
          .editorCommand(model.lastCommand)
          .mediaUrls(h.props.mediaUrls ?? {})
          .pendingImage(h.props.pendingImage ?? null)
          .pendingContent(h.props.pendingContent ?? null)
          .on("peal-ready", () => RichEditorMsg.RichReady())
          .on("peal-input", ({ value }) => RichEditorMsg.ValueChanged({ value }))
          .on("peal-formats", (formats) => RichEditorMsg.FormatsUpdated({ formats }))
          .on("peal-bubble", (bubble) => RichEditorMsg.BubbleUpdated({ bubble }))
          .on("peal-slash", (slash) => RichEditorMsg.SlashUpdated({ slash }))
          .on("peal-slash-nav", ({ key }) => RichEditorMsg.SlashNavPressed({ key }))
          .on("peal-submit", () => RichEditorMsg.SubmittedShortcut())
          .on("peal-file-dropped", (detail) => RichEditorMsg.FileDropped(detail))
          .on("peal-image-action", (detail) => RichEditorMsg.ImageActionRequested(detail)),

        // Floating selection formatting bubble toolbar
        model.richMounted &&
          model.bubble.open &&
          h.div
            .key("floating-bubble-toolbar")
            .attrs({ role: "toolbar", "aria-label": t("composer.toolbar.label") })
            .style({
              left: `${model.bubble.x}px`,
              top: `${model.bubble.y}px`,
            })
            .class(
              "fixed z-[80] flex h-9 items-center gap-0.5 rounded-full " +
                "border-[0.5px] border-overlay bg-surface-overlay px-1.5 shadow-popover",
            )
            .children(
              model.linkEditorOpen
                ? h.div
                    .key("bubble-link-editor")
                    .class("flex items-center gap-1 px-1")
                    .children(
                      Input(h, {
                        props: { value: model.linkInput },
                        onUpdate: ({ value }) => RichEditorMsg.ChangedLinkInput({ value }),
                        class: "h-6 w-[180px] border-0 bg-transparent px-1 text-xs shadow-none",
                      })
                        .attrs({
                          type: "url",
                          name: "editor-link-url",
                          placeholder: t("composer.toolbar.linkPlaceholder"),
                          "aria-label": t("composer.toolbar.link"),
                          autofocus: "",
                        })
                        .on(
                          "keydown",
                          (event) => {
                            if (event.key === "Enter") {
                              return RichEditorMsg.AppliedLink();
                            }
                            if (event.key === "Escape") {
                              return RichEditorMsg.ClosedLinkEditor();
                            }
                            return undefined;
                          },
                          { preventDefault: true },
                        ),
                      Button(h, {
                        variant: "pill-active",
                        size: "icon-xs",
                        onPress: RichEditorMsg.AppliedLink(),
                      })
                        .attr("aria-label", t("composer.toolbar.linkApply"))
                        .children(icon(h, Check, { class: "size-3" })),
                      model.formats.link &&
                        Button(h, {
                          variant: "pill-ghost",
                          size: "icon-xs",
                          onPress: RichEditorMsg.RemovedLink(),
                        })
                          .attr("aria-label", t("composer.toolbar.linkRemove"))
                          .children(icon(h, Unlink, { class: "size-3" })),
                    )
                : h.div
                    .key("bubble-format-buttons")
                    .class("flex items-center gap-0.5")
                    .children(
                      ...(isRich
                        ? [
                            formatButton(
                              "heading2",
                              t("composer.toolbar.heading2"),
                              Heading2,
                              model.formats.heading2,
                              false,
                            ),
                            formatButton(
                              "heading3",
                              t("composer.toolbar.heading3"),
                              Heading3,
                              model.formats.heading3,
                              false,
                            ),
                            h.span
                              .attr("aria-hidden", "true")
                              .class("mx-0.5 h-3.5 w-px bg-hairline"),
                            formatButton(
                              "bold",
                              t("composer.toolbar.bold"),
                              Bold,
                              model.formats.bold,
                              false,
                            ),
                            formatButton(
                              "italic",
                              t("composer.toolbar.italic"),
                              Italic,
                              model.formats.italic,
                              false,
                            ),
                            formatButton(
                              "strike",
                              t("composer.toolbar.strike"),
                              Strikethrough,
                              model.formats.strike,
                              false,
                            ),
                            formatButton(
                              "code",
                              t("composer.toolbar.code"),
                              Code,
                              model.formats.code,
                              false,
                            ),
                            Button(h, {
                              variant: model.formats.link ? "pill-active" : "pill-ghost",
                              size: "icon-xs",
                              onPress: RichEditorMsg.OpenedLinkEditor(),
                            })
                              .attrs({
                                "aria-label": t("composer.toolbar.link"),
                                title: t("composer.toolbar.link"),
                                "aria-pressed": model.formats.link ? "true" : "false",
                              })
                              .on("mousedown", RichEditorMsg.Noop(), { preventDefault: true })
                              .children(icon(h, Link2, { class: "size-3.5" })),
                            h.span
                              .attr("aria-hidden", "true")
                              .class("mx-0.5 h-3.5 w-px bg-hairline"),
                          ]
                        : []),
                      formatButton(
                        "bulletList",
                        t("composer.toolbar.bulletList"),
                        List,
                        model.formats.bulletList,
                        false,
                      ),
                      formatButton(
                        "orderedList",
                        t("composer.toolbar.orderedList"),
                        ListOrdered,
                        model.formats.orderedList,
                        false,
                      ),
                    ),
            ),

        // Floating `/` slash-command menu anchored at the caret
        model.richMounted &&
          model.slash.open &&
          h.div
            .key("slash-command-menu")
            .attrs({ role: "listbox", "aria-label": t("composer.slash.label") })
            .style({
              left: `${model.slash.x}px`,
              top: `${model.slash.y}px`,
            })
            .class(
              "fixed z-[80] flex max-h-[340px] w-[240px] flex-col overflow-y-auto " +
                "rounded-[10px] border-[0.5px] border-overlay bg-surface-overlay p-1 shadow-popover",
            )
            .children(
              ...(slashItems.length === 0
                ? [
                    h.div
                      .class("px-2.5 py-2 text-xs text-ink-tertiary")
                      .children(t("composer.slash.empty")),
                  ]
                : slashItems.flatMap(
                    (item, idx): ReadonlyArray<View.Content<typeof RichEditorMsg.Type>> => {
                      const active = idx === model.slashIndex;
                      const prev = idx > 0 ? slashItems[idx - 1] : undefined;
                      const needsDivider = prev !== undefined && prev.group !== item.group;
                      const row = h.button
                        .key(`slash-${item.id}`)
                        .attrs({
                          type: "button",
                          role: "option",
                          "aria-selected": active ? "true" : "false",
                        })
                        .class(
                          cn(
                            "flex h-8 w-full cursor-pointer items-center justify-between gap-2 " +
                              "rounded-control px-2.5 text-left text-[12.5px] transition-colors duration-100",
                            active
                              ? "bg-surface-overlay-control text-ink-primary"
                              : "text-ink-secondary hover:bg-surface-overlay-control hover:text-ink-primary",
                          ),
                        )
                        .on("mousedown", RichEditorMsg.SlashPicked({ action: item.id }), {
                          preventDefault: true,
                        })
                        .children(
                          h.span
                            .class("flex items-center gap-2")
                            .children(
                              icon(h, item.glyph, { class: "size-3.5 shrink-0 text-ink-tertiary" }),
                              h.span.children(t(item.labelKey)),
                            ),
                          item.hint !== "" &&
                            h.span
                              .class("font-mono text-[11px] text-ink-tertiary")
                              .children(item.hint),
                        );
                      return needsDivider
                        ? [
                            h.div
                              .key(`slash-div-${item.group}`)
                              .attr("aria-hidden", "true")
                              .class("my-1 border-t-[0.5px] border-hairline"),
                            row,
                          ]
                        : [row];
                    },
                  )),
            ),

        !model.richMounted &&
          Textarea(h, {
            variant: "embedded",
            value: fallbackValue,
            rows: variant === "document" ? 12 : 4,
            placeholder: h.props.placeholder,
            disabled: h.props.disabled,
            invalid: h.props.invalid,
            label: h.props.label ?? t("posts.composer.bodyLabel"),
            class: cn(
              variant !== "framed" && "border-0 bg-transparent px-0 text-[15px] leading-[24px]",
            ),
            onUpdate: ({ value }) => RichEditorMsg.FallbackTextChanged({ value }),
          }).attrs({
            id: h.props.inputId,
            name: h.props.inputId,
            autofocus: h.props.autofocus === true ? "" : undefined,
            "aria-describedby": describedBy !== "" ? describedBy : undefined,
          }),
      );

    return h.div.class("flex flex-1 flex-col gap-1.5").children(
      variant === "framed" &&
        h.props.label !== undefined &&
        h.label
          .attrs({ for: h.props.inputId })
          .class("text-xs font-medium text-ink-secondary")
          .on("click", RichEditorMsg.ToolbarAction({ action: "focus" }))
          .children(h.props.label),
      editorCanvas,
    );
  },
});
