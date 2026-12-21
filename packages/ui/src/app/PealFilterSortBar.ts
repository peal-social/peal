import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import type { PealIconNode } from "./PealIcon.ts";
import { PealIcon, pealIcons } from "./PealIcon.ts";
import { PealSwitch } from "./PealSwitch.ts";

export interface PealFilterSelectOption {
  readonly count?: number;
  readonly dotClass?: string;
  readonly label: string;
  readonly value: string;
}

export interface PealFilterControl<M> {
  readonly activeLabel?: string;
  readonly icon?: PealIconNode;
  readonly id: string;
  readonly label: string;
  readonly onChange: (value: string) => M;
  readonly onClear?: M;
  readonly options: readonly PealFilterSelectOption[];
  readonly value: string;
}

export interface PealSortControl<M> {
  readonly id: string;
  readonly label?: string;
  readonly onChange: (value: string) => M;
  readonly options: readonly PealFilterSelectOption[];
  readonly value: string;
}

export interface PealDisplayViewOption<M> {
  readonly active: boolean;
  readonly icon: PealIconNode;
  readonly id: string;
  readonly label: string;
  readonly onSelect: M;
}

export interface PealDisplayToggleOption<M> {
  readonly checked: boolean;
  readonly id: string;
  readonly label: string;
  readonly onToggle: (checked: boolean) => M;
}

export interface PealDisplayPropertyOption<M> {
  readonly active: boolean;
  readonly id: string;
  readonly label: string;
  readonly onToggle: M;
}

export interface PealDisplayMenuConfig<M> {
  readonly isDirty?: boolean;
  readonly onReset?: M;
  readonly ordering?: PealSortControl<M>;
  readonly properties?: readonly PealDisplayPropertyOption<M>[];
  readonly toggles?: readonly PealDisplayToggleOption<M>[];
  readonly viewModes?: readonly PealDisplayViewOption<M>[];
}

export type PealFilterBarMenu = "filter" | "display";

export interface PealFilterSortBarOptions<
  M,
  R extends View.Children<M> = [],
  L extends View.Children<M> = [],
> {
  readonly activeFilterCategory?: string | null;
  readonly className?: string;
  readonly display?: PealDisplayMenuConfig<M>;
  readonly filterQuery?: string;
  readonly filters?: readonly PealFilterControl<M>[];
  readonly leftActions?: L;
  readonly onBackFilterCategory?: M;
  readonly onChangeFilterQuery?: (query: string) => M;
  readonly onChangeSearch?: (value: string) => M;
  readonly onClearAll?: M;
  readonly onCloseMenu?: M;
  readonly onOpenFilterCategory?: (filterId: string) => M;
  readonly onToggleMenu?: (menu: PealFilterBarMenu) => M;
  readonly openMenu?: PealFilterBarMenu | null;
  readonly rightActions?: R;
  readonly searchAriaLabel?: string;
  readonly searchPlaceholder?: string;
  readonly searchValue?: string;
}

const renderSearchIcon = <M>(h: Html.H<M>) =>
  PealIcon(
    h,
    pealIcons.search,
    "pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground",
  );

const renderFilterIcon = <M>(h: Html.H<M>) =>
  PealIcon(h, pealIcons.listFilter, "h-3.5 w-3.5 shrink-0 text-muted-foreground");

const renderDisplayIcon = <M>(h: Html.H<M>) =>
  PealIcon(h, pealIcons.slidersHorizontal, "h-3.5 w-3.5 shrink-0 text-muted-foreground");

const renderSortIcon = <M>(h: Html.H<M>) =>
  PealIcon(h, pealIcons.arrowUpDown, "h-3.5 w-3.5 shrink-0 text-muted-foreground");

const renderChevron = <M>(h: Html.H<M>) =>
  PealIcon(h, pealIcons.chevronDown, "h-3.5 w-3.5 shrink-0 text-muted-foreground");

const renderChevronRight = <M>(h: Html.H<M>) =>
  PealIcon(h, pealIcons.chevronRight, "h-3.5 w-3.5 shrink-0 text-muted-foreground");

const renderBackIcon = <M>(h: Html.H<M>) =>
  PealIcon(h, pealIcons.chevronLeft, "h-3.5 w-3.5 shrink-0");

const renderCheck = <M>(h: Html.H<M>) =>
  PealIcon(h, pealIcons.check, "h-3.5 w-3.5 shrink-0 text-foreground", 2);

/**
 * Reusable calm toolbar with left-aligned Search / view tabs and right-aligned 2-level searchable
 * Filter + Display (view modes, ordering, toggles, display properties) popovers, plus interactive
 * structured active filter chips.
 */
export const PealFilterSortBar = <
  M,
  R extends View.Children<M> = [],
  L extends View.Children<M> = [],
>(
  h: Html.H<M>,
  options: PealFilterSortBarOptions<M, R, L>,
) => {
  const filters = options.filters ?? [];
  const activeChips = filters.filter((filter) => filter.activeLabel !== undefined);
  const {
    display,
    onBackFilterCategory,
    onChangeFilterQuery,
    onChangeSearch,
    onCloseMenu,
    onOpenFilterCategory,
    onToggleMenu,
  } = options;
  const openMenu = options.openMenu ?? null;
  const usePopovers = onToggleMenu !== undefined && onCloseMenu !== undefined;
  const useDrilldown = onOpenFilterCategory !== undefined && onBackFilterCategory !== undefined;
  const activeCategory =
    useDrilldown &&
    options.activeFilterCategory !== undefined &&
    options.activeFilterCategory !== null
      ? (filters.find((f) => f.id === options.activeFilterCategory) ?? null)
      : null;
  const filterQuery = (options.filterQuery ?? "").trim().toLowerCase();

  const renderFilterOptionRow = (filter: PealFilterControl<M>, opt: PealFilterSelectOption) => {
    const selected = filter.value === opt.value;

    return h.button
      .key(`${filter.id}-${opt.value}`)
      .attrs({
        "aria-selected": selected ? "true" : "false",
        role: "option",
        type: "button",
      })
      .class(
        cx(
          "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
          selected
            ? "bg-muted font-medium text-foreground"
            : "text-zinc-700 hover:bg-muted/70 hover:text-foreground dark:text-zinc-300",
        ),
      )
      .on("click", filter.onChange(opt.value))
      .children(
        h.span
          .class("flex min-w-0 items-center gap-2 truncate")
          .children(
            opt.dotClass !== undefined &&
              h.span
                .attr("aria-hidden", "true")
                .class(`h-2 w-2 shrink-0 rounded-full ${opt.dotClass}`),
            h.span.class("truncate").children(opt.label),
          ),
        h.span
          .class("inline-flex shrink-0 items-center gap-1.5")
          .children(
            opt.count !== undefined &&
              h.span
                .class("text-[11px] tabular-nums text-muted-foreground")
                .children(String(opt.count)),
            selected && renderCheck(h),
          ),
      );
  };

  const renderFilterPopoverBody = () => {
    if (onOpenFilterCategory === undefined || onBackFilterCategory === undefined) {
      return null;
    }

    if (activeCategory !== null) {
      const visibleOptions =
        filterQuery.length === 0
          ? activeCategory.options
          : activeCategory.options.filter((opt) => opt.label.toLowerCase().includes(filterQuery));

      return h.div.class("w-64 overflow-hidden").children(
        h.div
          .class(
            "flex items-center gap-1.5 border-b border-border px-2.5 py-2 focus-within:ring-2 focus-within:ring-inset focus-within:ring-zinc-900/15 dark:focus-within:ring-zinc-400/25",
          )
          .children(
            h.button
              .attrs({
                "aria-label": "Back to filter categories",
                "data-slot": "icon-button",
                type: "button",
              })
              .class(
                "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
              )
              .on("click", onBackFilterCategory)
              .children(renderBackIcon(h)),
            onChangeFilterQuery !== undefined
              ? h.input
                  .attrs({
                    "aria-label": `Search ${activeCategory.label} options`,
                    "data-slot": "input",
                    name: "filter-option-search",
                    placeholder: `${activeCategory.label}…`,
                    type: "search",
                  })
                  .class(
                    "min-w-0 flex-1 bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none",
                  )
                  .value(options.filterQuery ?? "")
                  .on("input", ({ value }) => onChangeFilterQuery(value))
              : h.span
                  .class("flex-1 text-[13px] font-medium text-foreground")
                  .children(activeCategory.label),
          ),
        h.div
          .attrs({ "aria-label": activeCategory.label, role: "listbox" })
          .class("max-h-72 space-y-0.5 overflow-y-auto p-1.5")
          .children(
            visibleOptions.length === 0
              ? h.p
                  .class("px-2.5 py-4 text-center text-xs text-muted-foreground")
                  .children("No matching options.")
              : visibleOptions.map((opt) => renderFilterOptionRow(activeCategory, opt)),
          ),
      );
    }

    const visibleCategories =
      filterQuery.length === 0
        ? filters
        : filters.filter(
            (f) =>
              f.label.toLowerCase().includes(filterQuery) ||
              f.options.some((opt) => opt.label.toLowerCase().includes(filterQuery)),
          );

    return h.div.class("w-64 overflow-hidden").children(
      h.div
        .class(
          "flex items-center gap-2 border-b border-border px-3 py-2 focus-within:ring-2 focus-within:ring-inset focus-within:ring-zinc-900/15 dark:focus-within:ring-zinc-400/25",
        )
        .children(
          onChangeFilterQuery !== undefined
            ? h.input
                .attrs({
                  "aria-label": "Filter categories",
                  "data-slot": "input",
                  name: "filter-category-search",
                  placeholder: "Filter…",
                  type: "search",
                })
                .class(
                  "min-w-0 flex-1 bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none",
                )
                .value(options.filterQuery ?? "")
                .on("input", ({ value }) => onChangeFilterQuery(value))
            : h.span.class("flex-1 text-[13px] text-muted-foreground").children("Filter…"),
          h.kbd
            .attr("aria-hidden", "true")
            .class(
              "inline-flex h-5 min-w-5 items-center justify-center rounded border border-border bg-sidebar px-1 font-mono text-[11px] text-muted-foreground",
            )
            .children("F"),
        ),
      h.div
        .attrs({ "aria-label": "Filter categories", role: "listbox" })
        .class("max-h-72 space-y-0.5 overflow-y-auto p-1.5")
        .children(
          visibleCategories.length === 0
            ? h.p
                .class("px-2.5 py-4 text-center text-xs text-muted-foreground")
                .children("No matching filters.")
            : visibleCategories.map((filter) =>
                h.button
                  .key(`filter-cat-${filter.id}`)
                  .attrs({ "aria-selected": "false", role: "option", type: "button" })
                  .class(
                    "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
                  )
                  .on("click", onOpenFilterCategory(filter.id))
                  .children(
                    h.span
                      .class("flex min-w-0 items-center gap-2.5")
                      .children(
                        PealIcon(
                          h,
                          filter.icon ?? pealIcons.listFilter,
                          "h-4 w-4 shrink-0 text-muted-foreground",
                        ),
                        h.span.class("truncate font-medium").children(filter.label),
                      ),
                    h.span
                      .class("inline-flex shrink-0 items-center gap-1.5")
                      .children(
                        filter.activeLabel !== undefined &&
                          h.span
                            .class(
                              "rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-foreground",
                            )
                            .children(filter.activeLabel),
                        renderChevronRight(h),
                      ),
                  ),
              ),
        ),
    );
  };

  return h.div.class(cx("space-y-2.5", options.className)).children(
    usePopovers &&
      openMenu !== null &&
      h.div
        .attrs({ "aria-hidden": "true" })
        .class("fixed inset-0 z-30 bg-transparent")
        .on("click", onCloseMenu),

    h.div.class("flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between").children(
      // Left: optional leftActions (e.g. List/Calendar tabs) + Search input
      h.div.class("flex flex-wrap items-center gap-2").children(
        options.leftActions !== undefined && options.leftActions,
        onChangeSearch !== undefined &&
          h.div.class("relative w-full sm:w-64").children(
            renderSearchIcon(h),
            h.input
              .attrs({
                "aria-label": options.searchAriaLabel ?? options.searchPlaceholder ?? "Search",
                "data-slot": "input",
                name: "search",
                placeholder: options.searchPlaceholder ?? "Search…",
                type: "search",
              })
              .class(
                "h-9 w-full rounded-full border border-gray-200 bg-white pr-3.5 pl-8.5 text-[13px] text-foreground placeholder:text-muted-foreground transition-colors hover:border-gray-300 focus:border-[#415eee] focus:outline-none focus:ring-2 focus:ring-[#415eee]/15 dark:border-obsidian-700 dark:bg-obsidian-800 dark:hover:border-obsidian-600 dark:focus:border-[#415eee]",
              )
              .value(options.searchValue ?? "")
              .on("input", ({ value }) => onChangeSearch(value)),
          ),
      ),

      // Right: Filter popover + Display popover (or standalone Sort) + optional rightActions
      h.div.class("relative flex flex-wrap items-center justify-end gap-2").children(
        filters.length > 0 &&
          usePopovers &&
          (openMenu === "filter"
            ? h.div.class("inline-flex sm:relative").on(
                "keydown",
                ({ key }) => {
                  if (key !== "Escape") {
                    return undefined;
                  }

                  if (activeCategory !== null && onBackFilterCategory !== undefined) {
                    return onBackFilterCategory;
                  }

                  return onCloseMenu;
                },
                { preventDefault: true },
              )
            : h.div.class("inline-flex sm:relative")
          ).children(
            h.button
              .attrs({
                "aria-expanded": openMenu === "filter" ? "true" : "false",
                "aria-haspopup": "dialog",
                type: "button",
              })
              .class(
                cx(
                  "inline-flex h-9 items-center gap-2 rounded-full border bg-white px-3.5 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#415eee]/30 dark:bg-obsidian-800 cursor-pointer",
                  activeChips.length > 0 || openMenu === "filter"
                    ? "border-[#415eee]/60 text-foreground dark:border-[#415eee]"
                    : "border-gray-200 text-foreground hover:border-gray-300 hover:bg-gray-50 dark:border-obsidian-700 dark:hover:border-obsidian-600 dark:hover:bg-obsidian-700",
                ),
              )
              .on("click", onToggleMenu("filter"))
              .children(
                renderFilterIcon(h),
                h.span.children("Filter"),
                activeChips.length > 0 &&
                  h.span
                    .class(
                      "inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-foreground px-1 text-[10px] font-semibold tabular-nums text-background",
                    )
                    .children(String(activeChips.length)),
                renderChevron(h),
              ),
            openMenu === "filter" &&
              h.div
                .attrs({ "aria-label": "Filter options", role: "dialog" })
                .class(
                  "absolute top-full right-0 z-40 mt-1.5 max-w-[calc(100vw-2rem)] rounded-2xl border border-gray-200 bg-white shadow-xl shadow-black/10 dark:border-obsidian-700 dark:bg-obsidian-900 dark:shadow-black/60",
                )
                .children(renderFilterPopoverBody()),
          ),

        // Reusable Display popover (View modes + Ordering + Toggles + Display Properties)
        display !== undefined &&
          usePopovers &&
          (openMenu === "display"
            ? h.div
                .class("inline-flex sm:relative")
                .on("keydown", ({ key }) => (key === "Escape" ? onCloseMenu : undefined), {
                  preventDefault: true,
                })
            : h.div.class("inline-flex sm:relative")
          ).children(
            h.button
              .attrs({
                "aria-expanded": openMenu === "display" ? "true" : "false",
                "aria-haspopup": "dialog",
                type: "button",
              })
              .class(
                cx(
                  "inline-flex h-9 items-center gap-2 rounded-full border bg-white px-3.5 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#415eee]/30 dark:bg-obsidian-800 cursor-pointer",
                  openMenu === "display" || display.isDirty === true
                    ? "border-[#415eee]/60 text-foreground dark:border-[#415eee]"
                    : "border-gray-200 text-foreground hover:border-gray-300 hover:bg-gray-50 dark:border-obsidian-700 dark:hover:border-obsidian-600 dark:hover:bg-obsidian-700",
                ),
              )
              .on("click", onToggleMenu("display"))
              .children(
                renderDisplayIcon(h),
                h.span.children("Display"),
                display.isDirty === true &&
                  h.span.attr("aria-hidden", "true").class("h-1.5 w-1.5 rounded-full bg-[#415eee]"),
                renderChevron(h),
              ),
            openMenu === "display" &&
              h.div
                .attrs({ "aria-label": "Display options", role: "dialog" })
                .class(
                  "absolute top-full right-0 z-40 mt-1.5 w-80 max-w-[calc(100vw-2rem)] divide-y divide-gray-200 overflow-hidden rounded-2xl border border-gray-200 bg-white text-[13px] shadow-xl shadow-black/10 dark:divide-obsidian-700 dark:border-obsidian-700 dark:bg-obsidian-900 dark:shadow-black/60",
                )
                .children(
                  // Section 1: Visual View Mode Cards
                  display.viewModes !== undefined &&
                    display.viewModes.length > 0 &&
                    h.div
                      .class(
                        cx(
                          "grid gap-2 p-3",
                          display.viewModes.length === 3 ? "grid-cols-3" : "grid-cols-2",
                        ),
                      )
                      .children(
                        display.viewModes.map((mode) =>
                          h.button
                            .key(`display-mode-${mode.id}`)
                            .attrs({
                              "aria-pressed": mode.active ? "true" : "false",
                              type: "button",
                            })
                            .class(
                              cx(
                                "flex h-15 flex-col items-center justify-center gap-1 rounded-lg border text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
                                mode.active
                                  ? "border-[#415eee] bg-[#415eee]/8 text-[#2840bd] dark:border-[#6c83f3] dark:bg-[#415eee]/18 dark:text-[#c3cffc]"
                                  : "border-border bg-background text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                              ),
                            )
                            .on("click", mode.onSelect)
                            .children(
                              PealIcon(
                                h,
                                mode.icon,
                                cx(
                                  "h-4 w-4",
                                  mode.active
                                    ? "text-[#415eee] dark:text-[#c3cffc]"
                                    : "text-muted-foreground",
                                ),
                              ),
                              mode.label,
                            ),
                        ),
                      ),

                  // Section 2: Ordering row
                  display.ordering !== undefined &&
                    h.div.class("flex items-center justify-between gap-3 px-4 py-3").children(
                      h.label
                        .attr("for", display.ordering.id)
                        .class("inline-flex items-center gap-2 font-medium text-foreground")
                        .children(renderSortIcon(h), display.ordering.label ?? "Ordering"),
                      h.div.class("relative inline-flex items-center").children(
                        h.select
                          .attrs({ "data-slot": "select", id: display.ordering.id })
                          .class(
                            "h-8 appearance-none rounded-md border border-border bg-background pr-7 pl-2.5 text-xs font-medium text-foreground transition-colors hover:border-zinc-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 dark:hover:border-zinc-700 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
                          )
                          .value(display.ordering.value)
                          .on("change", ({ value }) => display.ordering?.onChange(value))
                          .children(
                            display.ordering.options.map((opt) =>
                              h.option
                                .key(`${display.ordering?.id ?? "ord"}-${opt.value}`)
                                .attr("value", opt.value)
                                .class("bg-card text-foreground")
                                .children(opt.label),
                            ),
                          ),
                        h.span
                          .attr("aria-hidden", "true")
                          .class("pointer-events-none absolute top-1/2 right-2 -translate-y-1/2")
                          .children(renderChevron(h)),
                      ),
                    ),

                  // Section 3: Toggle switches
                  display.toggles !== undefined &&
                    display.toggles.length > 0 &&
                    h.div.class("space-y-3 px-4 py-3").children(
                      display.toggles.map((toggle) =>
                        PealSwitch(h, {
                          align: "right",
                          checked: toggle.checked,
                          label: toggle.label,
                          name: `display-toggle-${toggle.id}`,
                          onToggle: toggle.onToggle,
                        }),
                      ),
                    ),

                  // Section 4: Display Properties pills
                  display.properties !== undefined &&
                    display.properties.length > 0 &&
                    h.div.class("space-y-2.5 p-4").children(
                      h.p
                        .class(
                          "text-[11px] font-medium uppercase tracking-wider text-muted-foreground",
                        )
                        .children("Display Properties"),
                      h.div.class("flex flex-wrap gap-1.5").children(
                        display.properties.map((prop) =>
                          h.button
                            .key(`display-prop-${prop.id}`)
                            .attrs({
                              "aria-pressed": prop.active ? "true" : "false",
                              type: "button",
                            })
                            .class(
                              cx(
                                "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
                                prop.active
                                  ? "border-border bg-background text-foreground shadow-2xs"
                                  : "border-transparent bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
                              ),
                            )
                            .on("click", prop.onToggle)
                            .children(prop.label),
                        ),
                      ),
                    ),

                  // Optional Reset footer when display config differs from defaults
                  display.isDirty === true &&
                    display.onReset !== undefined &&
                    h.div
                      .class("flex items-center justify-end bg-sidebar px-4 py-2.5")
                      .children(
                        h.button
                          .attrs({ type: "button" })
                          .class(
                            "rounded-sm text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
                          )
                          .on("click", display.onReset)
                          .children("Reset to default"),
                      ),
                ),
          ),

        options.rightActions !== undefined && options.rightActions,
      ),
    ),

    // Active structured filter pills (`[Icon] Category | is | Value (clickable) | ×` + `Clear filters`)
    activeChips.length > 0 &&
      h.div.class("flex flex-wrap items-center justify-between gap-2").children(
        h.div.class("flex flex-wrap items-center gap-2").children(
          activeChips.map((chip) => {
            const hasClear = chip.onClear !== undefined;

            return h.span
              .key(`chip-${chip.id}`)
              .class(
                "inline-flex items-center rounded-lg border border-border bg-card text-xs shadow-2xs",
              )
              .children(
                h.span
                  .class(
                    "inline-flex items-center gap-1.5 rounded-l-[7px] border-r border-border bg-sidebar px-2.5 py-1.5 font-medium text-foreground",
                  )
                  .children(
                    PealIcon(
                      h,
                      chip.icon ?? pealIcons.listFilter,
                      "h-3.5 w-3.5 shrink-0 text-muted-foreground",
                    ),
                    chip.label,
                  ),
                h.span
                  .class("border-r border-border px-2 py-1.5 text-muted-foreground")
                  .children("is"),
                onOpenFilterCategory !== undefined
                  ? h.button
                      .attrs({
                        "aria-label": `Change ${chip.label} filter`,
                        type: "button",
                      })
                      .class(
                        cx(
                          "px-2.5 py-1.5 font-medium text-foreground transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
                          !hasClear && "rounded-r-[7px]",
                        ),
                      )
                      .on("click", onOpenFilterCategory(chip.id))
                      .children(chip.activeLabel ?? "")
                  : h.span
                      .class(
                        cx(
                          "px-2.5 py-1.5 font-medium text-foreground",
                          !hasClear && "rounded-r-[7px]",
                        ),
                      )
                      .children(chip.activeLabel ?? ""),
                hasClear &&
                  chip.onClear !== undefined &&
                  h.button
                    .attrs({
                      "aria-label": `Clear ${chip.label} filter`,
                      "data-slot": "filter-chip-remove",
                      type: "button",
                    })
                    .class(
                      "inline-flex h-full items-center justify-center rounded-r-[7px] border-l border-border px-2 py-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
                    )
                    .on("click", chip.onClear)
                    .children(PealIcon(h, pealIcons.x, "h-3 w-3")),
              );
          }),
        ),
        options.onClearAll !== undefined &&
          h.button
            .attrs({ type: "button" })
            .class(
              "rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
            )
            .on("click", options.onClearAll)
            .children("Clear filters"),
      ),
  );
};
