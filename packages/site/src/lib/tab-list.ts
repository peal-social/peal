const TAB_STEP = new Map([
  ["ArrowLeft", -1],
  ["ArrowRight", 1],
]);

/** Shows one panel at a time, and moves between tabs with the arrow keys. Tabs and panels go in pairs. */
export const wireTabList = (
  root: HTMLElement,
  signal: AbortSignal,
  onShow: (panel: HTMLElement) => void = () => {
    // Most tab lists have nothing to reset.
  }
): void => {
  const tabs = [...root.querySelectorAll<HTMLButtonElement>("[role=tab]")];
  const panels = [...root.querySelectorAll<HTMLElement>("[role=tabpanel]")];

  const select = (selected: number): void => {
    for (const [index, tab] of tabs.entries()) {
      tab.setAttribute("aria-selected", String(index === selected));
      tab.tabIndex = index === selected ? 0 : -1;
    }

    for (const [index, panel] of panels.entries()) {
      panel.hidden = index !== selected;
      onShow(panel);
    }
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
        const step = TAB_STEP.get(event.key);

        if (step === undefined) {
          return;
        }

        event.preventDefault();
        const next = (index + step + tabs.length) % tabs.length;
        select(next);
        tabs[next]?.focus();
      },
      { signal }
    );
  }
};
