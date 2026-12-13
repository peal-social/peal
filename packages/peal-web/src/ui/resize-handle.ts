import * as Schema from "effect/Schema";
import { Html } from "effect/ui/html";
import { cn } from "#lib/cn";

export const RESIZE_HANDLE_TAG = "peal-resize-handle";

interface ResettableResizeHandle extends HTMLElement {
  readonly cssVar?: string;
  readonly storageKey?: string;
  resetToDefault?: (width?: number) => void;
}

/**
 * Resets a resizable pane CSS variable and persisted storage width back to its
 * default, syncing any mounted `<peal-resize-handle>` instance for that pane.
 */
export const resetResizeHandle = (
  cssVar: string,
  storageKey: string,
  defaultWidth: number,
): void => {
  if (typeof globalThis.document === "undefined") {
    return;
  }
  const rounded = Math.round(defaultWidth);
  let synced = false;
  for (const el of globalThis.document.querySelectorAll(RESIZE_HANDLE_TAG)) {
    const handle = el as ResettableResizeHandle;
    if (handle.cssVar === cssVar && (storageKey === "" || handle.storageKey === storageKey)) {
      handle.resetToDefault?.(rounded);
      synced = true;
    }
  }
  if (!synced) {
    globalThis.document.documentElement.style.setProperty(cssVar, `${rounded}px`);
    writeStoredWidth(storageKey, rounded);
  }
};

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, Math.round(value)));

const readStoredWidth = (key: string, min: number, max: number, fallback: number): number => {
  if (key === "" || typeof globalThis.localStorage === "undefined") {
    return fallback;
  }
  try {
    const raw = globalThis.localStorage.getItem(key);
    if (raw === null) {
      return fallback;
    }
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clamp(parsed, min, max) : fallback;
  } catch {
    return fallback;
  }
};

const writeStoredWidth = (key: string, width: number): void => {
  if (key === "" || typeof globalThis.localStorage === "undefined") {
    return;
  }
  try {
    globalThis.localStorage.setItem(key, String(width));
  } catch {
    // Ignore storage quota or private-browsing rejections.
  }
};

/**
 * Registers `<peal-resize-handle>` once in browser DOM hosts.
 * Updates a root CSS variable directly during pointer drag for 60fps resizing
 * with zero Effect UI re-renders, plus keyboard arrow / Home / End / double-click reset.
 */
export const ensureResizeHandleRegistered = (): boolean => {
  if (
    typeof globalThis.customElements === "undefined" ||
    typeof globalThis.HTMLElement === "undefined"
  ) {
    return false;
  }
  if (globalThis.customElements.get(RESIZE_HANDLE_TAG) !== undefined) {
    return true;
  }

  class PealResizeHandleElement extends globalThis.HTMLElement {
    #cssVar = "";
    #storageKey = "";
    #minWidth = 180;
    #maxWidth = 420;
    #defaultWidth = 244;
    #collapseThreshold = 0;
    #growDirection: "right" | "left" = "right";
    #currentWidth = 244;
    #userAdjusted = false;
    #syncedKey: string | null = null;
    #dragging = false;
    #activePointerId: number | null = null;
    #dragStartX = 0;
    #dragStartWidth = 244;
    #windowListenersBound = false;

    get cssVar(): string {
      return this.#cssVar;
    }

    set cssVar(next: string) {
      const normalized = next ?? "";
      if (normalized === this.#cssVar) {
        return;
      }
      this.#cssVar = normalized;
      this.#userAdjusted = false;
      this.#syncedKey = null;
      this.#syncFromStorage(true);
    }

    get storageKey(): string {
      return this.#storageKey;
    }

    set storageKey(next: string) {
      const normalized = next ?? "";
      if (normalized === this.#storageKey) {
        return;
      }
      this.#storageKey = normalized;
      this.#userAdjusted = false;
      this.#syncedKey = null;
      this.#syncFromStorage(true);
    }

    get minWidth(): number {
      return this.#minWidth;
    }

    set minWidth(next: number) {
      if (!Number.isFinite(next) || next === this.#minWidth) {
        return;
      }
      this.#minWidth = next;
      this.setAttribute("aria-valuemin", String(next));
      this.#reconcileBounds();
    }

    get maxWidth(): number {
      return this.#maxWidth;
    }

    set maxWidth(next: number) {
      if (!Number.isFinite(next) || next === this.#maxWidth) {
        return;
      }
      this.#maxWidth = next;
      this.setAttribute("aria-valuemax", String(next));
      this.#reconcileBounds();
    }

    get defaultWidth(): number {
      return this.#defaultWidth;
    }

    set defaultWidth(next: number) {
      if (!Number.isFinite(next) || next === this.#defaultWidth) {
        return;
      }
      this.#defaultWidth = next;
      if (!this.#userAdjusted) {
        this.#syncFromStorage(true);
      }
    }

    get collapseThreshold(): number {
      return this.#collapseThreshold;
    }

    set collapseThreshold(next: number) {
      this.#collapseThreshold = Number.isFinite(next) && next > 0 ? next : 0;
    }

    get growDirection(): "right" | "left" {
      return this.#growDirection;
    }

    set growDirection(next: "right" | "left") {
      this.#growDirection = next === "left" ? "left" : "right";
    }

    connectedCallback(): void {
      this.setAttribute("role", "separator");
      this.setAttribute("aria-orientation", "vertical");
      if (!this.hasAttribute("tabindex")) {
        this.setAttribute("tabindex", "0");
      }
      this.setAttribute("aria-valuemin", String(this.#minWidth));
      this.setAttribute("aria-valuemax", String(this.#maxWidth));
      this.#syncFromStorage(false);

      this.addEventListener("pointerdown", this.#onPointerDown);
      this.addEventListener("pointermove", this.#onPointerMove);
      this.addEventListener("pointerup", this.#onPointerUp);
      this.addEventListener("pointercancel", this.#onPointerCancel);
      this.addEventListener("lostpointercapture", this.#onLostPointerCapture);
      this.addEventListener("dblclick", this.#onDoubleClick);
      this.addEventListener("keydown", this.#onKeyDown);
    }

    disconnectedCallback(): void {
      this.#finishDrag(false);
      this.removeEventListener("pointerdown", this.#onPointerDown);
      this.removeEventListener("pointermove", this.#onPointerMove);
      this.removeEventListener("pointerup", this.#onPointerUp);
      this.removeEventListener("pointercancel", this.#onPointerCancel);
      this.removeEventListener("lostpointercapture", this.#onLostPointerCapture);
      this.removeEventListener("dblclick", this.#onDoubleClick);
      this.removeEventListener("keydown", this.#onKeyDown);
    }

    #rootElement(): HTMLElement | null {
      return this.ownerDocument?.documentElement ?? null;
    }

    #reconcileBounds(): void {
      if (!this.isConnected || this.#cssVar === "" || this.#dragging) {
        return;
      }
      if (!this.#userAdjusted) {
        this.#syncFromStorage(true);
        return;
      }
      this.#applyWidth(this.#currentWidth, false);
    }

    #syncFromStorage(force: boolean): void {
      if (!this.isConnected || this.#cssVar === "" || this.#dragging) {
        return;
      }
      const syncId = `${this.#cssVar}|${this.#storageKey}`;
      if (!force && this.#userAdjusted && this.#syncedKey === syncId) {
        this.#applyWidth(this.#currentWidth, false);
        return;
      }
      this.#syncedKey = syncId;
      const resolved = readStoredWidth(
        this.#storageKey,
        this.#minWidth,
        this.#maxWidth,
        this.#defaultWidth,
      );
      this.#applyWidth(resolved, false);
    }

    #applyWidth(width: number, persist: boolean): void {
      if (!this.isConnected || this.#cssVar === "") {
        return;
      }
      const clamped = clamp(width, this.#minWidth, this.#maxWidth);
      this.#currentWidth = clamped;
      this.setAttribute("aria-valuenow", String(clamped));
      const root = this.#rootElement();
      if (root !== null) {
        root.style.setProperty(this.#cssVar, `${clamped}px`);
      }
      if (persist) {
        writeStoredWidth(this.#storageKey, clamped);
      }
    }

    #bindWindowDragListeners(): void {
      const win = this.ownerDocument?.defaultView;
      if (win === null || win === undefined || this.#windowListenersBound) {
        return;
      }
      this.#windowListenersBound = true;
      win.addEventListener("pointermove", this.#onWindowPointerMove);
      win.addEventListener("pointerup", this.#onWindowPointerUp);
      win.addEventListener("pointercancel", this.#onWindowPointerCancel);
    }

    #unbindWindowDragListeners(): void {
      const win = this.ownerDocument?.defaultView;
      if (!this.#windowListenersBound) {
        return;
      }
      this.#windowListenersBound = false;
      if (win !== null && win !== undefined) {
        win.removeEventListener("pointermove", this.#onWindowPointerMove);
        win.removeEventListener("pointerup", this.#onWindowPointerUp);
        win.removeEventListener("pointercancel", this.#onWindowPointerCancel);
      }
    }

    #onPointerDown = (event: PointerEvent): void => {
      if (this.#dragging || event.button !== 0 || this.#cssVar === "") {
        return;
      }
      event.preventDefault();
      this.#dragging = true;
      this.#activePointerId = event.pointerId;
      this.#dragStartX = event.clientX;
      this.#dragStartWidth = this.#currentWidth;
      this.setAttribute("data-dragging", "true");
      this.#rootElement()?.setAttribute("data-resizing", "true");
      let captured = false;
      try {
        this.setPointerCapture(event.pointerId);
        captured = true;
      } catch {
        // Synthetic or restricted pointer environments may reject pointer capture.
      }
      if (!captured) {
        this.#bindWindowDragListeners();
      }
    };

    #handleDragMove(event: PointerEvent): void {
      if (!this.#dragging || event.pointerId !== this.#activePointerId) {
        return;
      }
      const delta = event.clientX - this.#dragStartX;
      const nextWidth =
        this.#growDirection === "right"
          ? this.#dragStartWidth + delta
          : this.#dragStartWidth - delta;
      if (this.#collapseThreshold > 0 && nextWidth <= this.#collapseThreshold) {
        // Restore the pre-drag width so re-expanding returns to a comfortable size.
        this.#applyWidth(this.#dragStartWidth, true);
        this.#finishDrag(false);
        const CustomEventCtor =
          this.ownerDocument?.defaultView?.CustomEvent ?? globalThis.CustomEvent;
        if (typeof CustomEventCtor === "function") {
          this.dispatchEvent(new CustomEventCtor("peal-collapse", { detail: {} }));
        }
        return;
      }
      this.#userAdjusted = true;
      this.#applyWidth(nextWidth, false);
    }

    #onPointerMove = (event: PointerEvent): void => {
      this.#handleDragMove(event);
    };

    #onWindowPointerMove = (event: PointerEvent): void => {
      this.#handleDragMove(event);
    };

    #onPointerUp = (event: PointerEvent): void => {
      if (!this.#dragging || event.pointerId !== this.#activePointerId) {
        return;
      }
      this.#finishDrag(true);
    };

    #onWindowPointerUp = (event: PointerEvent): void => {
      if (!this.#dragging || event.pointerId !== this.#activePointerId) {
        return;
      }
      this.#finishDrag(true);
    };

    #onPointerCancel = (event: PointerEvent): void => {
      if (!this.#dragging || event.pointerId !== this.#activePointerId) {
        return;
      }
      this.#applyWidth(this.#dragStartWidth, false);
      this.#finishDrag(false);
    };

    #onWindowPointerCancel = (event: PointerEvent): void => {
      if (!this.#dragging || event.pointerId !== this.#activePointerId) {
        return;
      }
      this.#applyWidth(this.#dragStartWidth, false);
      this.#finishDrag(false);
    };

    #onLostPointerCapture = (event: PointerEvent): void => {
      if (!this.#dragging || event.pointerId !== this.#activePointerId) {
        return;
      }
      this.#finishDrag(true);
    };

    #finishDrag(persist: boolean): void {
      if (!this.#dragging) {
        return;
      }
      this.#dragging = false;
      const pointerId = this.#activePointerId;
      this.#activePointerId = null;
      this.#unbindWindowDragListeners();
      this.removeAttribute("data-dragging");
      this.#rootElement()?.removeAttribute("data-resizing");
      if (pointerId !== null) {
        try {
          if (this.hasPointerCapture(pointerId)) {
            this.releasePointerCapture(pointerId);
          }
        } catch {
          // Pointer capture already released.
        }
      }
      if (persist) {
        writeStoredWidth(this.#storageKey, this.#currentWidth);
      }
    }

    resetToDefault(width?: number): void {
      this.#finishDrag(false);
      this.#userAdjusted = true;
      const target = width !== undefined && Number.isFinite(width) ? width : this.#defaultWidth;
      this.#applyWidth(target, true);
    }

    #onDoubleClick = (): void => {
      this.resetToDefault();
    };

    #onKeyDown = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      const step = event.shiftKey ? 48 : 16;
      const sign = this.#growDirection === "right" ? 1 : -1;
      if (event.key === "ArrowRight") {
        event.preventDefault();
        this.#userAdjusted = true;
        this.#applyWidth(this.#currentWidth + step * sign, true);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        this.#userAdjusted = true;
        this.#applyWidth(this.#currentWidth - step * sign, true);
      } else if (event.key === "Home") {
        event.preventDefault();
        this.#userAdjusted = true;
        this.#applyWidth(this.#minWidth, true);
      } else if (event.key === "End") {
        event.preventDefault();
        this.#userAdjusted = true;
        this.#applyWidth(this.#maxWidth, true);
      } else if (event.key === "Enter") {
        event.preventDefault();
        this.#userAdjusted = true;
        this.#applyWidth(this.#defaultWidth, true);
      }
    };
  }

  globalThis.customElements.define(RESIZE_HANDLE_TAG, PealResizeHandleElement);
  return true;
};

const ResizeHandleSurface = Html.customElement({
  tag: RESIZE_HANDLE_TAG,
  properties: {
    cssVar: Schema.String,
    storageKey: Schema.String,
    minWidth: Schema.Finite,
    maxWidth: Schema.Finite,
    defaultWidth: Schema.Finite,
    collapseThreshold: Schema.Finite,
    growDirection: Schema.Literals(["right", "left"]),
  },
  events: {
    "peal-collapse": Schema.Struct({}),
  },
});

/**
 * Accessible `7px` draggable vertical resize separator (`role="separator"`,
 * `cursor: col-resize`) positioned along pane-border seams. Optionally triggers
 * `onCollapse` when dragged past `collapseThreshold`.
 */
export const ResizeHandle = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly cssVar: string;
    readonly storageKey: string;
    readonly minWidth: number;
    readonly maxWidth: number;
    readonly defaultWidth: number;
    readonly collapseThreshold?: number | undefined;
    readonly growDirection?: "right" | "left" | undefined;
    readonly label: string;
    readonly onCollapse?: Msg | undefined;
    readonly class?: string | undefined;
  },
) => {
  ensureResizeHandleRegistered();
  const base = ResizeHandleSurface(h)
    .attrs({
      role: "separator",
      "aria-orientation": "vertical",
      "aria-label": options.label,
      "aria-valuemin": String(options.minWidth),
      "aria-valuemax": String(options.maxWidth),
      "aria-valuenow": String(options.defaultWidth),
      tabindex: "0",
    })
    .minWidth(options.minWidth)
    .maxWidth(options.maxWidth)
    .defaultWidth(options.defaultWidth)
    .collapseThreshold(options.collapseThreshold ?? 0)
    .storageKey(options.storageKey)
    .growDirection(options.growDirection ?? "right")
    .cssVar(options.cssVar)
    .class(
      cn(
        "group/resize relative z-20 flex w-[7px] shrink-0 cursor-col-resize touch-none " +
          "items-stretch justify-center select-none focus-visible:outline-none",
        options.class,
      ),
    )
    .children(
      h.span
        .attr("aria-hidden", "true")
        .class(
          "my-2.5 w-[1px] rounded-full bg-control opacity-0 transition-[background-color,opacity] duration-200 ease-[var(--peal-ease-out)] " +
            "group-hover/resize:opacity-65 group-focus-visible/resize:w-[1.5px] group-focus-visible/resize:bg-brand group-focus-visible/resize:opacity-100 " +
            "group-data-[dragging=true]/resize:w-[1.5px] group-data-[dragging=true]/resize:bg-brand group-data-[dragging=true]/resize:opacity-100",
        ),
    );
  return options.onCollapse === undefined ? base : base.on("peal-collapse", options.onCollapse);
};
