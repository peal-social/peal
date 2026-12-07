import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Schema } from "effect";
import { Html } from "effect/ui/html";
import { getResolvedTheme, subscribeTheme } from "peal-ui/lib/theme";
import QRCode from "qrcode";

// ---------------------------------------------------------------------------
// <peal-support> custom element binding (peal-ui/lib/support)
// ---------------------------------------------------------------------------

export const PealSupport = Html.customElement({
  events: {},
  properties: {},
  tag: "peal-support",
});

// ---------------------------------------------------------------------------
// QR Code SVG (replaces qrcode.react with zero React)
// ---------------------------------------------------------------------------

export const qrCodeSvg = <Msg>(h: Html.H<Msg>, value: string, size = 180, className?: string) => {
  if (value.trim() === "") {
    return null;
  }

  const qr = QRCode.create(value, { errorCorrectionLevel: "M" });
  const count = qr.modules.size;
  const cells: string[] = [];

  for (let r = 0; r < count; r += 1) {
    for (let c = 0; c < count; c += 1) {
      if (qr.modules.get(r, c)) {
        cells.push(`M${String(c)},${String(r)}h1v1h-1z`);
      }
    }
  }

  return h.svg
    .class(Html.classNames("rounded-lg bg-white p-2", className))
    .attrs({
      "aria-label": "QR code",
      height: String(size),
      role: "img",
      viewBox: `0 0 ${String(count)} ${String(count)}`,
      width: String(size),
    })
    .children(h.path.attrs({ d: cells.join(""), fill: "#000000" }));
};

// ---------------------------------------------------------------------------
// Tiptap Rich Text Editor via custom element (<peal-tiptap>)
// ---------------------------------------------------------------------------

export const PealTiptap = Html.customElement({
  events: {
    "content-change": Schema.Struct({ html: Schema.String }),
  },
  properties: {
    editable: Schema.Boolean,
    initialHtml: Schema.String,
  },
  tag: "peal-tiptap",
});

export const registerTiptapElement = (): void => {
  if (
    globalThis.customElements === undefined ||
    globalThis.customElements.get("peal-tiptap") !== undefined
  ) {
    return;
  }

  class PealTiptapElement extends HTMLElement {
    #editor: Editor | null = null;
    #initialHtml = "";
    #editable = true;

    get initialHtml(): string {
      return this.#initialHtml;
    }

    set initialHtml(value: string) {
      this.#initialHtml = value;

      if (this.#editor && this.#editor.getHTML() !== value) {
        this.#editor.commands.setContent(value, { emitUpdate: false });
      }
    }

    get editable(): boolean {
      return this.#editable;
    }

    set editable(value: boolean) {
      this.#editable = value;
      this.#editor?.setEditable(value);
    }

    connectedCallback(): void {
      if (this.#editor !== null) {
        return;
      }

      const host = document.createElement("div");

      host.className =
        "prose prose-sm min-h-48 max-w-none rounded-lg border border-input bg-background px-3 py-2 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50";
      this.replaceChildren(host);

      this.#editor = new Editor({
        content: this.#initialHtml,
        editable: this.#editable,
        editorProps: {
          attributes: {
            "aria-label": this.getAttribute("aria-label") ?? "Body",
            "aria-multiline": "true",
            role: "textbox",
          },
        },
        element: host,
        extensions: [StarterKit],
        onUpdate: ({ editor }) => {
          this.dispatchEvent(
            new CustomEvent("content-change", {
              bubbles: true,
              detail: { html: editor.getHTML() },
            }),
          );
        },
      });
    }

    disconnectedCallback(): void {
      this.#editor?.destroy();
      this.#editor = null;
    }
  }

  globalThis.customElements.define("peal-tiptap", PealTiptapElement);
};

// ---------------------------------------------------------------------------
// Cloudflare Turnstile via custom element (<peal-turnstile>)
// ---------------------------------------------------------------------------

export const PealTurnstile = Html.customElement({
  events: {
    "turnstile-token": Schema.Struct({ token: Schema.String }),
  },
  properties: {
    siteKey: Schema.String,
  },
  tag: "peal-turnstile",
});

export const registerTurnstileElement = (): void => {
  if (
    globalThis.customElements === undefined ||
    globalThis.customElements.get("peal-turnstile") !== undefined
  ) {
    return;
  }

  class PealTurnstileElement extends HTMLElement {
    #siteKey = "";
    #widgetId: string | null = null;
    #unsubscribeTheme: (() => void) | null = null;

    get siteKey(): string {
      return this.#siteKey;
    }

    set siteKey(value: string) {
      this.#siteKey = value;
      this.#mount();
    }

    connectedCallback(): void {
      this.#mount();
      this.#unsubscribeTheme ??= subscribeTheme(() => {
        if (this.#widgetId !== null) {
          this.#teardown();
          this.#mount();
        }
      });
    }

    #teardown(): void {
      if (this.#widgetId !== null) {
        const { turnstile } = globalThis as unknown as {
          turnstile?: { remove: (id: string) => void };
        };

        turnstile?.remove(this.#widgetId);
        this.#widgetId = null;
      }
    }

    #mount(): void {
      if (!this.isConnected || this.#siteKey === "" || this.#widgetId !== null) {
        return;
      }

      const render = () => {
        const { turnstile } = globalThis as unknown as {
          turnstile?: {
            remove: (id: string) => void;
            render: (
              el: HTMLElement,
              opts: {
                callback: (token: string) => void;
                "expired-callback": () => void;
                sitekey: string;
                theme: "dark" | "light";
              },
            ) => string;
          };
        };

        if (!turnstile || this.#widgetId !== null) {
          return;
        }

        this.#widgetId = turnstile.render(this, {
          callback: (token: string) => {
            this.dispatchEvent(
              new CustomEvent("turnstile-token", {
                bubbles: true,
                detail: { token },
              }),
            );
          },
          "expired-callback": () => {
            this.dispatchEvent(
              new CustomEvent("turnstile-token", {
                bubbles: true,
                detail: { token: "" },
              }),
            );
          },
          sitekey: this.#siteKey,
          theme: getResolvedTheme(),
        });
      };

      const existing = document.querySelector('script[src*="challenges.cloudflare.com/turnstile"]');

      if (existing !== null) {
        render();

        return;
      }

      const script = document.createElement("script");

      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.defer = true;
      script.addEventListener("load", render, { once: true });
      document.head.append(script);
    }

    disconnectedCallback(): void {
      this.#unsubscribeTheme?.();
      this.#unsubscribeTheme = null;
      this.#teardown();
    }
  }

  globalThis.customElements.define("peal-turnstile", PealTurnstileElement);
};
