// A workspace refuses a member whose account lacks the two-step
// verification it requires once its owners turned the requirement on
// while a page of it was open: the API's answers are read for that
// refusal (`#api/noticing-refusals.ts`), and the page acts on it
// (`TwoStepRefusalWatch`).

const listeners = new Set<() => void>();

/**
 * Tells whoever listens that the API refused a call for want of two-step
 * verification, so the page shows the notice in place of the workspace.
 */
export const tellTwoStepRefusal = (): void => {
  for (const listener of listeners) {
    listener();
  }
};

/** Listens for such a refusal; answers a way to stop listening. */
export const onTwoStepRefusal = (listener: () => void): (() => void) => {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
};
