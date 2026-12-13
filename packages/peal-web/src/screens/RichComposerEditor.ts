import { Editor, type JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Bold, Italic, List, ListOrdered, Redo2, Undo2 } from "lucide";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { Button } from "#ui/button";

const FormatActionSchema = Schema.Literals([
  "bold",
  "italic",
  "bulletList",
  "orderedList",
  "undo",
  "redo",
]);
type FormatAction = typeof FormatActionSchema.Type;

const FormatStateSchema = Schema.Struct({
  bold: Schema.Boolean,
  italic: Schema.Boolean,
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

/**
 * Converts plain text into a ProseMirror JSON document without raw HTML
 * parsing, preserving paragraph breaks (`\n\n`) and line breaks (`\n`).
 */
export const plainTextToTiptapDoc = (text: string): JSONContent => {
  if (text === "") {
    return { type: "doc", content: [{ type: "paragraph" }] };
  }
  const paragraphs = text.split(/\n{2,}/u).map((para) => {
    const lines = para.split("\n");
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
  });
  return { type: "doc", content: paragraphs };
};

const extractPlainText = (editor: Editor): string => editor.getText({ blockSeparator: "\n\n" });

const readFormatState = (editor: Editor): FormatState => ({
  bold: editor.isActive("bold"),
  italic: editor.isActive("italic"),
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
    #placeholder = "";
    #invalid = false;
    #describedBy = "";
    #lastCommandSeq = 0;
    #syncingFromProp = false;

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
      const chain = editor.chain().focus();
      switch (cmd.action) {
        case "bold":
          chain.toggleBold().run();
          break;
        case "italic":
          chain.toggleItalic().run();
          break;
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
          extensions: [StarterKit],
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
            this.#emitFormats(activeEditor);
          },
          onTransaction: ({ editor: activeEditor }) => {
            this.#emitFormats(activeEditor);
          },
        });
        this.#editor = editor;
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
      this.replaceChildren();
    }

    #computeAttributes(): Record<string, string> {
      return {
        id: this.#inputId,
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": t("posts.composer.bodyLabel"),
        "aria-placeholder": this.#placeholder,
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
      dom.setAttribute("aria-label", t("posts.composer.bodyLabel"));
      dom.setAttribute("aria-placeholder", this.#placeholder);
      dom.setAttribute("data-placeholder", this.#placeholder);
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
      this.dispatchEvent(
        new CustomEvent("peal-formats", {
          detail: readFormatState(editor),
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
  value: Schema.String,
  placeholder: Schema.String,
  disabled: Schema.Boolean,
  invalid: Schema.Boolean,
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
  bold: false,
  italic: false,
  bulletList: false,
  orderedList: false,
  canUndo: false,
  canRedo: false,
};

/**
 * Lazy-loaded TipTap rich-text composer mounted inside `QuickPostDialog` via
 * `Component.lazy`. In real browsers `<peal-tiptap-editor>` upgrades to a live
 * ProseMirror/TipTap instance with formatting toolbar; in headless/SSR hosts
 * it seamlessly serves the accessible `<textarea>` with zero duplicate IDs.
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
    RichReady: ($) => $.evolve({ richMounted: true }),
    TextChanged: ($, { value }) => $.emit(RichComposerEvents.Changed({ value })),
    FormatsUpdated: ($, { formats }) => $.evolve({ formats }),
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
      action: FormatAction,
      label: string,
      glyph: typeof Bold,
      pressed: boolean | undefined,
      disabled: boolean,
    ) =>
      Button(h, {
        variant: pressed === true ? "pill-active" : "pill-ghost",
        size: "icon-xs",
        props: { disabled: h.props.disabled || disabled },
        onPress: RichComposerMsg.ToolbarAction({ action }),
      })
        .attrs({
          "aria-label": label,
          title: label,
          ...(pressed === undefined ? {} : { "aria-pressed": pressed ? "true" : "false" }),
        })
        .children(icon(h, glyph, { class: "size-3.5" }));

    return h.div
      .class(
        cn(
          "overflow-hidden rounded-control border bg-canvas transition-[border-color,box-shadow] duration-120",
          h.props.invalid
            ? "border-danger-text"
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
                toolbarButton("bold", t("composer.toolbar.bold"), Bold, model.formats.bold, false),
                toolbarButton(
                  "italic",
                  t("composer.toolbar.italic"),
                  Italic,
                  model.formats.italic,
                  false,
                ),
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
      );
  },
});
