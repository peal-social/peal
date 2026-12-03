import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Dialog, Tabs } from "effect/ui/kit";
import { X } from "lucide";

import { cn } from "../lib/utils";
import {
  tabsClass,
  tabsContentClass,
  tabsListVariants,
  tabsTriggerClass,
} from "../recipes/surface";
import { icon } from "./icon";

/**
 * Styled modal dialog built over `effect/ui/kit`'s `Dialog`
 * using Peal's hairline surface tokens (`DESIGN.md`, `12px` radius).
 */
const uiDialog = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly title: string;
    readonly description?: string;
    readonly closeLabel?: string;
    readonly className?: string;
    readonly onClose: () => Msg;
    readonly content: View.Content<Msg>;
    readonly footer?: View.Content<Msg>;
  }
) =>
  Dialog(h, {
    key: options.key,
    onEmit: (event) =>
      event._tag === "RequestedClose" ? options.onClose() : undefined,
    props: { open: options.open },
    view: (d) =>
      d
        .portal(h.div)
        ?.children(
          d.backdrop(
            h.div.class(
              "fixed inset-0 z-50 bg-black/25 backdrop-blur-[1px] transition-opacity"
            )
          ),
          d
            .viewport(
              h.div.class(
                "fixed inset-0 z-50 flex items-center justify-center p-4"
              )
            )
            .children(
              d
                .popup(
                  h.div.class(
                    cn(
                      "border-border bg-card text-card-foreground relative w-full max-w-md rounded-xl border p-5 text-sm shadow-lg outline-none",
                      options.className
                    )
                  )
                )
                .children(
                  h.div
                    .class("flex items-start justify-between gap-3")
                    .children(
                      h.div
                        .class("flex flex-col gap-1")
                        .children(
                          d
                            .title(
                              h.h2.class(
                                "text-[15px] font-semibold text-foreground"
                              )
                            )
                            .children(options.title),
                          options.description !== undefined &&
                            d
                              .description(
                                h.p.class("text-xs text-muted-foreground")
                              )
                              .children(options.description)
                        ),
                      d
                        .close(
                          h.button
                            .attr("aria-label", options.closeLabel ?? "Close")
                            .class(
                              "rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                            )
                        )
                        .children(icon(h, X, "size-4"))
                    ),
                  h.div.class("mt-4").children(options.content),
                  options.footer !== undefined &&
                    h.div
                      .class("mt-5 flex items-center justify-end gap-2")
                      .children(options.footer)
                )
            )
        ) ?? h.div.class("hidden"),
  });

/**
 * Styled horizontal tabs built over `effect/ui/kit`'s `Tabs`,
 * sharing `peal-ui/recipes/surface` (`h-8.5` = `34px` control height).
 */
const uiTabs = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly value: string;
    readonly variant?: "default" | "line";
    readonly tabs: readonly {
      readonly value: string;
      readonly label: string;
      readonly count?: number;
      readonly disabled?: boolean;
    }[];
    readonly onChange: (value: string) => Msg;
    readonly panel: (active: string) => View.Content<Msg, R>;
  }
) => {
  const variant = options.variant ?? "default";

  return Tabs(h, {
    key: options.key,
    onEmit: {
      Selected: ({ value }) => options.onChange(value),
    },
    props: {
      tabs: options.tabs.map((t) => ({
        disabled: t.disabled,
        value: t.value,
      })),
      value: options.value,
    },
    view: (tabs) =>
      h.div
        .attrs({ "data-orientation": "horizontal", "data-slot": "tabs" })
        .class(cn(tabsClass, "flex-col gap-4"))
        .children(
          tabs
            .list(
              h.div
                .attrs({ "data-slot": "tabs-list", "data-variant": variant })
                .class(cn(tabsListVariants({ variant }), "h-8.5"))
            )
            .children(
              ...options.tabs.map((t) =>
                tabs
                  .tab({
                    element: h.button
                      .attr("data-slot", "tabs-trigger")
                      .class(
                        cn(
                          tabsTriggerClass,
                          "data-[active]:bg-card data-[active]:text-foreground cursor-pointer data-[active]:shadow-xs"
                        )
                      ),
                    value: t.value,
                  })
                  .children(
                    t.label,
                    t.count !== undefined &&
                      h.span
                        .class("text-[11px] text-muted-foreground tabular-nums")
                        .children(String(t.count))
                  )
              )
            ),
          ...options.tabs.map(
            (t) =>
              tabs
                .panel({
                  element: h.div
                    .attr("data-slot", "tabs-content")
                    .class(tabsContentClass),
                  value: t.value,
                })
                ?.children(
                  t.value === options.value ? options.panel(t.value) : null
                ) ?? null
          )
        ),
  });
};

export { uiDialog, uiTabs };
