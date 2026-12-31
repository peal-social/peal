import { springValue, styleEffect } from "motion";

import { prefersStill } from "./motion.ts";

const SPRING = { damping: 30, mass: 0.2, stiffness: 150 };

/** The element leans a tenth of the way toward the pointer, and comes back when it leaves. */
export const startLeaning = (element: HTMLElement): void => {
  const x = springValue<number>(0, SPRING);
  const y = springValue<number>(0, SPRING);

  styleEffect(element, { x, y });

  element.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch" || prefersStill()) {
      return;
    }

    const box = element.getBoundingClientRect();
    x.set((event.clientX - box.left - box.width / 2) * 0.1);
    y.set((event.clientY - box.top - box.height / 2) * 0.1);
  });

  element.addEventListener("pointerleave", () => {
    x.set(0);
    y.set(0);
  });
};
