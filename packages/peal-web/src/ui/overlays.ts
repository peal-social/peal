import type { View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Dialog, Tabs } from "effect/ui/kit";
import { X } from "lucide";
import { icon } from "#ui/icon.ts";

/**
 * Styled modal dialog built over `effect/ui/kit`'s `Dialog`.
 */
export const uiDialog = <Msg>(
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
  },
) =>
  Dialog(h, {
    key: options.key,
    onEmit: (event) => (event._tag === "RequestedClose" ? options.onClose() : undefined),
    props: { open: options.open },
    view: (d) =>
      d
        .portal(h.div)
        ?.children(
          d.backdrop(
            h.div.class("fixed inset-0 z-50 bg-black/25 backdrop-blur-[1px] transition-opacity"),
          ),
          d
            .viewport(h.div.class("fixed inset-0 z-50 flex items-center justify-center p-4"))
            .children(
              d
                .popup(
                  h.div.class(
                    Html.classNames(
                      "relative w-full max-w-md rounded-xl border border-border bg-card p-5 text-sm text-card-foreground shadow-lg outline-none",
                      options.className,
                    ),
                  ),
                )
                .children(
                  h.div
                    .class("flex items-start justify-between gap-3")
                    .children(
                      h.div
                        .class("flex flex-col gap-1")
                        .children(
                          d
                            .title(h.h2.class("text-base font-semibold text-foreground"))
                            .children(options.title),
                          options.description !== undefined &&
                            d
                              .description(h.p.class("text-xs text-muted-foreground"))
                              .children(options.description),
                        ),
                      d
                        .close(
                          h.button
                            .attr("aria-label", options.closeLabel ?? "Close")
                            .class(
                              "rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground",
                            ),
                        )
                        .children(icon(h, X, "size-4")),
                    ),
                  h.div.class("mt-4").children(options.content),
                  options.footer !== undefined &&
                    h.div
                      .class("mt-5 flex items-center justify-end gap-2")
                      .children(options.footer),
                ),
            ),
        ) ?? h.div.class("hidden"),
  });

/**
 * Styled horizontal tabs built over `effect/ui/kit`'s `Tabs`.
 */
export const uiTabs = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly value: string;
    readonly tabs: readonly {
      readonly value: string;
      readonly label: string;
      readonly count?: number;
      readonly disabled?: boolean;
    }[];
    readonly onChange: (value: string) => Msg;
    readonly panel: (active: string) => View.Content<Msg, R>;
  },
) =>
  Tabs(h, {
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
      h.div.class("flex flex-col gap-4").children(
        tabs
          .list(
            h.div.class(
              "inline-flex w-fit items-center gap-1 rounded-lg bg-muted p-1 text-muted-foreground",
            ),
          )
          .children(
            ...options.tabs.map((t) =>
              tabs
                .tab({
                  element: h.button.class(
                    "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors outline-none data-[active]:bg-background data-[active]:text-foreground data-[active]:shadow-xs cursor-pointer",
                  ),
                  value: t.value,
                })
                .children(
                  t.label,
                  t.count !== undefined &&
                    h.span
                      .class("text-[11px] text-muted-foreground tabular-nums")
                      .children(String(t.count)),
                ),
            ),
          ),
        ...options.tabs.map(
          (t) =>
            tabs
              .panel({ element: h.div.class("outline-none"), value: t.value })
              ?.children(t.value === options.value ? options.panel(t.value) : null) ?? null,
        ),
      ),
  });
