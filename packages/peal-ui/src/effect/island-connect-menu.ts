import { Effect, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Popover } from "effect/ui/kit";
import { ArrowUpRight, Check, ChevronDown, Copy } from "lucide";

import { makeIslandHydrator } from "./astro-client";
import { cx } from "./cx";
import { icon } from "./icon";
import { buttonClasses } from "./primitives";
import { uiSiteMark } from "./site-icons";
import { ConnectClientSchema, ConnectSetupSchema } from "./site-types";

const ConnectMenuIslandPropsSchema = Schema.Struct({
  className: Schema.optional(Schema.String),
  clients: Schema.Array(ConnectClientSchema),
  label: Schema.String,
  place: Schema.Literal("hero"),
  setup: Schema.optional(ConnectSetupSchema),
});

const ConnectMenuModel = Schema.Struct({
  copied: Schema.Boolean,
  open: Schema.Boolean,
});

const ConnectMenuMsg = UiSchema.TaggedEnum({
  Close: {},
  Copied: {},
  CopyFailed: {},
  CopyRequested: { prompt: Schema.String },
  CopyReset: {},
  Open: {},
});

const CopyPromptCmd = Command.make(
  "PealConnectMenuCopy",
  { args: { prompt: Schema.String } },
  ({ prompt }) =>
    Effect.tryPromise(async () => {
      await globalThis.navigator.clipboard.writeText(prompt);
    }).pipe(
      Effect.match({
        onFailure: () => ConnectMenuMsg.CopyFailed(),
        onSuccess: () => ConnectMenuMsg.Copied(),
      })
    )
);

const ResetCopyCmd = Command.make("PealConnectMenuResetCopy", {}, () =>
  Effect.sleep("2 seconds").pipe(Effect.as(ConnectMenuMsg.CopyReset()))
);

const renderClientIcon = <Msg>(
  h: Html.H<Msg>,
  client: typeof ConnectClientSchema.Type,
  className?: string
) =>
  client.icon === undefined
    ? uiSiteMark(h, client.mark, className)
    : h.img
        .attrs({
          alt: "",
          height: "16",
          src: client.icon,
          width: "16",
        })
        .class(cx("size-4 shrink-0 object-contain", className));

export const ConnectMenuIsland = Html.component({
  message: ConnectMenuMsg,
  model: ConnectMenuModel,
  name: "PealConnectMenu",
  props: ConnectMenuIslandPropsSchema,
}).make({
  init: () => ({ copied: false, open: false }),
  update: {
    Close: ($) => $.evolve({ open: false }),
    Copied: ($) => $.evolve({ copied: true }).run(ResetCopyCmd.make()),
    CopyFailed: ($) => $.model,
    CopyRequested: ($, { prompt }) => $.run(CopyPromptCmd.make({ prompt })),
    CopyReset: ($) => $.evolve({ copied: false }),
    Open: ($) => $.evolve({ open: true }),
  },
  view: (h, model) => {
    const { className, clients, label, place, setup } = h.props;

    return h.div
      .attr("data-slot", "connect-menu")
      .class("relative inline-block")
      .children(
        Popover(h, {
          key: "connect-menu-popover",
          onEmit: (event) => {
            let result: typeof ConnectMenuMsg.Type | undefined;

            if (event._tag === "RequestedOpen") {
              result = ConnectMenuMsg.Open();
            } else if (event._tag === "RequestedClose") {
              result = ConnectMenuMsg.Close();
            }

            return result;
          },
          props: {
            align: "center",
            open: model.open,
            side: "bottom",
            sideOffset: 6,
          },
          view: (popover) =>
            h.div.class("inline-block").children(
              popover
                .trigger({
                  element: h.button
                    .attr("type", "button")
                    .class(
                      buttonClasses(
                        "outline",
                        "default",
                        cx("gap-2", className)
                      )
                    ),
                })
                .children(
                  h.span
                    .attr("aria-hidden", "true")
                    .class("flex items-center gap-1")
                    .children(
                      ...clients.slice(0, 3).map((client) =>
                        h.span
                          .key(client.name)
                          .class("inline-flex items-center")
                          .children(
                            renderClientIcon(
                              h,
                              client,
                              "text-foreground size-3.5"
                            )
                          )
                      )
                    ),
                  label,
                  icon(h, ChevronDown, "text-muted-foreground size-4 shrink-0")
                ),
              popover.positioner(h.div.class("z-50"))?.children(
                popover
                  .popup(
                    h.div
                      .attr("role", "menu")
                      .class(
                        "bg-popover text-popover-foreground border-border surface-highlight shadow-overlay w-auto min-w-60 rounded-lg border p-1 text-start outline-none"
                      )
                  )
                  .children(
                    ...clients.map((client) =>
                      h.a
                        .key(client.name)
                        .attrs(
                          client.measure === undefined
                            ? { href: client.href, role: "menuitem" }
                            : {
                                "data-measure-cta": client.measure,
                                "data-measure-place": place,
                                href: client.href,
                                role: "menuitem",
                              }
                        )
                        .class(
                          "hover:bg-accent focus-visible:bg-accent flex items-center gap-2.5 rounded-[6px] px-2 py-1.5 text-sm outline-none"
                        )
                        .children(
                          h.span
                            .class(
                              "bg-card border-border text-foreground flex size-7 shrink-0 items-center justify-center rounded-[6px] border"
                            )
                            .children(renderClientIcon(h, client)),
                          h.span
                            .class("text-foreground flex-1 font-medium")
                            .children(client.name),
                          icon(
                            h,
                            ArrowUpRight,
                            "text-muted-foreground size-4 shrink-0"
                          )
                        )
                    ),
                    setup === undefined
                      ? null
                      : h.div
                          .attr("role", "separator")
                          .class("bg-border my-1 h-px"),
                    setup === undefined
                      ? null
                      : h.button
                          .attrs({ role: "menuitem", type: "button" })
                          .class(
                            "hover:bg-accent focus-visible:bg-accent flex w-full cursor-pointer items-center gap-2.5 rounded-[6px] px-2 py-1.5 text-start text-sm font-medium outline-none"
                          )
                          .on("click", () =>
                            ConnectMenuMsg.CopyRequested({
                              prompt: setup.prompt,
                            })
                          )
                          .children(
                            h.span
                              .class(
                                "text-muted-foreground flex size-7 shrink-0 items-center justify-center"
                              )
                              .children(
                                icon(
                                  h,
                                  model.copied ? Check : Copy,
                                  "size-4 shrink-0"
                                )
                              ),
                            h.span.children(
                              model.copied ? setup.copied : setup.label
                            )
                          )
                  )
              ) ?? null
            ),
        })
      );
  },
});

export const hydrateConnectMenu = makeIslandHydrator(ConnectMenuIsland);
