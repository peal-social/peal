import { Effect, Queue, Schema, Stream } from "effect";
import { Command, Component, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Accordion, AccordionItem } from "effect/ui/kit";
import {
  ArrowRight,
  ChevronDown,
  Menu,
  Monitor,
  Moon,
  Star,
  Sun,
  X,
} from "lucide";

import {
  getThemePreference,
  setThemePreference,
  subscribeTheme,
} from "../lib/theme";
import type { ThemePreference } from "../lib/theme";
import { makeIslandHydrator } from "./astro-client";
import { cx } from "./cx";
import { icon } from "./icon";
import { pealMark } from "./peal-mark";
import { buttonClasses } from "./primitives";
import { uiSiteIcon, uiSiteMark } from "./site-icons";
import { SiteHeaderPropsSchema, markKey } from "./site-types";
import type { SiteMenuGroup, SiteMenuLink, SiteMenuSchema } from "./site-types";

const ThemePreferenceSchema = Schema.Literals(["system", "light", "dark"]);

const SiteHeaderModel = Schema.Struct({
  drawerOpen: Schema.Boolean,
  drawerSections: Schema.Array(Schema.String),
  openMenu: Schema.NullOr(Schema.String),
  previewHref: Schema.NullOr(Schema.String),
  theme: ThemePreferenceSchema,
});

const SiteHeaderMsg = UiSchema.TaggedEnum({
  CloseAll: {},
  CloseDrawer: {},
  DrawerSectionsChanged: { value: Schema.Array(Schema.String) },
  HoverLink: { href: Schema.String },
  OpenDrawer: {},
  SetTheme: { preference: ThemePreferenceSchema },
  SyncTheme: { preference: ThemePreferenceSchema },
  ToggleMenu: { value: Schema.String },
});

type SiteHeaderMsgType = typeof SiteHeaderMsg.Type;

const ApplyThemeCmd = Command.make(
  "PealSiteHeaderSetTheme",
  { args: { preference: ThemePreferenceSchema } },
  ({ preference }) =>
    Effect.sync(() => {
      setThemePreference(preference);

      return Component.noop;
    })
);

const headerGlobalEventsStream = Stream.callback<SiteHeaderMsgType>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      Queue.offerUnsafe(
        queue,
        SiteHeaderMsg.SyncTheme({ preference: getThemePreference() })
      );

      const unsubscribeTheme = subscribeTheme(() => {
        Queue.offerUnsafe(
          queue,
          SiteHeaderMsg.SyncTheme({ preference: getThemePreference() })
        );
      });

      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          Queue.offerUnsafe(queue, SiteHeaderMsg.CloseAll());
        }
      };

      const onPointerDown = (event: PointerEvent) => {
        const { target } = event;

        if (
          target instanceof Element &&
          target.closest("[data-slot='site-header']") === null
        ) {
          Queue.offerUnsafe(queue, SiteHeaderMsg.CloseAll());
        }
      };

      globalThis.addEventListener?.("keydown", onKeyDown);
      globalThis.addEventListener?.("pointerdown", onPointerDown);

      return () => {
        unsubscribeTheme();
        globalThis.removeEventListener?.("keydown", onKeyDown);
        globalThis.removeEventListener?.("pointerdown", onPointerDown);
      };
    }),
    (cleanup) => Effect.sync(cleanup)
  )
);

const navTriggerClass =
  "text-muted-foreground hover:bg-accent hover:text-foreground data-[open]:bg-accent data-[open]:text-foreground focus-visible:ring-ring/50 inline-flex h-8 cursor-pointer items-center gap-1 rounded-[6px] px-2.5 text-sm font-medium outline-none transition-colors focus-visible:ring-3";

const columnsOf = (groups: readonly SiteMenuGroup[]) => {
  const columns: SiteMenuGroup[][] = [];

  for (const group of groups) {
    const last = columns.at(-1);

    if (group.stack === true && last !== undefined) {
      last.push(group);
    } else {
      columns.push([group]);
    }
  }

  return columns;
};

const renderMenuRow = (h: Html.H<SiteHeaderMsgType>, link: SiteMenuLink) =>
  h.a
    .attr("href", link.href)
    .class(
      "hover:bg-accent focus-visible:bg-accent focus-visible:ring-ring/50 flex items-center gap-2.5 rounded-[6px] px-2 py-1.5 text-sm outline-none focus-visible:ring-3"
    )
    .on("pointerenter", () => SiteHeaderMsg.HoverLink({ href: link.href }))
    .on("focus", () => SiteHeaderMsg.HoverLink({ href: link.href }))
    .children(
      h.span
        .class(
          "bg-card border-border text-foreground flex size-8 shrink-0 items-center justify-center rounded-[6px] border"
        )
        .children(
          link.mark === undefined
            ? uiSiteIcon(h, link.icon ?? "globe", "size-4 shrink-0")
            : uiSiteMark(h, link.mark)
        ),
      h.span
        .class("text-foreground font-medium whitespace-nowrap")
        .children(link.title)
    );

const renderDesktopPanel = (
  h: Html.H<SiteHeaderMsgType>,
  menu: typeof SiteMenuSchema.Type,
  previewHref: string | null
) => {
  const allLinks = menu.groups.flatMap((group) => group.links);

  const hoveredLink =
    menu.preview === "rows" && previewHref !== null
      ? allLinks.find((link) => link.href === previewHref)
      : undefined;

  const { feature } = menu;

  return h.div
    .class(
      "bg-popover text-popover-foreground border-border surface-highlight shadow-overlay absolute top-full left-1/2 z-50 mt-2 flex -translate-x-1/2 gap-2 rounded-xl border p-2"
    )
    .children(
      h.div.class("flex gap-2").children(
        ...columnsOf(menu.groups).map((column) =>
          h.div
            .key(column[0]?.label ?? "")
            .class("flex flex-col gap-2")
            .children(
              ...column.map((group) =>
                h.section
                  .key(group.label)
                  .class(
                    cx(
                      "bg-card border-border flex flex-col gap-1 rounded-lg border p-2 last:flex-1",
                      group.columns === 2 ? "w-[26rem]" : "min-w-52"
                    )
                  )
                  .children(
                    h.h2
                      .class("text-muted-foreground px-2 pt-1 text-xs")
                      .children(
                        group.description === undefined
                          ? group.label
                          : h.span.children(
                              h.span
                                .class("text-foreground font-medium")
                                .children(group.label),
                              " ",
                              group.description
                            )
                      ),
                    h.ul
                      .class(
                        group.columns === 2
                          ? "grid grid-cols-2"
                          : "flex flex-col"
                      )
                      .children(
                        ...group.links.map((link) =>
                          h.li.key(link.href).children(renderMenuRow(h, link))
                        )
                      )
                  )
              )
            )
        )
      ),
      feature === undefined
        ? null
        : h.div
            .class(
              "bg-muted border-border flex w-60 shrink-0 flex-col justify-between gap-4 rounded-lg border p-4"
            )
            .children(
              h.div.class("flex flex-col gap-3").children(
                h.span
                  .class(
                    "text-muted-foreground font-mono text-xs tracking-[0.04em] lowercase"
                  )
                  .children(feature.caption),
                feature.marks === undefined || feature.marks.length === 0
                  ? null
                  : h.span.class("flex flex-wrap gap-2").children(
                      ...feature.marks.map((mark) =>
                        h.span
                          .key(markKey(mark))
                          .class(
                            "bg-card border-border text-foreground flex size-9 items-center justify-center rounded-[6px] border"
                          )
                          .children(uiSiteMark(h, mark, "size-4"))
                      )
                    ),
                h.div
                  .class("flex flex-col gap-1")
                  .children(
                    h.span
                      .class("text-foreground text-[15px] font-semibold")
                      .children(
                        hoveredLink?.intro?.headline ??
                          hoveredLink?.title ??
                          feature.title
                      ),
                    h.span
                      .class("text-muted-foreground text-[13px] leading-snug")
                      .children(hoveredLink?.intro?.body ?? feature.description)
                  )
              ),
              menu.footer === undefined
                ? h.a
                    .attr("href", feature.href)
                    .class(
                      "text-brand-text inline-flex w-fit items-center gap-1 text-[13px] font-medium hover:underline hover:underline-offset-4"
                    )
                    .children(
                      feature.caption,
                      icon(h, ArrowRight, "size-3.5 shrink-0")
                    )
                : h.a
                    .attr("href", menu.footer.href)
                    .class(
                      "text-foreground inline-flex w-fit items-center gap-1 text-[13px] font-medium hover:underline hover:underline-offset-4"
                    )
                    .children(
                      menu.footer.label,
                      icon(h, ArrowRight, "size-3.5 shrink-0")
                    )
            )
    );
};

const nextTheme = (current: ThemePreference): ThemePreference => {
  if (current === "system") {
    return "light";
  }

  if (current === "light") {
    return "dark";
  }

  return "system";
};

const themeIconOf = (preference: ThemePreference) => {
  if (preference === "dark") {
    return Moon;
  }

  if (preference === "light") {
    return Sun;
  }

  return Monitor;
};

const renderThemeButton = (
  h: Html.H<SiteHeaderMsgType>,
  preference: ThemePreference
) => {
  const iconNode = themeIconOf(preference);

  const label = `Theme: ${preference} (click to switch)`;

  return h.button
    .attrs({
      "aria-label": label,
      "data-slot": "theme-toggle",
      "data-theme-preference": preference,
      title: label,
      type: "button",
    })
    .class(
      "text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring/50 inline-flex size-8 cursor-pointer items-center justify-center rounded-[6px] outline-none transition-colors focus-visible:ring-3"
    )
    .on("click", () =>
      SiteHeaderMsg.SetTheme({ preference: nextTheme(preference) })
    )
    .children(icon(h, iconNode, "size-4 shrink-0"));
};

const headerAnchor = (
  h: Html.H<SiteHeaderMsgType>,
  options: {
    readonly ariaLabel?: string | undefined;
    readonly current?: boolean | undefined;
    readonly href: string;
    readonly measure?: string | undefined;
  }
) => {
  let anchor = h.a.attr("href", options.href);

  if (options.ariaLabel !== undefined) {
    anchor = anchor.attr("aria-label", options.ariaLabel);
  }

  if (options.current === true) {
    anchor = anchor.attr("aria-current", "page");
  }

  if (options.measure !== undefined) {
    anchor = anchor
      .attr("data-measure-cta", options.measure)
      .attr("data-measure-place", "header");
  }

  return anchor;
};

const renderDrawerRow = (h: Html.H<SiteHeaderMsgType>, link: SiteMenuLink) =>
  h.a
    .attr("href", link.href)
    .class(
      "hover:bg-accent focus-visible:ring-ring/50 -mx-2 flex min-h-11 items-center gap-2.5 rounded-[6px] px-2 text-sm outline-none focus-visible:ring-3"
    )
    .children(
      link.mark === undefined
        ? uiSiteIcon(
            h,
            link.icon ?? "globe",
            "text-muted-foreground size-4 shrink-0"
          )
        : uiSiteMark(h, link.mark, "text-muted-foreground shrink-0"),
      link.title
    );

export const SiteHeaderIsland = Html.component({
  message: SiteHeaderMsg,
  model: SiteHeaderModel,
  name: "PealSiteHeader",
  props: SiteHeaderPropsSchema,
}).make({
  init: () => {
    const theme: ThemePreference = "system";

    return {
      drawerOpen: false,
      drawerSections: [],
      openMenu: null,
      previewHref: null,
      theme,
    };
  },
  subscriptions: () => [
    Subscription.make(
      "peal-site-header-events",
      "global",
      () => headerGlobalEventsStream
    ),
  ],
  update: {
    CloseAll: ($) =>
      $.evolve({
        drawerOpen: false,
        openMenu: null,
        previewHref: null,
      }),
    CloseDrawer: ($) => $.evolve({ drawerOpen: false }),
    DrawerSectionsChanged: ($, { value }) =>
      $.evolve({ drawerSections: [...value] }),
    HoverLink: ($, { href }) => $.evolve({ previewHref: href }),
    OpenDrawer: ($) => $.evolve({ drawerOpen: true, openMenu: null }),
    SetTheme: ($, { preference }) =>
      $.evolve({ theme: preference }).run(ApplyThemeCmd.make({ preference })),
    SyncTheme: ($, { preference }) => $.evolve({ theme: preference }),
    ToggleMenu: ($, { value }) =>
      $.evolve({
        openMenu: $.model.openMenu === value ? null : value,
        previewHref: null,
      }),
  },
  view: (h, model) => {
    const {
      className,
      discord,
      drawer,
      getStarted,
      github,
      home,
      items,
      label,
      signIn,
    } = h.props;

    return h.header
      .attr("data-slot", "site-header")
      .class(
        cx(
          "bg-background/95 border-border sticky top-0 z-40 border-b backdrop-blur-sm",
          className
        )
      )
      .children(
        h.div
          .class("mx-auto flex h-14 max-w-6xl items-center gap-4 px-4")
          .children(
            h.a
              .attrs({ "aria-label": home.label, href: home.href })
              .class(
                "text-foreground focus-visible:ring-ring/50 -ms-1 flex items-center gap-2 rounded-[6px] px-1 text-[15px] font-semibold tracking-tight outline-none focus-visible:ring-3"
              )
              .children(pealMark(h, "size-6"), home.name),
            h.nav
              .attr("aria-label", label)
              .class("relative hidden items-center gap-0.5 lg:flex")
              .children(
                ...items.map((item) => {
                  if (item.kind === "link") {
                    return headerAnchor(h, {
                      current: item.current,
                      href: item.href,
                      measure: item.measure,
                    })
                      .key(item.href)
                      .class(
                        cx(
                          navTriggerClass,
                          item.current === true ? "text-foreground" : undefined
                        )
                      )
                      .children(item.label);
                  }

                  const isOpen = model.openMenu === item.value;

                  return h.div
                    .key(item.value)
                    .class("relative")
                    .children(
                      h.button
                        .attrs(
                          isOpen
                            ? {
                                "aria-expanded": "true",
                                "data-open": "",
                                type: "button",
                              }
                            : {
                                "aria-expanded": "false",
                                type: "button",
                              }
                        )
                        .class(navTriggerClass)
                        .on("click", () =>
                          SiteHeaderMsg.ToggleMenu({ value: item.value })
                        )
                        .children(
                          item.label,
                          icon(
                            h,
                            ChevronDown,
                            cx(
                              "size-3.5 shrink-0 transition-transform duration-150 motion-reduce:transition-none",
                              isOpen ? "rotate-180" : undefined
                            )
                          )
                        ),
                      isOpen
                        ? renderDesktopPanel(h, item, model.previewHref)
                        : null
                    );
                })
              ),
            h.div.class("ms-auto hidden items-center gap-1 lg:flex").children(
              github === undefined
                ? null
                : headerAnchor(h, {
                    href: github.href,
                    measure: github.measure,
                  })
                    .class(cx(navTriggerClass, "gap-1.5"))
                    .children(
                      uiSiteMark(h, github.mark, "text-foreground"),
                      h.span.class("sr-only").children(github.label),
                      github.stars === undefined
                        ? null
                        : h.span
                            .class(
                              "text-foreground inline-flex items-center gap-1 font-mono text-xs tabular-nums"
                            )
                            .children(
                              icon(h, Star, "size-3.5 shrink-0"),
                              github.stars,
                              h.span
                                .class("sr-only")
                                .children(github.starsLabel)
                            )
                    ),
              github === undefined || discord === undefined
                ? null
                : h.span
                    .attr("aria-hidden", "true")
                    .class("bg-border mx-1 h-4 w-px"),
              discord === undefined
                ? null
                : headerAnchor(h, {
                    ariaLabel: discord.label,
                    href: discord.href,
                    measure: discord.measure,
                  })
                    .class(cx(navTriggerClass, "w-8 justify-center px-0"))
                    .children(uiSiteMark(h, discord.mark, "text-foreground")),
              renderThemeButton(h, model.theme),
              signIn === undefined
                ? null
                : headerAnchor(h, {
                    href: signIn.href,
                    measure: signIn.measure,
                  })
                    .class(buttonClasses("ghost", "default", "ms-1"))
                    .children(signIn.label),
              getStarted === undefined
                ? null
                : headerAnchor(h, {
                    href: getStarted.href,
                    measure: getStarted.measure,
                  })
                    .class(buttonClasses("default", "default"))
                    .children(getStarted.label)
            ),
            h.div.class("ms-auto flex items-center gap-1 lg:hidden").children(
              renderThemeButton(h, model.theme),
              getStarted === undefined
                ? null
                : headerAnchor(h, {
                    href: getStarted.href,
                    measure: getStarted.measure,
                  })
                    .class(buttonClasses("default", "sm"))
                    .children(getStarted.label),
              h.button
                .attrs({
                  "aria-expanded": model.drawerOpen ? "true" : "false",
                  "aria-label": drawer.open,
                  type: "button",
                })
                .class(buttonClasses("ghost", "icon", "-me-2"))
                .on("click", () => SiteHeaderMsg.OpenDrawer())
                .children(icon(h, Menu, "size-4 shrink-0"))
            )
          ),
        model.drawerOpen
          ? h.div
              .attrs({
                "aria-label": drawer.title,
                "aria-modal": "true",
                role: "dialog",
              })
              .class("fixed inset-0 z-50 flex justify-end lg:hidden")
              .children(
                h.div
                  .attr("aria-hidden", "true")
                  .class("bg-background/70 fixed inset-0 backdrop-blur-xs")
                  .on("click", () => SiteHeaderMsg.CloseDrawer()),
                h.div
                  .class(
                    "bg-background border-border relative z-10 flex h-full w-full flex-col border-s sm:max-w-sm"
                  )
                  .children(
                    h.div
                      .class(
                        "border-border flex h-14 shrink-0 items-center justify-between gap-4 border-b px-4"
                      )
                      .children(
                        h.a
                          .attrs({ "aria-label": home.label, href: home.href })
                          .class(
                            "text-foreground -ms-1 flex items-center gap-2 rounded-[6px] px-1 text-[15px] font-semibold tracking-tight"
                          )
                          .children(pealMark(h, "size-6"), home.name),
                        h.button
                          .attrs({ "aria-label": drawer.close, type: "button" })
                          .class(buttonClasses("ghost", "icon", "-me-2"))
                          .on("click", () => SiteHeaderMsg.CloseDrawer())
                          .children(icon(h, X, "size-4 shrink-0"))
                      ),
                    h.nav
                      .attr("aria-label", label)
                      .class(
                        "min-h-0 flex-1 overflow-y-auto overscroll-contain"
                      )
                      .children(
                        Accordion(h, {
                          key: "mobile-nav-accordion",
                          onEmit: {
                            Toggled: ({ value }) =>
                              SiteHeaderMsg.DrawerSectionsChanged({ value }),
                          },
                          props: {
                            multiple: true,
                            value: [...model.drawerSections],
                          },
                          view: (acc) =>
                            acc.root(h.div).children(
                              ...items.map((item, index) =>
                                item.kind === "link"
                                  ? h.a
                                      .key(item.href)
                                      .attrs(
                                        item.current === true
                                          ? {
                                              "aria-current": "page",
                                              href: item.href,
                                            }
                                          : { href: item.href }
                                      )
                                      .class(
                                        "text-foreground border-border hover:bg-accent/60 flex min-h-13 items-center border-b px-4 text-[15px] font-medium"
                                      )
                                      .children(item.label)
                                  : AccordionItem(h, {
                                      key: item.value,
                                      props: { index, value: item.value },
                                      view: (accItem) => {
                                        const sectionOpen =
                                          model.drawerSections.includes(
                                            item.value
                                          );

                                        return accItem
                                          .root(
                                            h.div.class(
                                              "border-border border-b"
                                            )
                                          )
                                          .children(
                                            accItem
                                              .header(h.h3.class("m-0"))
                                              .children(
                                                accItem
                                                  .trigger(
                                                    h.button.class(
                                                      "text-foreground hover:bg-accent/60 flex min-h-13 w-full cursor-pointer items-center justify-between px-4 text-[15px] font-medium"
                                                    )
                                                  )
                                                  .children(
                                                    item.label,
                                                    icon(
                                                      h,
                                                      ChevronDown,
                                                      cx(
                                                        "text-muted-foreground size-4 shrink-0 transition-transform duration-150 motion-reduce:transition-none",
                                                        sectionOpen
                                                          ? "rotate-180"
                                                          : undefined
                                                      )
                                                    )
                                                  )
                                              ),
                                            accItem
                                              .panel(
                                                h.div.class(
                                                  "flex flex-col gap-4 px-4 pb-5"
                                                )
                                              )
                                              ?.children(
                                                ...item.groups.map((group) =>
                                                  h.div
                                                    .key(group.label)
                                                    .class(
                                                      "flex flex-col gap-1"
                                                    )
                                                    .children(
                                                      h.p
                                                        .class(
                                                          "text-muted-foreground text-xs"
                                                        )
                                                        .children(group.label),
                                                      h.ul
                                                        .class(
                                                          group.columns === 2
                                                            ? "grid grid-cols-2 gap-x-4"
                                                            : "flex flex-col"
                                                        )
                                                        .children(
                                                          ...group.links.map(
                                                            (link) =>
                                                              h.li
                                                                .key(link.href)
                                                                .children(
                                                                  renderDrawerRow(
                                                                    h,
                                                                    link
                                                                  )
                                                                )
                                                          )
                                                        )
                                                    )
                                                )
                                              ) ?? null
                                          );
                                      },
                                    })
                              )
                            ),
                        })
                      ),
                    h.div
                      .class(
                        "border-border flex shrink-0 flex-col gap-3 border-t p-4"
                      )
                      .children(
                        signIn === undefined && getStarted === undefined
                          ? null
                          : h.div.class("flex gap-2").children(
                              signIn === undefined
                                ? null
                                : h.a
                                    .attr("href", signIn.href)
                                    .class(
                                      buttonClasses(
                                        "outline",
                                        "default",
                                        "flex-1"
                                      )
                                    )
                                    .children(signIn.label),
                              getStarted === undefined
                                ? null
                                : h.a
                                    .attr("href", getStarted.href)
                                    .class(
                                      buttonClasses(
                                        "default",
                                        "default",
                                        "flex-1"
                                      )
                                    )
                                    .children(getStarted.label)
                            )
                      )
                  )
              )
          : null
      );
  },
});

export const hydrateSiteHeader = makeIslandHydrator(SiteHeaderIsland);
