import type { Html } from "effect/ui/html";
import { cn } from "#lib/cn";

const SLIDING_TABS_TAG = "peal-sliding-tabs";

const prefersReducedMotion = (): boolean =>
  globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

const registerSlidingTabs = (): void => {
  if (
    typeof globalThis.HTMLElement === "undefined" ||
    typeof globalThis.customElements === "undefined" ||
    globalThis.customElements.get(SLIDING_TABS_TAG) !== undefined
  ) {
    return;
  }

  class PealSlidingTabsElement extends globalThis.HTMLElement {
    #pill: HTMLSpanElement | null = null;
    #mutationObserver: MutationObserver | null = null;
    #resizeObserver: ResizeObserver | null = null;
    #hasMeasured = false;
    #lastX = -1;
    #lastW = -1;

    constructor() {
      super();
      const shadow = this.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = `
        :host {
          position: relative;
          display: inline-flex;
          align-items: center;
          gap: 2px;
        }
        .pill {
          position: absolute;
          top: 0;
          left: 0;
          z-index: 0;
          border-radius: 5px;
          background-color: var(--peal-surface-tab-active);
          box-shadow: var(--peal-shadow-pill-ring-active);
          pointer-events: none;
          opacity: 0;
          will-change: transform, width;
          transition:
            transform 280ms cubic-bezier(0.22, 1, 0.36, 1),
            width 280ms cubic-bezier(0.22, 1, 0.36, 1),
            opacity 160ms ease-out;
        }
        ::slotted([role="tab"]) {
          position: relative;
          z-index: 1;
        }
        @media (prefers-reduced-motion: reduce) {
          .pill {
            transition: none;
          }
        }
      `;
      const pill = document.createElement("span");
      pill.className = "pill";
      pill.setAttribute("aria-hidden", "true");
      const slot = document.createElement("slot");
      slot.addEventListener("slotchange", () => {
        this.#sync(this.#hasMeasured);
      });
      shadow.append(style, pill, slot);
      this.#pill = pill;
    }

    connectedCallback(): void {
      this.#sync(false);

      this.#mutationObserver = new MutationObserver(() => {
        this.#sync(true);
      });
      this.#mutationObserver.observe(this, {
        subtree: true,
        attributes: true,
        attributeFilter: ["aria-selected"],
        childList: true,
      });

      if (typeof globalThis.ResizeObserver !== "undefined") {
        let lastHostWidth = this.getBoundingClientRect().width;
        this.#resizeObserver = new globalThis.ResizeObserver(() => {
          const nextWidth = this.getBoundingClientRect().width;
          // Only re-snap on real container resize (> 2px), never cancel an active tab glide.
          if (Math.abs(nextWidth - lastHostWidth) > 2) {
            lastHostWidth = nextWidth;
            this.#sync(false);
          }
        });
        this.#resizeObserver.observe(this);
      }
    }

    disconnectedCallback(): void {
      this.#mutationObserver?.disconnect();
      this.#mutationObserver = null;
      this.#resizeObserver?.disconnect();
      this.#resizeObserver = null;
      this.#hasMeasured = false;
      this.#lastX = -1;
      this.#lastW = -1;
    }

    #sync(animate: boolean): void {
      const pill = this.#pill;
      if (pill === null) {
        return;
      }
      const active = this.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      if (active === null) {
        pill.style.opacity = "0";
        return;
      }

      const hostRect = this.getBoundingClientRect();
      const tabRect = active.getBoundingClientRect();
      if (tabRect.width === 0) {
        pill.style.opacity = "0";
        return;
      }

      const x = Math.round((tabRect.left - hostRect.left) * 100) / 100;
      const y = Math.round((tabRect.top - hostRect.top) * 100) / 100;
      const w = Math.round(tabRect.width * 100) / 100;
      const h = Math.round(tabRect.height * 100) / 100;

      if (this.#hasMeasured && x === this.#lastX && w === this.#lastW) {
        return;
      }

      const shouldAnimate = animate && this.#hasMeasured && !prefersReducedMotion();

      if (!shouldAnimate) {
        pill.style.transition = "none";
      }
      pill.style.width = `${w}px`;
      pill.style.height = `${h}px`;
      pill.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      pill.style.opacity = "1";

      if (!shouldAnimate) {
        pill.getBoundingClientRect();
        pill.style.transition = "";
      }

      this.#lastX = x;
      this.#lastW = w;
      this.#hasMeasured = true;
    }
  }

  globalThis.customElements.define(SLIDING_TABS_TAG, PealSlidingTabsElement);
};

registerSlidingTabs();

/**
 * Reusable segmented tablist container with a Shadow-DOM gliding active pill.
 * Keeps light DOM untouched for Effect UI reconciliation and glides smoothly on every tab change.
 */
export const SlidingTabList = <Msg>(
  h: Html.H<Msg>,
  options: { readonly label: string; readonly class?: string | undefined },
) => {
  registerSlidingTabs();
  return h.el(SLIDING_TABS_TAG).attrs({
    role: "tablist",
    "aria-label": options.label,
    class: cn("relative inline-flex items-center gap-0.5", options.class),
  });
};
