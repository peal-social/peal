const startLeaning = async (element: HTMLElement): Promise<void> => {
  const spring = await import("./lean-spring.ts");
  spring.startLeaning(element);
};

/**
 * An element that leans toward the pointer. The spring is heavy for one card, so it loads when the
 * pointer first comes into the part of the page around it.
 */
export const leanToPointer = (element: HTMLElement, around: Element): void => {
  around.addEventListener(
    "pointerenter",
    () => {
      void startLeaning(element);
    },
    { once: true }
  );
};
