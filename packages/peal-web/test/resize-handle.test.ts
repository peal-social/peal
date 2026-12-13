import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { Window } from "happy-dom";
import { ensureResizeHandleRegistered, RESIZE_HANDLE_TAG } from "../src/ui/resize-handle.ts";

type ResizeHandleEl = ReturnType<Window["document"]["createElement"]> & {
  cssVar: string;
  storageKey: string;
  minWidth: number;
  maxWidth: number;
  defaultWidth: number;
  collapseThreshold: number;
  snapThreshold: number;
  growDirection: "right" | "left";
};

const isResizeHandleEl = (
  el: ReturnType<Window["document"]["createElement"]>,
): el is ResizeHandleEl =>
  "cssVar" in el && "minWidth" in el && "maxWidth" in el && "defaultWidth" in el;

const createResizeHandle = (doc: Window["document"]): ResizeHandleEl => {
  const el = doc.createElement(RESIZE_HANDLE_TAG);
  if (!isResizeHandleEl(el)) {
    throw new Error(`Expected ${RESIZE_HANDLE_TAG} custom element`);
  }
  return el;
};

const SnapDetailSchema = Schema.Struct({ expanded: Schema.Boolean });

interface SavedDomGlobals {
  readonly window: unknown;
  readonly document: unknown;
  readonly customElements: unknown;
  readonly HTMLElement: unknown;
  readonly localStorage: unknown;
}

describe("peal-web <peal-resize-handle> behavioral contract", () => {
  let domWindow: Window | null = null;
  let saved: SavedDomGlobals | null = null;

  const installDom = () => {
    const win = new Window({ url: "https://app.peal.social/studio/posts" });
    domWindow = win;
    saved = {
      window: globalThis.window,
      document: globalThis.document,
      customElements: globalThis.customElements,
      HTMLElement: globalThis.HTMLElement,
      localStorage: globalThis.localStorage,
    };
    Object.defineProperty(globalThis, "window", { value: win, configurable: true, writable: true });
    Object.defineProperty(globalThis, "document", {
      value: win.document,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "customElements", {
      value: win.customElements,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "HTMLElement", {
      value: win.HTMLElement,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "localStorage", {
      value: win.localStorage,
      configurable: true,
      writable: true,
    });
    expect(ensureResizeHandleRegistered()).toBe(true);
  };

  beforeEach(() => {
    installDom();
  });

  afterEach(async () => {
    if (saved !== null) {
      Object.defineProperty(globalThis, "window", {
        value: saved.window,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, "document", {
        value: saved.document,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, "customElements", {
        value: saved.customElements,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, "HTMLElement", {
        value: saved.HTMLElement,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, "localStorage", {
        value: saved.localStorage,
        configurable: true,
        writable: true,
      });
      saved = null;
    }
    if (domWindow !== null) {
      await domWindow.happyDOM.abort();
      domWindow = null;
    }
  });

  it("handles out-of-order property setters without clobbering --peal-sidebar-width or mis-clamping stored widths", () => {
    const doc = domWindow!.document;
    doc.documentElement.style.setProperty("--peal-sidebar-width", "310px");
    domWindow!.localStorage.setItem("peal.inspectorWidth", "540");

    // Set cssVar & storageKey BEFORE minWidth/maxWidth/defaultWidth while disconnected
    const handle = createResizeHandle(doc);
    handle.cssVar = "--peal-inspector-width";
    handle.storageKey = "peal.inspectorWidth";
    // Disconnected element must not mutate :root yet
    expect(doc.documentElement.style.getPropertyValue("--peal-inspector-width")).toBe("");
    expect(doc.documentElement.style.getPropertyValue("--peal-sidebar-width")).toBe("310px");

    doc.body.append(handle);
    // Bounds arrive AFTER connect & AFTER storageKey -> re-reads stored 540px cleanly!
    handle.minWidth = 300;
    handle.maxWidth = 600;
    handle.defaultWidth = 420;

    expect(doc.documentElement.style.getPropertyValue("--peal-inspector-width")).toBe("540px");
    expect(handle.getAttribute("aria-valuenow")).toBe("540");
    expect(doc.documentElement.style.getPropertyValue("--peal-sidebar-width")).toBe("310px");
  });

  it("supports pointer drag (right & left), pointerId filtering, window fallback when capture throws, pointercancel revert, and disconnect cleanup", () => {
    const win = domWindow!;
    const doc = win.document;

    const handle = createResizeHandle(doc);
    handle.minWidth = 300;
    handle.maxWidth = 600;
    handle.defaultWidth = 420;
    handle.storageKey = "peal.inspectorWidth";
    handle.growDirection = "left";
    handle.cssVar = "--peal-inspector-width";
    doc.body.append(handle);

    // Simulate setPointerCapture throwing so window fallback listeners activate
    handle.setPointerCapture = () => {
      throw new Error("no capture");
    };

    // Drag left by 80px with growDirection="left" -> grows from 420 to 500
    handle.dispatchEvent(
      new win.PointerEvent("pointerdown", { button: 0, clientX: 500, pointerId: 1 }),
    );
    expect(doc.documentElement.getAttribute("data-resizing")).toBe("true");
    expect(doc.documentElement.getAttribute("data-resizing-continuous")).toBe("true");

    // Second pointerdown & foreign pointermove are ignored
    handle.dispatchEvent(
      new win.PointerEvent("pointerdown", { button: 0, clientX: 100, pointerId: 2 }),
    );
    win.dispatchEvent(new win.PointerEvent("pointermove", { clientX: 900, pointerId: 2 }));
    expect(doc.documentElement.style.getPropertyValue("--peal-inspector-width")).toBe("420px");

    // Active pointer moves via window fallback outside the 7px strip
    win.dispatchEvent(new win.PointerEvent("pointermove", { clientX: 420, pointerId: 1 }));
    expect(doc.documentElement.style.getPropertyValue("--peal-inspector-width")).toBe("500px");
    expect(handle.getAttribute("aria-valuenow")).toBe("500");

    // Releasing on window finishes drag and persists
    win.dispatchEvent(new win.PointerEvent("pointerup", { clientX: 420, pointerId: 1 }));
    expect(doc.documentElement.getAttribute("data-resizing")).toBeNull();
    expect(doc.documentElement.getAttribute("data-resizing-continuous")).toBeNull();
    expect(win.localStorage.getItem("peal.inspectorWidth")).toBe("500");

    // pointercancel reverts width without persisting
    handle.dispatchEvent(
      new win.PointerEvent("pointerdown", { button: 0, clientX: 420, pointerId: 3 }),
    );
    win.dispatchEvent(new win.PointerEvent("pointermove", { clientX: 350, pointerId: 3 }));
    expect(doc.documentElement.style.getPropertyValue("--peal-inspector-width")).toBe("570px");
    win.dispatchEvent(new win.PointerEvent("pointercancel", { pointerId: 3 }));
    expect(doc.documentElement.style.getPropertyValue("--peal-inspector-width")).toBe("500px");
    expect(win.localStorage.getItem("peal.inspectorWidth")).toBe("500");
    expect(doc.documentElement.getAttribute("data-resizing")).toBeNull();
    expect(doc.documentElement.getAttribute("data-resizing-continuous")).toBeNull();

    // Disconnecting mid-drag clears data-resizing and data-resizing-continuous cleanly
    handle.dispatchEvent(
      new win.PointerEvent("pointerdown", { button: 0, clientX: 420, pointerId: 4 }),
    );
    expect(doc.documentElement.getAttribute("data-resizing")).toBe("true");
    expect(doc.documentElement.getAttribute("data-resizing-continuous")).toBe("true");
    handle.remove();
    expect(doc.documentElement.getAttribute("data-resizing")).toBeNull();
    expect(doc.documentElement.getAttribute("data-resizing-continuous")).toBeNull();
  });

  it("supports keyboard resizing, double-click reset, and preserves user-adjusted width when localStorage throws", () => {
    const win = domWindow!;
    const doc = win.document;

    // Make localStorage throw on get/set (private browsing / quota exceeded)
    Object.defineProperty(globalThis, "localStorage", {
      value: {
        getItem: () => {
          throw new Error("denied");
        },
        setItem: () => {
          throw new Error("denied");
        },
      },
      configurable: true,
      writable: true,
    });

    const handle = createResizeHandle(doc);
    handle.minWidth = 180;
    handle.maxWidth = 420;
    handle.defaultWidth = 244;
    handle.storageKey = "peal.sidebarWidth";
    handle.growDirection = "right";
    handle.cssVar = "--peal-sidebar-width";
    doc.body.append(handle);

    expect(doc.documentElement.style.getPropertyValue("--peal-sidebar-width")).toBe("244px");

    // ArrowRight (+16), Shift+ArrowRight (+48), Home (min), End (max), Enter (default)
    handle.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowRight" }));
    expect(doc.documentElement.style.getPropertyValue("--peal-sidebar-width")).toBe("260px");

    // Re-updating defaultWidth after user adjustment must NOT clobber live width even when storage threw
    handle.defaultWidth = 248;
    expect(doc.documentElement.style.getPropertyValue("--peal-sidebar-width")).toBe("260px");

    handle.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true }));
    expect(doc.documentElement.style.getPropertyValue("--peal-sidebar-width")).toBe("308px");

    handle.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Home" }));
    expect(doc.documentElement.style.getPropertyValue("--peal-sidebar-width")).toBe("180px");

    handle.dispatchEvent(new win.KeyboardEvent("keydown", { key: "End" }));
    expect(doc.documentElement.style.getPropertyValue("--peal-sidebar-width")).toBe("420px");

    handle.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter" }));
    expect(doc.documentElement.style.getPropertyValue("--peal-sidebar-width")).toBe("248px");

    handle.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowLeft" }));
    expect(doc.documentElement.style.getPropertyValue("--peal-sidebar-width")).toBe("232px");

    // Browser navigation chords (Cmd/Alt/Ctrl+Arrow) are never hijacked
    handle.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowLeft", metaKey: true }));
    handle.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true }));
    handle.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowRight", ctrlKey: true }));
    expect(doc.documentElement.style.getPropertyValue("--peal-sidebar-width")).toBe("232px");

    handle.dispatchEvent(new win.MouseEvent("dblclick"));
    expect(doc.documentElement.style.getPropertyValue("--peal-sidebar-width")).toBe("248px");
  });

  it("supports two-position snap-resizing via pointer drag, cancel revert, double-click, keyboard, and external defaultWidth sync", () => {
    const win = domWindow!;
    const doc = win.document;

    const railHandle = createResizeHandle(doc);
    railHandle.minWidth = 48;
    railHandle.maxWidth = 88;
    railHandle.defaultWidth = 48;
    railHandle.snapThreshold = 68;
    railHandle.storageKey = "";
    railHandle.growDirection = "right";
    railHandle.cssVar = "--peal-rail-width";
    railHandle.setPointerCapture = () => {
      throw new Error("no capture");
    };
    doc.body.append(railHandle);

    const snaps: Array<boolean> = [];
    railHandle.addEventListener("peal-snap", (event) => {
      expect(event).toBeInstanceOf(win.CustomEvent);
      if (event instanceof win.CustomEvent) {
        const detail = Schema.decodeUnknownSync(SnapDetailSchema)(event.detail);
        snaps.push(detail.expanded);
      }
    });

    expect(doc.documentElement.style.getPropertyValue("--peal-rail-width")).toBe("48px");
    expect(railHandle.getAttribute("aria-valuenow")).toBe("48");

    // Partial drag below snapThreshold (48 + 10 = 58 < 68) does not snap.
    // Snap handles set data-resizing for cursor lock, NEVER data-resizing-continuous,
    // so the rail's 220ms width transition animates smoothly mid-drag.
    railHandle.dispatchEvent(
      new win.PointerEvent("pointerdown", { button: 0, clientX: 48, pointerId: 21 }),
    );
    expect(doc.documentElement.getAttribute("data-resizing")).toBe("true");
    expect(doc.documentElement.getAttribute("data-resizing-continuous")).toBeNull();
    win.dispatchEvent(new win.PointerEvent("pointermove", { clientX: 58, pointerId: 21 }));
    expect(snaps).toEqual([]);
    expect(doc.documentElement.style.getPropertyValue("--peal-rail-width")).toBe("48px");
    expect(doc.documentElement.getAttribute("data-resizing-continuous")).toBeNull();

    // Crossing snapThreshold (48 + 25 = 73 >= 68) snaps immediately to 88px
    win.dispatchEvent(new win.PointerEvent("pointermove", { clientX: 73, pointerId: 21 }));
    expect(snaps).toEqual([true]);
    expect(doc.documentElement.style.getPropertyValue("--peal-rail-width")).toBe("88px");
    expect(railHandle.getAttribute("aria-valuenow")).toBe("88");

    // Dragging back left below threshold during the same drag snaps back to 48px
    win.dispatchEvent(new win.PointerEvent("pointermove", { clientX: 54, pointerId: 21 }));
    expect(snaps).toEqual([true, false]);
    expect(doc.documentElement.style.getPropertyValue("--peal-rail-width")).toBe("48px");
    win.dispatchEvent(new win.PointerEvent("pointerup", { clientX: 54, pointerId: 21 }));
    expect(doc.documentElement.getAttribute("data-resizing")).toBeNull();

    // pointercancel after crossing threshold reverts both CSS var and emitted state
    railHandle.dispatchEvent(
      new win.PointerEvent("pointerdown", { button: 0, clientX: 48, pointerId: 22 }),
    );
    win.dispatchEvent(new win.PointerEvent("pointermove", { clientX: 80, pointerId: 22 }));
    expect(snaps).toEqual([true, false, true]);
    win.dispatchEvent(new win.PointerEvent("pointercancel", { pointerId: 22 }));
    expect(snaps).toEqual([true, false, true, false]);
    expect(doc.documentElement.style.getPropertyValue("--peal-rail-width")).toBe("48px");
    expect(doc.documentElement.getAttribute("data-resizing")).toBeNull();

    // Double-click and keyboard ArrowRight / ArrowLeft / End / Home / Enter / Space snap cleanly
    railHandle.dispatchEvent(new win.MouseEvent("dblclick"));
    expect(snaps).toEqual([true, false, true, false, true]);
    expect(doc.documentElement.style.getPropertyValue("--peal-rail-width")).toBe("88px");

    railHandle.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowLeft" }));
    expect(snaps).toEqual([true, false, true, false, true, false]);
    expect(doc.documentElement.style.getPropertyValue("--peal-rail-width")).toBe("48px");

    railHandle.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowRight" }));
    expect(snaps).toEqual([true, false, true, false, true, false, true]);

    railHandle.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Home" }));
    expect(snaps).toEqual([true, false, true, false, true, false, true, false]);

    railHandle.dispatchEvent(new win.KeyboardEvent("keydown", { key: "End" }));
    expect(snaps).toEqual([true, false, true, false, true, false, true, false, true]);

    railHandle.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter" }));
    expect(snaps).toEqual([true, false, true, false, true, false, true, false, true, false]);

    railHandle.dispatchEvent(new win.KeyboardEvent("keydown", { key: " " }));
    expect(snaps).toEqual([true, false, true, false, true, false, true, false, true, false, true]);

    // Modifier chords are never hijacked
    railHandle.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowLeft", metaKey: true }));
    expect(doc.documentElement.style.getPropertyValue("--peal-rail-width")).toBe("88px");

    // External defaultWidth update syncs snap state cleanly without emitting, even if storageKey holds stale data
    win.localStorage.setItem("peal.staleRailWidth", "88");
    railHandle.storageKey = "peal.staleRailWidth";
    railHandle.defaultWidth = 48;
    expect(doc.documentElement.style.getPropertyValue("--peal-rail-width")).toBe("48px");
    expect(railHandle.getAttribute("aria-valuenow")).toBe("48");
    expect(snaps).toHaveLength(11);

    // Keyboard snap mid-drag cleanly terminates the active drag and clears data-resizing
    railHandle.dispatchEvent(
      new win.PointerEvent("pointerdown", { button: 0, clientX: 48, pointerId: 23 }),
    );
    expect(doc.documentElement.getAttribute("data-resizing")).toBe("true");
    railHandle.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowRight" }));
    expect(doc.documentElement.getAttribute("data-resizing")).toBeNull();
    expect(doc.documentElement.style.getPropertyValue("--peal-rail-width")).toBe("88px");
    expect(snaps).toHaveLength(12);
  });

  it("restores pre-drag width and localStorage, ends drag, and dispatches peal-collapse past collapseThreshold for both grow directions", () => {
    const win = domWindow!;
    const doc = win.document;

    // 1. growDirection="right" (sidebar): dragging left past 110px collapses & restores 260px
    const sidebarHandle = createResizeHandle(doc);
    sidebarHandle.minWidth = 180;
    sidebarHandle.maxWidth = 420;
    sidebarHandle.defaultWidth = 260;
    sidebarHandle.collapseThreshold = 110;
    sidebarHandle.storageKey = "peal.sidebarWidth";
    sidebarHandle.growDirection = "right";
    sidebarHandle.cssVar = "--peal-sidebar-width";
    sidebarHandle.setPointerCapture = () => {
      throw new Error("no capture");
    };
    doc.body.append(sidebarHandle);

    let sidebarCollapses = 0;
    sidebarHandle.addEventListener("peal-collapse", () => {
      sidebarCollapses += 1;
    });

    sidebarHandle.dispatchEvent(
      new win.PointerEvent("pointerdown", { button: 0, clientX: 260, pointerId: 12 }),
    );
    expect(doc.documentElement.getAttribute("data-resizing")).toBe("true");

    // Dragging within bounds resizes without collapsing
    win.dispatchEvent(new win.PointerEvent("pointermove", { clientX: 200, pointerId: 12 }));
    expect(doc.documentElement.style.getPropertyValue("--peal-sidebar-width")).toBe("200px");
    expect(sidebarCollapses).toBe(0);

    // Dragging past collapseThreshold (260 + (100 - 260) = 100 <= 110) collapses and restores pre-drag 260px
    win.dispatchEvent(new win.PointerEvent("pointermove", { clientX: 100, pointerId: 12 }));
    expect(sidebarCollapses).toBe(1);
    expect(doc.documentElement.getAttribute("data-resizing")).toBeNull();
    expect(doc.documentElement.getAttribute("data-resizing-continuous")).toBeNull();
    expect(doc.documentElement.style.getPropertyValue("--peal-sidebar-width")).toBe("260px");
    expect(win.localStorage.getItem("peal.sidebarWidth")).toBe("260");
    expect(sidebarHandle.getAttribute("aria-valuenow")).toBe("260");

    // Subsequent pointermove/pointerup for the finished drag are ignored cleanly
    win.dispatchEvent(new win.PointerEvent("pointermove", { clientX: 60, pointerId: 12 }));
    win.dispatchEvent(new win.PointerEvent("pointerup", { clientX: 60, pointerId: 12 }));
    expect(sidebarCollapses).toBe(1);
    expect(doc.documentElement.style.getPropertyValue("--peal-sidebar-width")).toBe("260px");
    expect(win.localStorage.getItem("peal.sidebarWidth")).toBe("260");

    // 2. growDirection="left" (right inspector): dragging right past 120px collapses & restores 360px
    const inspectorHandle = createResizeHandle(doc);
    inspectorHandle.minWidth = 280;
    inspectorHandle.maxWidth = 560;
    inspectorHandle.defaultWidth = 360;
    inspectorHandle.collapseThreshold = 120;
    inspectorHandle.storageKey = "peal.inspectorWidth";
    inspectorHandle.growDirection = "left";
    inspectorHandle.cssVar = "--peal-inspector-width";
    inspectorHandle.setPointerCapture = () => {
      throw new Error("no capture");
    };
    doc.body.append(inspectorHandle);

    let inspectorCollapses = 0;
    inspectorHandle.addEventListener("peal-collapse", () => {
      inspectorCollapses += 1;
    });

    inspectorHandle.dispatchEvent(
      new win.PointerEvent("pointerdown", { button: 0, clientX: 700, pointerId: 15 }),
    );
    // Moving right by +250 shrinks width to 360 - 250 = 110 <= 120
    win.dispatchEvent(new win.PointerEvent("pointermove", { clientX: 950, pointerId: 15 }));
    expect(inspectorCollapses).toBe(1);
    expect(doc.documentElement.getAttribute("data-resizing")).toBeNull();
    expect(doc.documentElement.getAttribute("data-resizing-continuous")).toBeNull();
    expect(doc.documentElement.style.getPropertyValue("--peal-inspector-width")).toBe("360px");
    expect(win.localStorage.getItem("peal.inspectorWidth")).toBe("360");
    expect(inspectorHandle.getAttribute("aria-valuenow")).toBe("360");
  });

  it("refcounts :root resizing flags across concurrent handles and cancels window-fallback drags on window blur", () => {
    const win = domWindow!;
    const doc = win.document;

    const sidebarHandle = createResizeHandle(doc);
    sidebarHandle.minWidth = 180;
    sidebarHandle.maxWidth = 420;
    sidebarHandle.defaultWidth = 244;
    sidebarHandle.storageKey = "peal.sidebarWidth";
    sidebarHandle.growDirection = "right";
    sidebarHandle.cssVar = "--peal-sidebar-width";
    sidebarHandle.setPointerCapture = () => {
      throw new Error("no capture");
    };

    const railHandle = createResizeHandle(doc);
    railHandle.minWidth = 48;
    railHandle.maxWidth = 88;
    railHandle.defaultWidth = 48;
    railHandle.snapThreshold = 68;
    railHandle.storageKey = "";
    railHandle.growDirection = "right";
    railHandle.cssVar = "--peal-rail-width";
    railHandle.setPointerCapture = () => {
      throw new Error("no capture");
    };

    doc.body.append(sidebarHandle, railHandle);

    // Start both a continuous drag (sidebar) and a snap drag (rail)
    sidebarHandle.dispatchEvent(
      new win.PointerEvent("pointerdown", { button: 0, clientX: 244, pointerId: 31 }),
    );
    railHandle.dispatchEvent(
      new win.PointerEvent("pointerdown", { button: 0, clientX: 48, pointerId: 32 }),
    );
    expect(doc.documentElement.getAttribute("data-resizing")).toBe("true");
    expect(doc.documentElement.getAttribute("data-resizing-continuous")).toBe("true");

    // Finishing the continuous drag clears data-resizing-continuous while keeping data-resizing active for rail
    win.dispatchEvent(new win.PointerEvent("pointerup", { clientX: 280, pointerId: 31 }));
    expect(doc.documentElement.getAttribute("data-resizing-continuous")).toBeNull();
    expect(doc.documentElement.getAttribute("data-resizing")).toBe("true");

    // Finishing the rail drag clears data-resizing
    win.dispatchEvent(new win.PointerEvent("pointerup", { clientX: 48, pointerId: 32 }));
    expect(doc.documentElement.getAttribute("data-resizing")).toBeNull();

    // Window blur during a window-fallback drag reverts width and clears :root flags
    sidebarHandle.dispatchEvent(
      new win.PointerEvent("pointerdown", { button: 0, clientX: 244, pointerId: 33 }),
    );
    win.dispatchEvent(new win.PointerEvent("pointermove", { clientX: 320, pointerId: 33 }));
    expect(doc.documentElement.style.getPropertyValue("--peal-sidebar-width")).toBe("320px");
    win.dispatchEvent(new win.Event("blur"));
    expect(doc.documentElement.style.getPropertyValue("--peal-sidebar-width")).toBe("244px");
    expect(doc.documentElement.getAttribute("data-resizing")).toBeNull();
    expect(doc.documentElement.getAttribute("data-resizing-continuous")).toBeNull();
  });
});
