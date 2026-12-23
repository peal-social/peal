/** Small writes to elements that may not be on the page. */
export const setText = (element: Element | null, text: string): void => {
  if (element !== null) {
    element.textContent = text;
  }
};

export const setHidden = (
  element: HTMLElement | null,
  hidden: boolean
): void => {
  if (element !== null) {
    element.hidden = hidden;
  }
};
