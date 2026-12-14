import * as Schema from "effect/Schema";
import { Html } from "effect/ui/html";
import { cn } from "#lib/cn";

export const RESIZE_HANDLE_TAG = "peal-resize-handle";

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

interface ResizeHandleEventDetail {
  readonly expanded?: boolean;
}

interface DocumentResizeTrack {
  readonly active: Set<object>;
  readonly continuous: Set<object>;
}

const documentResizeTracks = new WeakMap<Document, DocumentResizeTrack>();

const trackForDocument = (doc: Document): DocumentResizeTrack => {
  const existing = documentResizeTracks.get(doc);
  if (existing !== undefined) {
    return existing;
  }
  const created: DocumentResizeTrack = { active: new Set(), continuous: new Set() };
  documentResizeTracks.set(doc, created);
  return created;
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
    #snapThreshold = 0;
    #growDirection: "right" | "left" = "right";
    #currentWidth = 244;
    #snapExpanded = false;
    #dragStartExpanded = false;
    #pendingDefaultSync = false;
    #userAdjusted = false;
    #syncedKey: string | null = null;
    #dragging = false;
    #activePointerId: number | null = null;
    #dragStartX = 0;
    #dragStartWidth = 244;
    #windowListenersBound = false;
    #dragDoc: Document | null = null;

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
      if (!Number.isFinite(next)) {
        return;
      }
      if (this.#snapThreshold > 0) {
        const clamped = clamp(next, this.#minWidth, this.#maxWidth);
        this.#defaultWidth = next;
        if (this.#dragging) {
          this.#pendingDefaultSync = true;
        } else if (this.#currentWidth !== clamped) {
          this.#applyWidth(clamped, false);
        }
        return;
      }
      if (next === this.#defaultWidth) {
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

    get snapThreshold(): number {
      return this.#snapThreshold;
    }

    set snapThreshold(next: number) {
      const normalized = Number.isFinite(next) && next > 0 ? next : 0;
      if (normalized === this.#snapThreshold) {
        return;
      }
      this.#snapThreshold = normalized;
      if (normalized > 0) {
        this.#snapExpanded = this.#currentWidth >= normalized;
      }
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
      if (this.#snapThreshold > 0) {
        this.#applyWidth(this.#defaultWidth, false);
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
      if (this.#snapThreshold > 0) {
        this.#snapExpanded = clamped >= this.#snapThreshold;
      }
      this.setAttribute("aria-valuenow", String(clamped));
      const root = this.#rootElement();
      if (root !== null) {
        root.style.setProperty(this.#cssVar, `${clamped}px`);
      }
      if (persist) {
        writeStoredWidth(this.#storageKey, clamped);
      }
    }

    #dispatchCustomEvent(name: string, detail: ResizeHandleEventDetail): void {
      const CustomEventCtor =
        this.ownerDocument?.defaultView?.CustomEvent ?? globalThis.CustomEvent;
      if (CustomEventCtor !== undefined) {
        this.dispatchEvent(new CustomEventCtor(name, { detail }));
      }
    }

    #applySnap(expanded: boolean, emit: boolean): void {
      const target = expanded ? this.#maxWidth : this.#minWidth;
      const changed = this.#snapExpanded !== expanded;
      this.#pendingDefaultSync = false;
      this.#applyWidth(target, false);
      this.#snapExpanded = expanded;
      if (emit && changed) {
        this.#dispatchCustomEvent("peal-snap", { expanded });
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
      win.addEventListener("blur", this.#onWindowBlur);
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
        win.removeEventListener("blur", this.#onWindowBlur);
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
      this.#dragStartExpanded =
        this.#snapThreshold > 0 ? this.#currentWidth >= this.#snapThreshold : false;
      this.#snapExpanded = this.#dragStartExpanded;
      this.#pendingDefaultSync = false;
      this.setAttribute("data-dragging", "true");
      const doc = this.ownerDocument;
      this.#dragDoc = doc;
      if (doc !== null && doc !== undefined) {
        const track = trackForDocument(doc);
        track.active.add(this);
        doc.documentElement.setAttribute("data-resizing", "true");
        if (this.#snapThreshold <= 0) {
          track.continuous.add(this);
          doc.documentElement.setAttribute("data-resizing-continuous", "true");
        }
      }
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
      if (this.#snapThreshold > 0) {
        const nextExpanded = nextWidth >= this.#snapThreshold;
        if (nextExpanded !== this.#snapExpanded) {
          this.#applySnap(nextExpanded, true);
        }
        return;
      }
      if (this.#collapseThreshold > 0 && nextWidth <= this.#collapseThreshold) {
        // Restore the pre-drag width so re-expanding returns to a comfortable size.
        this.#applyWidth(this.#dragStartWidth, true);
        this.#finishDrag(false);
        this.#dispatchCustomEvent("peal-collapse", {});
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
      this.#finishDrag(this.#snapThreshold <= 0);
    };

    #onWindowPointerUp = (event: PointerEvent): void => {
      if (!this.#dragging || event.pointerId !== this.#activePointerId) {
        return;
      }
      this.#finishDrag(this.#snapThreshold <= 0);
    };

    #cancelActiveDrag(): void {
      if (this.#snapThreshold > 0) {
        this.#applySnap(this.#dragStartExpanded, true);
      } else {
        this.#applyWidth(this.#dragStartWidth, false);
      }
      this.#finishDrag(false);
    }

    #onPointerCancel = (event: PointerEvent): void => {
      if (!this.#dragging || event.pointerId !== this.#activePointerId) {
        return;
      }
      this.#cancelActiveDrag();
    };

    #onWindowPointerCancel = (event: PointerEvent): void => {
      if (!this.#dragging || event.pointerId !== this.#activePointerId) {
        return;
      }
      this.#cancelActiveDrag();
    };

    #onWindowBlur = (): void => {
      if (!this.#dragging) {
        return;
      }
      this.#cancelActiveDrag();
    };

    #onLostPointerCapture = (event: PointerEvent): void => {
      if (!this.#dragging || event.pointerId !== this.#activePointerId) {
        return;
      }
      this.#finishDrag(this.#snapThreshold <= 0);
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
      const doc = this.#dragDoc ?? this.ownerDocument;
      this.#dragDoc = null;
      if (doc !== null && doc !== undefined) {
        const track = trackForDocument(doc);
        track.active.delete(this);
        track.continuous.delete(this);
        if (track.active.size === 0) {
          doc.documentElement.removeAttribute("data-resizing");
        }
        if (track.continuous.size === 0) {
          doc.documentElement.removeAttribute("data-resizing-continuous");
        }
      }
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
      if (this.#snapThreshold > 0 && this.#pendingDefaultSync) {
        this.#pendingDefaultSync = false;
        this.#applyWidth(this.#defaultWidth, false);
      }
    }

    #onDoubleClick = (): void => {
      this.#finishDrag(false);
      if (this.#snapThreshold > 0) {
        this.#applySnap(!this.#snapExpanded, true);
        return;
      }
      this.#userAdjusted = true;
      this.#applyWidth(this.#defaultWidth, true);
    };

    #onKeyDown = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (this.#snapThreshold > 0) {
        const expandKey = this.#growDirection === "right" ? "ArrowRight" : "ArrowLeft";
        const collapseKey = this.#growDirection === "right" ? "ArrowLeft" : "ArrowRight";
        if (event.key === expandKey || event.key === "End") {
          event.preventDefault();
          this.#finishDrag(false);
          this.#applySnap(true, true);
        } else if (event.key === collapseKey || event.key === "Home") {
          event.preventDefault();
          this.#finishDrag(false);
          this.#applySnap(false, true);
        } else if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          this.#finishDrag(false);
          this.#applySnap(!this.#snapExpanded, true);
        }
        return;
      }
      const step = event.shiftKey ? 48 : 16;
      const sign = this.#growDirection === "right" ? 1 : -1;
      if (event.key === "ArrowRight") {
        event.preventDefault();
        this.#finishDrag(false);
        this.#userAdjusted = true;
        this.#applyWidth(this.#currentWidth + step * sign, true);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        this.#finishDrag(false);
        this.#userAdjusted = true;
        this.#applyWidth(this.#currentWidth - step * sign, true);
      } else if (event.key === "Home") {
        event.preventDefault();
        this.#finishDrag(false);
        this.#userAdjusted = true;
        this.#applyWidth(this.#minWidth, true);
      } else if (event.key === "End") {
        event.preventDefault();
        this.#finishDrag(false);
        this.#userAdjusted = true;
        this.#applyWidth(this.#maxWidth, true);
      } else if (event.key === "Enter") {
        event.preventDefault();
        this.#finishDrag(false);
        this.#userAdjusted = true;
        this.#applyWidth(this.#defaultWidth, true);
      }
    };
  }

  globalThis.customElements.define(RESIZE_HANDLE_TAG, PealResizeHandleElement);
  return true;
};

export const ResizeHandleSurface = Html.customElement({
  tag: RESIZE_HANDLE_TAG,
  properties: {
    cssVar: Schema.String,
    storageKey: Schema.String,
    minWidth: Schema.Finite,
    maxWidth: Schema.Finite,
    defaultWidth: Schema.Finite,
    collapseThreshold: Schema.Finite,
    snapThreshold: Schema.Finite,
    growDirection: Schema.Literals(["right", "left"]),
  },
  events: {
    "peal-collapse": Schema.Struct({}),
    "peal-snap": Schema.Struct({ expanded: Schema.Boolean }),
  },
});

/**
 * Accessible `7px` draggable vertical resize separator (`role="separator"`,
 * `cursor: col-resize`) positioned along pane-border seams. Supports continuous
 * CSS-variable resizing, optional drag-to-collapse (`collapseThreshold`), and
 * two-position snap-resizing (`snapThreshold` + `onSnap`).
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
    readonly snapThreshold?: number | undefined;
    readonly growDirection?: "right" | "left" | undefined;
    readonly label: string;
    readonly onCollapse?: Msg | undefined;
    readonly onSnap?: ((event: { readonly expanded: boolean }) => Msg) | undefined;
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
    .snapThreshold(options.snapThreshold ?? 0)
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
  const withCollapse =
    options.onCollapse === undefined ? base : base.on("peal-collapse", options.onCollapse);
  return options.onSnap === undefined ? withCollapse : withCollapse.on("peal-snap", options.onSnap);
};

export const CARD_EDGE_RESIZE_TAG = "peal-card-edge-resize";

export const ensureCardEdgeResizeRegistered = (): boolean => {
  if (globalThis.customElements === undefined || globalThis.HTMLElement === undefined) {
    return false;
  }
  if (globalThis.customElements.get(CARD_EDGE_RESIZE_TAG) !== undefined) {
    return true;
  }

  class PealCardEdgeResizeElement extends globalThis.HTMLElement {
    #side: "left" | "right" = "right";
    #expanded = false;
    #threshold = 48;
    #dragging = false;
    #pointerId: number | null = null;
    #startX = 0;

    set side(value: "left" | "right") {
      this.#side = value === "left" ? "left" : "right";
    }

    get side(): "left" | "right" {
      return this.#side;
    }

    set expanded(value: boolean) {
      this.#expanded = value === true;
    }

    get expanded(): boolean {
      return this.#expanded;
    }

    set threshold(value: number) {
      this.#threshold = Number.isFinite(value) && value > 8 ? value : 48;
    }

    get threshold(): number {
      return this.#threshold;
    }

    connectedCallback(): void {
      this.addEventListener("pointerdown", this.#onPointerDown);
      this.addEventListener("pointermove", this.#onPointerMove);
      this.addEventListener("pointerup", this.#onPointerUp);
      this.addEventListener("pointercancel", this.#onPointerUp);
      this.addEventListener("lostpointercapture", this.#onPointerUp);
      this.addEventListener("dblclick", this.#onDoubleClick);
      this.addEventListener("keydown", this.#onKeyDown);
      this.addEventListener("dragstart", this.#onDragStart);
    }

    disconnectedCallback(): void {
      this.#stopDrag();
      this.removeEventListener("pointerdown", this.#onPointerDown);
      this.removeEventListener("pointermove", this.#onPointerMove);
      this.removeEventListener("pointerup", this.#onPointerUp);
      this.removeEventListener("pointercancel", this.#onPointerUp);
      this.removeEventListener("lostpointercapture", this.#onPointerUp);
      this.removeEventListener("dblclick", this.#onDoubleClick);
      this.removeEventListener("keydown", this.#onKeyDown);
      this.removeEventListener("dragstart", this.#onDragStart);
    }

    #emitSnap(nextExpanded: boolean): void {
      if (this.#expanded === nextExpanded) {
        return;
      }
      this.#expanded = nextExpanded;
      const CustomEventCtor =
        this.ownerDocument?.defaultView?.CustomEvent ?? globalThis.CustomEvent;
      if (CustomEventCtor !== undefined) {
        this.dispatchEvent(
          new CustomEventCtor("peal-edge-snap", { detail: { expanded: nextExpanded } }),
        );
      }
    }

    #stopDrag(): void {
      if (!this.#dragging) {
        return;
      }
      this.#dragging = false;
      this.removeAttribute("data-dragging");
      if (this.#pointerId !== null) {
        try {
          if (this.hasPointerCapture(this.#pointerId)) {
            this.releasePointerCapture(this.#pointerId);
          }
        } catch {
          // Ignore release failures when pointer already ended.
        }
      }
      this.#pointerId = null;
    }

    #onDragStart = (event: DragEvent): void => {
      event.preventDefault();
      event.stopPropagation();
    };

    #onPointerDown = (event: PointerEvent): void => {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      this.#dragging = true;
      this.#pointerId = event.pointerId;
      this.#startX = event.clientX;
      this.setAttribute("data-dragging", "true");
      try {
        this.setPointerCapture(event.pointerId);
      } catch {
        // Ignore capture failures in synthetic test hosts.
      }
    };

    #onPointerMove = (event: PointerEvent): void => {
      if (!this.#dragging || event.pointerId !== this.#pointerId) {
        return;
      }
      const deltaX = event.clientX - this.#startX;
      const outward = this.#side === "right" ? deltaX : -deltaX;
      if (!this.#expanded && outward >= this.#threshold) {
        this.#startX = event.clientX;
        this.#emitSnap(true);
      } else if (this.#expanded && outward <= -this.#threshold) {
        this.#startX = event.clientX;
        this.#emitSnap(false);
      }
    };

    #onPointerUp = (): void => {
      this.#stopDrag();
    };

    #onDoubleClick = (event: MouseEvent): void => {
      event.preventDefault();
      event.stopPropagation();
      this.#emitSnap(!this.#expanded);
    };

    #onKeyDown = (event: KeyboardEvent): void => {
      const expandKey = this.#side === "right" ? "ArrowRight" : "ArrowLeft";
      const shrinkKey = this.#side === "right" ? "ArrowLeft" : "ArrowRight";
      if (event.key === expandKey && !this.#expanded) {
        event.preventDefault();
        this.#emitSnap(true);
      } else if (event.key === shrinkKey && this.#expanded) {
        event.preventDefault();
        this.#emitSnap(false);
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        this.#emitSnap(!this.#expanded);
      }
    };
  }

  globalThis.customElements.define(CARD_EDGE_RESIZE_TAG, PealCardEdgeResizeElement);
  return true;
};

export const CardEdgeResizeSurface = Html.customElement({
  tag: CARD_EDGE_RESIZE_TAG,
  properties: {
    side: Schema.Literals(["left", "right"]),
    expanded: Schema.Boolean,
    threshold: Schema.Finite,
  },
  events: {
    "peal-edge-snap": Schema.Struct({ expanded: Schema.Boolean }),
  },
});

/**
 * Interactive left/right edge drag-to-resize handle for dashboard widget cards.
 * Dragging either edge outward expands the card across both columns; dragging
 * inward shrinks it back to half width (double-click or Enter also toggles).
 */
export const CardEdgeResizeHandle = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly side: "left" | "right";
    readonly expanded: boolean;
    readonly label: string;
    readonly threshold?: number | undefined;
    readonly onSnap: (event: { readonly expanded: boolean }) => Msg;
  },
) => {
  ensureCardEdgeResizeRegistered();
  return CardEdgeResizeSurface(h)
    .attrs({
      role: "separator",
      "aria-orientation": "vertical",
      "aria-label": options.label,
      "aria-valuenow": options.expanded ? "2" : "1",
      "aria-valuemin": "1",
      "aria-valuemax": "2",
      tabindex: "0",
    })
    .side(options.side)
    .expanded(options.expanded)
    .threshold(options.threshold ?? 48)
    .class(
      cn(
        "group/edge absolute top-2 bottom-2 z-20 hidden w-2.5 cursor-ew-resize touch-none " +
          "desktop:flex items-center justify-center select-none focus-visible:outline-none",
        options.side === "left" ? "-left-1" : "-right-1",
      ),
    )
    .on("peal-edge-snap", options.onSnap)
    .children(
      h.span
        .attr("aria-hidden", "true")
        .class(
          "h-8 w-[3px] rounded-full bg-control opacity-0 transition-[background-color,height,opacity] " +
            "duration-150 ease-[var(--peal-ease-out)] " +
            "group-hover/edge:opacity-80 group-focus-visible/edge:h-10 group-focus-visible/edge:bg-brand group-focus-visible/edge:opacity-100 " +
            "group-data-[dragging=true]/edge:h-12 group-data-[dragging=true]/edge:bg-brand group-data-[dragging=true]/edge:opacity-100",
        ),
    );
};
