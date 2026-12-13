import { Editor, type JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { List, ListOrdered, Redo2, Undo2 } from "lucide";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { Button } from "#ui/button";

const FormatActionSchema = Schema.Literals(["bulletList", "orderedList", "undo", "redo", "focus"]);
type FormatAction = typeof FormatActionSchema.Type;

const FormatStateSchema = Schema.Struct({
  bulletList: Schema.Boolean,
  orderedList: Schema.Boolean,
  canUndo: Schema.Boolean,
  canRedo: Schema.Boolean,
});
type FormatState = typeof FormatStateSchema.Type;

const EditorCommandSchema = Schema.NullOr(
  Schema.Struct({
    seq: Schema.Int,
    action: FormatActionSchema,
  }),
);
type EditorCommand = typeof EditorCommandSchema.Type;

const formatsEqual = (a: FormatState, b: FormatState): boolean =>
  a.bulletList === b.bulletList &&
  a.orderedList === b.orderedList &&
  a.canUndo === b.canUndo &&
  a.canRedo === b.canRedo;

const paragraphOfLines = (lines: ReadonlyArray<string>): JSONContent => {
  const content: Array<JSONContent> = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (line.length > 0) {
      content.push({ type: "text", text: line });
    }
    if (i < lines.length - 1) {
      content.push({ type: "hardBreak" });
    }
  }
  return content.length === 0 ? { type: "paragraph" } : { type: "paragraph", content };
};

interface ParsedListMarker {
  readonly kind: "bullet" | "ordered";
  readonly num: number;
  readonly text: string;
}

const parseListMarkerAtDepth = (line: string, depth: number): ParsedListMarker | null => {
  const indent = "  ".repeat(depth);
  if (!line.startsWith(indent)) {
    return null;
  }
  const rest = line.slice(indent.length);
  if (rest.startsWith("- ")) {
    return { kind: "bullet", num: 0, text: rest.slice(2) };
  }
  const ordered = /^([1-9]\d*)\. (.*)$/u.exec(rest);
  if (ordered !== null) {
    const num = Number(ordered[1]);
    if (Number.isSafeInteger(num)) {
      return { kind: "ordered", num, text: ordered[2] ?? "" };
    }
  }
  return null;
};

const parseListAtDepth = (
  lines: ReadonlyArray<string>,
  startIndex: number,
  depth: number,
): { readonly node: JSONContent; readonly nextIndex: number } | null => {
  const firstLine = lines[startIndex];
  if (firstLine === undefined) {
    return null;
  }
  const firstMarker = parseListMarkerAtDepth(firstLine, depth);
  if (firstMarker === null) {
    return null;
  }
  const kind = firstMarker.kind;
  const start = firstMarker.num;
  const items: Array<JSONContent> = [];
  let idx = startIndex;

  while (idx < lines.length) {
    const line = lines[idx];
    if (line === undefined) {
      break;
    }
    const marker = parseListMarkerAtDepth(line, depth);
    if (marker === null || marker.kind !== kind) {
      break;
    }
    if (kind === "ordered" && marker.num !== start + items.length) {
      break;
    }
    idx += 1;
    const itemContent: Array<JSONContent> = [paragraphOfLines([marker.text])];
    while (idx < lines.length) {
      const nextLine = lines[idx];
      if (nextLine === undefined || parseListMarkerAtDepth(nextLine, depth + 1) === null) {
        break;
      }
      const nested = parseListAtDepth(lines, idx, depth + 1);
      if (nested === null) {
        break;
      }
      itemContent.push(nested.node);
      idx = nested.nextIndex;
    }
    items.push({ type: "listItem", content: itemContent });
  }

  if (items.length === 0) {
    return null;
  }
  if (kind === "ordered" && depth === 0 && items.length === 1 && start !== 1) {
    return null;
  }
  const node: JSONContent =
    kind === "bullet"
      ? { type: "bulletList", content: items }
      : start === 1
        ? { type: "orderedList", content: items }
        : { type: "orderedList", attrs: { start }, content: items };
  return { node, nextIndex: idx };
};

/**
 * Converts plain text into a ProseMirror JSON document without raw HTML
 * parsing, losslessly preserving blank lines, line breaks (`\n`), bullet
 * lists (`- item`), ordered lists (`1. item` / custom starts), and nested lists.
 */
export const plainTextToTiptapDoc = (text: string): JSONContent => {
  if (text === "") {
    return { type: "doc", content: [{ type: "paragraph" }] };
  }
  const blocks: Array<JSONContent> = text.split("\n\n").map((block) => {
    if (block === "") {
      return { type: "paragraph" };
    }
    const lines = block.split("\n");
    const parsedList = parseListAtDepth(lines, 0, 0);
    if (parsedList !== null && parsedList.nextIndex === lines.length) {
      return parsedList.node;
    }
    return paragraphOfLines(lines);
  });
  return { type: "doc", content: blocks };
};

const extractInlineText = (node: JSONContent): string => {
  if (node.type === "text") {
    return node.text ?? "";
  }
  if (node.type === "hardBreak") {
    return "\n";
  }
  const children = node.content;
  if (children === undefined || children.length === 0) {
    return "";
  }
  return children.map(extractInlineText).join("");
};

const serializeList = (list: JSONContent, depth: number): string => {
  const indent = "  ".repeat(depth);
  const items = list.content ?? [];
  if (list.type === "bulletList") {
    return items.map((item) => serializeListItem(item, `${indent}- `, depth)).join("\n");
  }
  const start =
    typeof list.attrs?.["start"] === "number" && Number.isFinite(list.attrs["start"])
      ? Math.max(1, Math.trunc(list.attrs["start"]))
      : 1;
  return items
    .map((item, idx) => serializeListItem(item, `${indent}${start + idx}. `, depth))
    .join("\n");
};

const serializeListItem = (item: JSONContent, prefix: string, depth: number): string => {
  const children = item.content ?? [];
  if (children.length === 0) {
    return prefix;
  }
  const lines: Array<string> = [];
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i];
    if (child === undefined) {
      continue;
    }
    if (child.type === "bulletList" || child.type === "orderedList") {
      lines.push(serializeList(child, depth + 1));
    } else {
      const text = extractInlineText(child);
      lines.push(i === 0 ? `${prefix}${text}` : text);
    }
  }
  return lines.join("\n");
};

/**
 * Serializes a TipTap ProseMirror JSON document into clean plain text suitable
 * for social publishing: paragraphs separated by `\n\n`, bullet list items as
 * `- item` and ordered list items as `1. item` separated by single `\n`, with
 * nested lists indented by two spaces per depth level.
 */
export const tiptapDocToPlainText = (doc: JSONContent): string => {
  const blocks = doc.content;
  if (blocks === undefined || blocks.length === 0) {
    return "";
  }
  const parts: Array<string> = [];
  for (const block of blocks) {
    if (block.type === "bulletList" || block.type === "orderedList") {
      parts.push(serializeList(block, 0));
      continue;
    }
    parts.push(extractInlineText(block));
  }
  return parts.join("\n\n");
};

const extractPlainText = (editor: Editor): string => tiptapDocToPlainText(editor.getJSON());

const readFormatState = (editor: Editor): FormatState => ({
  bulletList: editor.isActive("bulletList"),
  orderedList: editor.isActive("orderedList"),
  canUndo: editor.can().undo(),
  canRedo: editor.can().redo(),
});

export const TIPTAP_ELEMENT_TAG = "peal-tiptap-editor";

let registered = false;

/**
 * Registers the `<peal-tiptap-editor>` custom element once in browser / DOM
 * environments. Isolated inside this dynamically imported module so `@tiptap`
 * and ProseMirror never enter the initial application bundle.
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
    #value = "";
    #disabled = false;
    #inputId = "quick-post-body";
    #editorLabel = t("posts.composer.bodyLabel");
    #placeholder = "";
    #invalid = false;
    #describedBy = "";
    #lastCommandSeq = 0;
    #syncingFromProp = false;
    #lastFormats: FormatState | null = null;

    get value(): string {
      return this.#value;
    }

    set value(next: string) {
      const normalized = typeof next === "string" ? next : "";
      this.#value = normalized;
      if (this.#editor !== null && extractPlainText(this.#editor) !== normalized) {
        this.#syncingFromProp = true;
        try {
          this.#editor.commands.setContent(plainTextToTiptapDoc(normalized), {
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
      switch (cmd.action) {
        case "bulletList":
          chain.toggleBulletList().run();
          break;
        case "orderedList":
          chain.toggleOrderedList().run();
          break;
        case "undo":
          chain.undo().run();
          break;
        case "redo":
          chain.redo().run();
          break;
      }
      this.#emitFormats(editor);
    }

    connectedCallback(): void {
      if (this.#editor !== null) {
        return;
      }
      const host = document.createElement("div");
      host.className = "peal-tiptap-surface";
      this.replaceChildren(host);
      try {
        const editor = new Editor({
          element: host,
          extensions: [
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
          content: plainTextToTiptapDoc(this.#value),
          editable: !this.#disabled,
          editorProps: {
            attributes: this.#computeAttributes(),
          },
          onUpdate: ({ editor: activeEditor }) => {
            if (this.#syncingFromProp) {
              return;
            }
            const nextText = extractPlainText(activeEditor);
            this.#value = nextText;
            this.dispatchEvent(
              new CustomEvent("peal-input", {
                detail: { value: nextText },
                bubbles: false,
              }),
            );
            this.#emitFormats(activeEditor);
          },
          onSelectionUpdate: ({ editor: activeEditor }) => {
            if (!this.#syncingFromProp) {
              this.#emitFormats(activeEditor);
            }
          },
          onTransaction: ({ editor: activeEditor }) => {
            if (!this.#syncingFromProp) {
              this.#emitFormats(activeEditor);
            }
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

    disconnectedCallback(): void {
      this.#editor?.destroy();
      this.#editor = null;
      this.#lastFormats = null;
      this.replaceChildren();
    }

    #computeAttributes(): Record<string, string> {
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
      const next = readFormatState(editor);
      if (this.#lastFormats !== null && formatsEqual(this.#lastFormats, next)) {
        return;
      }
      this.#lastFormats = next;
      this.dispatchEvent(
        new CustomEvent("peal-formats", {
          detail: next,
          bubbles: false,
        }),
      );
    }
  }

  globalThis.customElements.define(TIPTAP_ELEMENT_TAG, PealTiptapEditorElement);
  registered = true;
  return true;
};

export const PealTiptapSurface = Html.customElement({
  tag: TIPTAP_ELEMENT_TAG,
  properties: {
    value: Schema.String,
    disabled: Schema.Boolean,
    inputId: Schema.String,
    editorLabel: Schema.String,
    placeholder: Schema.String,
    invalid: Schema.Boolean,
    describedBy: Schema.String,
    editorCommand: EditorCommandSchema,
  },
  events: {
    "peal-ready": Schema.Struct({}),
    "peal-input": Schema.Struct({ value: Schema.String }),
    "peal-formats": FormatStateSchema,
  },
});

const RichComposerProps = Schema.Struct({
  inputId: Schema.String,
  label: Schema.optionalKey(Schema.String),
  value: Schema.String,
  placeholder: Schema.String,
  disabled: Schema.Boolean,
  invalid: Schema.Boolean,
  autofocus: Schema.optionalKey(Schema.Boolean),
  describedBy: Schema.optionalKey(Schema.String),
});

const RichComposerModel = Schema.Struct({
  richMounted: Schema.Boolean,
  formats: FormatStateSchema,
  commandSeq: Schema.Int,
  lastAction: Schema.NullOr(FormatActionSchema),
});

const RichComposerMsg = UiSchema.TaggedEnum({
  RichReady: {},
  TextChanged: { value: Schema.String },
  FormatsUpdated: { formats: FormatStateSchema },
  ToolbarAction: { action: FormatActionSchema },
});

const RichComposerEvents = UiSchema.TaggedEnum({
  Changed: { value: Schema.String },
});

const initialFormats: FormatState = {
  bulletList: false,
  orderedList: false,
  canUndo: false,
  canRedo: false,
};

/**
 * Lazy-loaded TipTap rich-text composer mounted inside `QuickPostDialog` via
 * `Component.lazy`. In real browsers `<peal-tiptap-editor>` upgrades to a live
 * ProseMirror/TipTap instance with plain-text-safe list/history formatting;
 * in headless/SSR hosts it seamlessly serves the accessible `<textarea>` with
 * zero duplicate IDs.
 */
export const RichComposerEditor = Html.component({
  name: "RichComposerEditor",
  restore: false,
  props: RichComposerProps,
  model: RichComposerModel,
  message: RichComposerMsg,
  events: RichComposerEvents,
}).make({
  init: () => {
    ensureTiptapElementRegistered();
    return {
      richMounted: false,
      formats: initialFormats,
      commandSeq: 0,
      lastAction: null,
    };
  },
  update: {
    RichReady: ($) =>
      $.props.autofocus === true && !$.props.disabled
        ? $.evolve({
            richMounted: true,
            commandSeq: (seq) => seq + 1,
            lastAction: "focus",
          })
        : $.evolve({ richMounted: true }),
    TextChanged: ($, { value }) => $.emit(RichComposerEvents.Changed({ value })),
    FormatsUpdated: ($, { formats }) =>
      formatsEqual($.model.formats, formats) ? $.model : $.evolve({ formats }),
    ToolbarAction: ($, { action }) =>
      $.evolve({
        commandSeq: (seq) => seq + 1,
        lastAction: action,
      }),
  },
  view: (h, model) => {
    ensureTiptapElementRegistered();
    const describedBy = h.props.invalid ? (h.props.describedBy ?? "") : "";
    const editorCommand: EditorCommand =
      model.commandSeq > 0 && model.lastAction !== null
        ? { seq: model.commandSeq, action: model.lastAction }
        : null;

    const toolbarButton = (
      action: Exclude<FormatAction, "focus">,
      label: string,
      glyph: typeof List,
      pressed: boolean | undefined,
      disabled: boolean,
    ) =>
      Button(h, {
        variant: pressed === true ? "pill-active" : "pill-ghost",
        size: "icon-xs",
        props: { disabled: h.props.disabled || !model.richMounted || disabled },
        onPress: RichComposerMsg.ToolbarAction({ action }),
      })
        .attrs({
          "aria-label": label,
          title: label,
          ...(pressed === undefined ? {} : { "aria-pressed": pressed ? "true" : "false" }),
        })
        .children(icon(h, glyph, { class: "size-3.5" }));

    return h.div.class("flex flex-col gap-1.5").children(
      h.props.label === undefined
        ? undefined
        : h.label
            .attrs({ for: h.props.inputId })
            .class("text-xs font-medium text-ink-secondary")
            .on("click", RichComposerMsg.ToolbarAction({ action: "focus" }))
            .children(h.props.label),
      h.div
        .class(
          cn(
            "overflow-hidden rounded-control border bg-canvas transition-[border-color,box-shadow] duration-120",
            h.props.invalid
              ? "border-danger-text focus-within:border-danger-text focus-within:ring-2 focus-within:ring-danger/25"
              : "border-control focus-within:border-brand focus-within:ring-2 focus-within:ring-[var(--peal-focus-ring)]",
          ),
        )
        .children(
          h.div
            .attrs({ role: "toolbar", "aria-label": t("composer.toolbar.label") })
            .class(
              "flex items-center justify-between gap-1 border-b-[0.5px] border-hairline px-2 py-1",
            )
            .children(
              h.div
                .class("flex items-center gap-0.5")
                .children(
                  toolbarButton(
                    "bulletList",
                    t("composer.toolbar.bulletList"),
                    List,
                    model.formats.bulletList,
                    false,
                  ),
                  toolbarButton(
                    "orderedList",
                    t("composer.toolbar.orderedList"),
                    ListOrdered,
                    model.formats.orderedList,
                    false,
                  ),
                  h.span.attr("aria-hidden", "true").class("mx-1 h-3.5 w-px bg-hairline"),
                  toolbarButton(
                    "undo",
                    t("composer.toolbar.undo"),
                    Undo2,
                    undefined,
                    !model.formats.canUndo,
                  ),
                  toolbarButton(
                    "redo",
                    t("composer.toolbar.redo"),
                    Redo2,
                    undefined,
                    !model.formats.canRedo,
                  ),
                ),
              h.span
                .class("text-[11px] text-ink-tertiary tabular-nums")
                .children(t("composer.charCount", { count: h.props.value.length })),
            ),
          PealTiptapSurface(h)
            .class(model.richMounted ? "block min-h-[112px] w-full" : "hidden")
            .value(h.props.value)
            .disabled(h.props.disabled)
            .inputId(model.richMounted ? h.props.inputId : `${h.props.inputId}-rich`)
            .editorLabel(h.props.label ?? t("posts.composer.bodyLabel"))
            .placeholder(h.props.placeholder)
            .invalid(h.props.invalid)
            .describedBy(describedBy)
            .editorCommand(editorCommand)
            .on("peal-ready", () => RichComposerMsg.RichReady())
            .on("peal-input", ({ value }) => RichComposerMsg.TextChanged({ value }))
            .on("peal-formats", (formats) => RichComposerMsg.FormatsUpdated({ formats })),
          model.richMounted
            ? undefined
            : h.textarea
                .attrs({
                  id: h.props.inputId,
                  rows: "4",
                  placeholder: h.props.placeholder,
                  autofocus: h.props.autofocus === true ? "" : undefined,
                  disabled: h.props.disabled ? "" : undefined,
                  "aria-invalid": h.props.invalid ? "true" : undefined,
                  "aria-describedby": describedBy !== "" ? describedBy : undefined,
                })
                .props({ value: h.props.value })
                .class(
                  "block min-h-[112px] w-full resize-y border-0 bg-transparent px-2.5 py-2 " +
                    "text-[13px] leading-relaxed text-ink-primary placeholder:text-ink-tertiary " +
                    "outline-none disabled:cursor-not-allowed disabled:opacity-50",
                )
                .on("input", (event) => RichComposerMsg.TextChanged({ value: event.value })),
        ),
    );
  },
});
