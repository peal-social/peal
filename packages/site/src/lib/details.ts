import { frame } from "motion";

import { play } from "./motion.ts";

/** Still on its way up, but closed as far as the reader is concerned. */
const isOpen = (item: HTMLDetailsElement): boolean =>
  item.open && item.dataset["closing"] === undefined;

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

  const height = item.open ? body.offsetHeight : 0;
  const opacity = item.open ? Number(getComputedStyle(body).opacity) : 0;

  item.toggleAttribute("data-closing", !open);
  body.inert = !open;

  if (open) {
    item.open = true;
    body.style.height = "auto";
  }

  const to = open ? body.offsetHeight : 0;

  // Motion starts on the next frame. Until then the full height must not show.
  body.style.height = `${String(height)}px`;
  body.style.opacity = String(opacity);

  await play(
    body,
    {
      height: [`${String(height)}px`, `${String(to)}px`],
      opacity: [opacity, open ? 1 : 0],
    },
    { duration: 0.3, ease: [0.25, 0.1, 0.35, 1] }
  );

  if (isOpen(item) !== open) {
    return;
  }

  // Motion may still write its last frame. After it, the browser can size the text again.
  frame.postRender(() => {
    body.removeAttribute("style");
  });

  if (!open) {
    item.open = false;
    body.inert = false;
    delete item.dataset["closing"];
  }
};

/** The browser hides a named item as soon as another opens, so this one has no name while it closes. */
const close = async (item: HTMLDetailsElement, name: string): Promise<void> => {
  item.name = "";
  await slideDetails(item, false);

  if (!item.open) {
    item.name = name;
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

      for (const other of all) {
        if (name !== "" && other.name === name && isOpen(other.item)) {
          void close(other.item, name);
        }
      }

      item.name = name;
      void slideDetails(item, true);
    });
  }
};
