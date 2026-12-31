import { frame } from "motion";

import { play } from "./motion.ts";

/** Still on its way up, but closed as far as the reader is concerned. */
const isOpen = (item: HTMLDetailsElement): boolean =>
  item.open && item.dataset["closing"] === undefined;

/** What is on screen now, also halfway through a move. */
const looksOf = (
  item: HTMLDetailsElement,
  body: HTMLElement
): { readonly height: number; readonly opacity: number } =>
  item.open
    ? {
        height: body.offsetHeight,
        opacity: Number(getComputedStyle(body).opacity),
      }
    : { height: 0, opacity: 0 };

/** The height to go to. For the full one, the browser has to lay the body out. */
const heightAfter = (
  item: HTMLDetailsElement,
  body: HTMLElement,
  open: boolean
): number => {
  if (!open) {
    return 0;
  }

  item.open = true;
  body.style.height = "auto";

  return body.offsetHeight;
};

/** Hands the item back to the browser once its body has arrived or left. */
const finish = (
  item: HTMLDetailsElement,
  body: HTMLElement,
  open: boolean
): void => {
  // Motion may still write its last frame. After it, the browser can size the text again.
  frame.postRender(() => {
    body.removeAttribute("style");
  });

  item.open = open;
  body.inert = false;
  delete item.dataset["closing"];
};

/**
 * Opens or closes a `<details>` by the height and opacity of what follows its summary. A second
 * call takes over from where the first one is.
 */
export const slideDetails = async (
  item: HTMLDetailsElement,
  open: boolean
): Promise<void> => {
  const body = item.querySelector<HTMLElement>(":scope > summary + *");

  if (body === null || isOpen(item) === open) {
    return;
  }

  const { height, opacity } = looksOf(item, body);

  item.toggleAttribute("data-closing", !open);
  body.inert = !open;

  const to = heightAfter(item, body, open);

  // Motion starts on the next frame. Until then the full height must not show.
  body.style.height = `${String(height)}px`;
  body.style.opacity = String(opacity);

  await play(
    body,
    {
      height: [`${String(height)}px`, `${String(to)}px`],
      opacity: [opacity, Number(open)],
    },
    { duration: 0.3, ease: [0.25, 0.1, 0.35, 1] }
  );

  if (isOpen(item) !== open) {
    return;
  }

  finish(item, body, open);
};

/** The browser hides a named item as soon as another opens, so this one has no name while it closes. */
const close = async (item: HTMLDetailsElement, name: string): Promise<void> => {
  item.name = "";
  await slideDetails(item, false);

  if (!item.open) {
    item.name = name;
  }
};

interface Named {
  readonly item: HTMLDetailsElement;
  readonly name: string;
}

/** Items without a name open on their own. */
const closeOthers = (all: readonly Named[], name: string): void => {
  if (name === "") {
    return;
  }

  const others = all.filter((other) => other.name === name);

  for (const { item } of others) {
    if (isOpen(item)) {
      void close(item, name);
    }
  }
};

/**
 * Animates each `<details>` when its summary is used. Items that share a name still open one at a
 * time, and the one that closes moves together with the one that opens.
 */
export const animateDetails = (items: Iterable<HTMLDetailsElement>): void => {
  const all = [...items].map((item) => ({ item, name: item.name }));

  for (const { item, name } of all) {
    item.querySelector("summary")?.addEventListener("click", (event) => {
      event.preventDefault();

      if (isOpen(item)) {
        void close(item, name);

        return;
      }

      closeOthers(all, name);
      item.name = name;
      void slideDetails(item, true);
    });
  }
};
