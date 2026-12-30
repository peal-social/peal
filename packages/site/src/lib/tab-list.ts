/** Where a key moves in a list of tabs, or undefined when the key does nothing here. */
const tabForKey = (
  key: string,
  index: number,
  count: number
): number | undefined =>
  new Map([
    ["ArrowLeft", (index - 1 + count) % count],
    ["ArrowRight", (index + 1) % count],
    ["End", count - 1],
    ["Home", 0],
  ]).get(key);

/**
 * Shows one panel at a time, and moves between tabs with the arrow keys, Home, and End. Tabs and
 * panels go in pairs. The panels stay in place so they can cross-fade: a hidden one is inert.
 */
export const wireTabList = (
  root: HTMLElement,
  signal: AbortSignal,
  onSelect: (selected: number) => void
): ((selected: number) => void) => {
  const tabs = [...root.querySelectorAll<HTMLButtonElement>("[role=tab]")];
  const panels = [...root.querySelectorAll<HTMLElement>("[role=tabpanel]")];

  const select = (selected: number): void => {
    for (const [index, tab] of tabs.entries()) {
      tab.setAttribute("aria-selected", String(index === selected));
      tab.tabIndex = index === selected ? 0 : -1;
    }

    for (const [index, panel] of panels.entries()) {
      panel.inert = index !== selected;
    }

    onSelect(selected);
  };

  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener(
      "click",
      () => {
        select(index);
      },
      { signal }
    );

    tab.addEventListener(
      "keydown",
      (event) => {
        const next = tabForKey(event.key, index, tabs.length);

        if (next !== undefined) {
          event.preventDefault();
          select(next);
          tabs[next]?.focus();
        }
      },
      { signal }
    );
  }

  return select;
};
