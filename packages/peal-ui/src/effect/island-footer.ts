import { Effect, Option, Schema, Stream } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Popover } from "effect/ui/kit";
import { Activity, Check, ChevronDown, Globe } from "lucide";
import { StatusChecksSchema, statusOf } from "../lib/site/status";
import type { SiteStatus } from "../lib/site/status";
import { makeIslandHydrator } from "./astro-client";
import { cx } from "./cx";
import { icon } from "./icon";
import { pealMark } from "./peal-mark";
import { buttonClasses } from "./primitives";
import { SiteFooterPropsSchema } from "./site-types";

const SiteStatusSchema = Schema.Literals(["up", "degraded", "down"]);

const SiteFooterModel = Schema.Struct({
  langOpen: Schema.Boolean,
  status: Schema.NullOr(SiteStatusSchema),
});

const SiteFooterMsg = UiSchema.TaggedEnum({
  CloseLang: {},
  OpenLang: {},
  StatusLoaded: { status: Schema.NullOr(SiteStatusSchema) },
});

type SiteFooterMsgType = typeof SiteFooterMsg.Type;

const linkClassName =
  "text-muted-foreground hover:text-foreground focus-visible:ring-brand-focus/40 rounded-[4px] underline-offset-4 outline-none transition-colors duration-100 ease-ui hover:underline focus-visible:ring-1 aria-[current=page]:text-foreground aria-[current=page]:font-medium";

const statusToneClass: Readonly<Record<SiteStatus, string>> = {
  degraded: "text-warning",
  down: "text-destructive",
  up: "text-success",
};

const isLocalCrossOrigin = (apiUrl: string): boolean => {
  const host = globalThis.location?.hostname;

  if (host !== "localhost" && host !== "127.0.0.1") {
    return false;
  }

  try {
    return new URL(apiUrl).origin !== globalThis.location?.origin;
  } catch {
    return false;
  }
};

/**
 * Reads the status page once, without cookies. Unreachable, aborted, or not
 * OK: no message, so the icon stays neutral.
 */
const loadStatus = (apiUrl: string) =>
  Effect.gen(function* () {
    const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
    const response = yield* client.get(apiUrl);
    const checks = Schema.decodeUnknownOption(StatusChecksSchema)(yield* response.json);
    const resolved = Option.getOrUndefined(checks.pipe(Option.flatMapNullishOr(statusOf)));
    return SiteFooterMsg.StatusLoaded({ status: resolved ?? null });
  }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, { credentials: "omit" }),
    Effect.option,
  );

const statusPollStream = (apiUrl: string): Stream.Stream<SiteFooterMsgType> =>
  Stream.unwrap(
    Effect.suspend(() =>
      isLocalCrossOrigin(apiUrl) ? Effect.succeedNone : loadStatus(apiUrl),
    ).pipe(
      Effect.map(
        Option.match({
          onNone: (): Stream.Stream<SiteFooterMsgType> => Stream.empty,
          onSome: (message) => Stream.make(message),
        }),
      ),
    ),
  );

export const SiteFooterIsland = Html.component({
  message: SiteFooterMsg,
  model: SiteFooterModel,
  name: "PealSiteFooter",
  props: SiteFooterPropsSchema,
}).make({
  init: () => ({ langOpen: false, status: null }),
  subscriptions: ({ props }) =>
    props.status === undefined
      ? []
      : [Subscription.make("peal-status", props.status.api, (apiUrl) => statusPollStream(apiUrl))],
  update: {
    CloseLang: ($) => $.evolve({ langOpen: false }),
    OpenLang: ($) => $.evolve({ langOpen: true }),
    StatusLoaded: ($, { status }) => $.evolve({ status }),
  },
  view: (h, model) => {
    const { captions, className, columns, home, languages, status } = h.props;
    const currentStatus = model.status;

    const statusMeaning =
      status === undefined || currentStatus === null ? undefined : status.states[currentStatus];

    const currentLanguage =
      languages?.links.find((link) => link.current === true) ?? languages?.links[0];

    return h.footer
      .attr("data-slot", "site-footer")
      .class(cx("bg-background hairline-t", className))
      .children(
        h.div.class("mx-auto max-w-6xl").children(
          h.div.class("grid sm:grid-cols-2 md:flex").children(
            h.div.class("flex flex-col items-start gap-4 p-6 sm:col-span-2 md:flex-1").children(
              h.a
                .attrs({ "aria-label": home.label, href: home.href })
                .class(
                  "text-foreground focus-visible:ring-brand-focus/40 flex w-fit items-center gap-2 rounded-lg text-[15px] font-semibold tracking-tight outline-none focus-visible:ring-1",
                )
                .children(pealMark(h, "size-6"), home.name),
              languages === undefined || currentLanguage === undefined
                ? null
                : Popover(h, {
                    key: "footer-language-menu",
                    onEmit: (event) => {
                      let result: SiteFooterMsgType | undefined;

                      if (event._tag === "RequestedOpen") {
                        result = SiteFooterMsg.OpenLang();
                      } else if (event._tag === "RequestedClose") {
                        result = SiteFooterMsg.CloseLang();
                      }

                      return result;
                    },
                    props: {
                      align: "start",
                      open: model.langOpen,
                      side: "top",
                      sideOffset: 6,
                    },
                    view: (popover) =>
                      h.div.class("inline-block").children(
                        popover
                          .trigger({
                            element: h.button
                              .attrs({
                                "aria-haspopup": "menu",
                                "aria-label": `${languages.label}, ${currentLanguage.label}`,
                                type: "button",
                              })
                              .class(buttonClasses("outline", "sm", "gap-1.5")),
                          })
                          .children(
                            icon(h, Globe, "text-muted-foreground size-3.5 shrink-0"),
                            currentLanguage.label,
                            icon(h, ChevronDown, "text-muted-foreground size-3.5 shrink-0"),
                          ),
                        h.nav
                          .attr("aria-label", languages.label)
                          .class("sr-only")
                          .children(
                            h.ul.children(
                              ...languages.links.map((link) =>
                                h.li
                                  .key(`sr-${link.lang}`)
                                  .children(
                                    link.current === true
                                      ? h.a
                                          .attr("href", link.href)
                                          .attr("hreflang", link.hrefLang)
                                          .attr("lang", link.lang)
                                          .attr("aria-current", "page")
                                          .children(link.label)
                                      : h.a
                                          .attr("href", link.href)
                                          .attr("hreflang", link.hrefLang)
                                          .attr("lang", link.lang)
                                          .children(link.label),
                                  ),
                              ),
                            ),
                          ),
                        popover.portal(h.div)?.children(
                          popover.positioner(h.div.class("z-50")).children(
                            popover
                              .popup(
                                h.div
                                  .attr("role", "menu")
                                  .class(
                                    "bg-popover text-popover-foreground border-border surface-highlight shadow-overlay min-w-36 rounded-lg border p-1 outline-none",
                                  ),
                              )
                              .children(
                                ...languages.links.map((link) =>
                                  h.a
                                    .key(link.lang)
                                    .attrs(
                                      link.current === true
                                        ? {
                                            "aria-current": "page",
                                            href: link.href,
                                            hreflang: link.hrefLang,
                                            lang: link.lang,
                                            role: "menuitem",
                                          }
                                        : {
                                            href: link.href,
                                            hreflang: link.hrefLang,
                                            lang: link.lang,
                                            role: "menuitem",
                                          },
                                    )
                                    .class(
                                      "hover:bg-accent focus-visible:bg-accent text-foreground flex items-center justify-between gap-3 rounded-[6px] px-2.5 py-1.5 text-sm outline-none",
                                    )
                                    .children(
                                      link.label,
                                      link.current === true
                                        ? icon(h, Check, "text-brand size-3.5 shrink-0")
                                        : null,
                                    ),
                                ),
                              ),
                          ),
                        ) ?? null,
                      ),
                  }),
              status === undefined
                ? null
                : h.a
                    .attrs(
                      statusMeaning === undefined
                        ? { href: status.href }
                        : { href: status.href, title: statusMeaning },
                    )
                    .class(cx(linkClassName, "inline-flex items-center gap-1.5 text-sm md:mt-auto"))
                    .children(
                      icon(
                        h,
                        Activity,
                        cx(
                          "size-3.5 shrink-0",
                          currentStatus === null
                            ? undefined
                            : cx(
                                statusToneClass[currentStatus],
                                "animate-heartbeat motion-reduce:animate-none",
                              ),
                        ),
                      ),
                      status.label,
                      statusMeaning === undefined
                        ? null
                        : h.span.class("sr-only").children(`: ${statusMeaning}`),
                    ),
            ),
            ...columns.map((column) =>
              h.nav
                .key(column.label)
                .attr("aria-label", column.label)
                .class(
                  "border-border flex flex-col gap-3 border-t p-6 sm:odd:border-s md:flex-1 md:border-s md:border-t-0",
                )
                .children(
                  h.h2.class("text-foreground text-xs font-medium").children(column.label),
                  h.ul.class("flex flex-col gap-2 text-sm").children(
                    ...column.links.map((link) =>
                      h.li.key(link.href).children(
                        (() => {
                          let anchor = h.a.attr("href", link.href).class(linkClassName);

                          if (link.current === true) {
                            anchor = anchor.attr("aria-current", "page");
                          }

                          if (link.opens === "consent") {
                            anchor = anchor.attr("data-consent-open", "");
                          }

                          if (link.rel !== undefined) {
                            anchor = anchor.attr("rel", link.rel);
                          }

                          return anchor.children(link.label);
                        })(),
                      ),
                    ),
                  ),
                ),
            ),
          ),
          captions === undefined
            ? null
            : h.div
                .class(
                  "border-border text-muted-foreground flex flex-wrap justify-between gap-2 border-t px-6 py-4 font-mono text-xs tracking-[0.04em]",
                )
                .children(
                  h.span.children(captions.start ?? ""),
                  h.span.children(captions.end ?? ""),
                ),
        ),
      );
  },
});

export const hydrateSiteFooter = makeIslandHydrator(SiteFooterIsland);
