import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Plus,
  Search,
  SlidersHorizontal,
  SquarePen,
  Star,
} from "lucide";

import {
  decodeHighlighted,
  highlightedLineCount,
} from "../lib/highlighted-code";
import type { CodeTokenKind } from "../lib/highlighted-code";
import { cx } from "./cx";
import { icon } from "./icon";
import { pealMark } from "./peal-mark";
import { buttonClasses } from "./primitives";
import { uiSiteIcon, uiSiteMark } from "./site-icons";
import type { SiteIcon } from "./site-icons";
import type {
  AppMockCard,
  AppMockContent,
  AppMockProps,
  AppMode,
  BentoCard,
  BentoPreview,
  BentoReview,
  BentoTile,
  CodeBlockContent,
  CodeChoice,
  ConnectPage,
  CtaLink,
  FeatureCellContent,
  FeatureIllustration,
  MockChipContent,
  MockRow,
  MockState,
  ProductRow,
  ProductSummary,
  RowDemo,
  SectionTitle,
} from "./site-types";

export { markKey } from "./site-types";

const slashes = "//";
const backslashes = String.raw`\\`;

// ---------------------------------------------------------------------------
// Ambient CSS BrandField washes (0 KB client JS, light + dark aware)
// ---------------------------------------------------------------------------

/**
 * Pure-CSS BrandField ambient wash in Peal's blue, lavender, and sun anchors.
 * Renders at 0 KB client JS and adapts seamlessly across light and dark modes.
 */
export const uiPixelGlowCss = <Msg>(
  h: Html.H<Msg>,
  layout: "band" | "hero" = "band"
) =>
  h.div
    .attrs({ "aria-hidden": "true", "data-slot": "pixel-glow" })
    .class(
      cx(
        "pointer-events-none absolute inset-0 -z-10 overflow-hidden",
        layout === "hero" ? "opacity-90" : "opacity-80"
      )
    )
    .children(
      h.div
        .class("absolute -top-24 -left-24 size-[26rem] rounded-full blur-3xl")
        .style({
          background:
            "radial-gradient(circle, color-mix(in srgb, var(--brand) 22%, transparent) 0%, transparent 70%)",
        }),
      h.div
        .class("absolute -top-20 -right-24 size-[24rem] rounded-full blur-3xl")
        .style({
          background:
            "radial-gradient(circle, color-mix(in srgb, var(--lavender) 22%, transparent) 0%, transparent 70%)",
        }),
      h.div
        .class(
          "absolute -bottom-28 left-1/2 h-64 w-[30rem] -translate-x-1/2 rounded-full blur-3xl"
        )
        .style({
          background:
            "radial-gradient(circle, color-mix(in srgb, var(--sun) 14%, transparent) 0%, transparent 72%)",
        })
    );

/**
 * Subtle static dot-grid field behind section openers (0 KB client JS).
 */
export const uiPixelFieldCss = <Msg>(h: Html.H<Msg>) =>
  h.div
    .attrs({ "aria-hidden": "true", "data-slot": "pixel-field" })
    .class("pointer-events-none absolute inset-0 -z-10 opacity-45")
    .style({
      backgroundImage:
        "radial-gradient(color-mix(in srgb, var(--brand) 28%, transparent) 1px, transparent 1px)",
      backgroundSize: "18px 18px",
      maskImage:
        "radial-gradient(ellipse 80% 70% at 50% 50%, transparent 25%, black 100%)",
    });

// ---------------------------------------------------------------------------
// Semantic MockChip & MockWindow (both light and dark WCAG AA compliant)
// ---------------------------------------------------------------------------

const mockStateClass: Readonly<Record<MockState, string>> = {
  done: "bg-success-tint text-success-text",
  pending: "bg-brand-tint text-brand-text",
  warning: "bg-warning-tint text-warning-text",
};

export const uiMockChip = <Msg>(h: Html.H<Msg>, chip: MockChipContent) =>
  h.span
    .class(
      cx(
        "inline-flex w-fit items-center rounded-[4px] px-1.5 py-0.5 font-mono text-[11px] tracking-[0.04em] tabular-nums",
        chip.state === undefined
          ? "bg-muted text-muted-foreground"
          : mockStateClass[chip.state]
      )
    )
    .children(chip.text);

export const uiMockWindow = <Msg>(
  h: Html.H<Msg>,
  props: { readonly rows: readonly MockRow[]; readonly url: string }
) =>
  h.div
    .attr("aria-hidden", "true")
    .class(
      "bg-card border-border surface-highlight overflow-hidden rounded-xl border"
    )
    .children(
      h.div
        .class("border-border flex items-center gap-3 border-b px-3 py-2")
        .children(
          h.span
            .class("flex gap-1")
            .children(
              h.span.class("border-border-strong size-2 rounded-full border"),
              h.span.class("border-border-strong size-2 rounded-full border"),
              h.span.class("border-border-strong size-2 rounded-full border")
            ),
          h.span
            .class(
              "bg-muted text-muted-foreground min-w-0 flex-1 truncate rounded-[4px] px-2 py-0.5 font-mono text-[11px]"
            )
            .children(props.url)
        ),
      h.ul.children(
        ...props.rows.map((row) =>
          h.li
            .key(`${row.label}${row.value}`)
            .class(
              "border-border flex items-center justify-between gap-3 border-b px-3 py-2 text-[13px] last:border-b-0"
            )
            .children(
              h.span
                .class("text-muted-foreground truncate")
                .children(row.label),
              h.span
                .class("flex shrink-0 items-center gap-2")
                .children(
                  h.span
                    .class("text-foreground font-mono text-xs tabular-nums")
                    .children(row.value),
                  row.chip === undefined ? null : uiMockChip(h, row.chip)
                )
            )
        )
      )
    );

// ---------------------------------------------------------------------------
// Eyebrow, SectionCounter, SectionHeadline, SectionOpener, ProductIntro
// ---------------------------------------------------------------------------

export const uiSiteEyebrow = <Msg>(
  h: Html.H<Msg>,
  props: {
    readonly className?: string | undefined;
    readonly icon?: SiteIcon | undefined;
    readonly label: string;
  }
) =>
  h.p
    .class(
      cx(
        "text-muted-foreground inline-flex items-center gap-1.5 font-mono text-xs tracking-[0.04em]",
        props.className
      )
    )
    .children(
      h.span.attr("aria-hidden", "true").children(slashes),
      props.icon === undefined
        ? null
        : uiSiteIcon(h, props.icon, "text-foreground size-3.5 shrink-0"),
      h.span.children(props.label),
      h.span.attr("aria-hidden", "true").children(backslashes)
    );

export const uiSiteSectionCounter = <Msg>(h: Html.H<Msg>, counter: string) =>
  h.p
    .class(
      "text-muted-foreground mx-auto max-w-6xl px-6 pt-16 pb-4 font-mono text-xs tracking-[0.04em] tabular-nums"
    )
    .children(counter);

export const uiSiteSectionHeadline = <Msg>(
  h: Html.H<Msg>,
  props: {
    readonly className?: string | undefined;
    readonly id?: string | undefined;
    readonly title: SectionTitle;
  }
) =>
  h.h2
    .attrs(props.id === undefined ? {} : { id: props.id })
    .class(
      cx(
        "text-foreground text-[30px] leading-[1.1] font-semibold tracking-[-0.025em] sm:text-[40px]",
        props.className
      )
    )
    .children(
      props.title.text,
      props.title.muted === undefined ? null : " ",
      props.title.muted === undefined
        ? null
        : h.span.class("text-muted-foreground").children(props.title.muted)
    );

export const uiSiteSectionOpener = <Msg>(
  h: Html.H<Msg>,
  props: {
    readonly counter: string;
    readonly eyebrow: {
      readonly icon?: SiteIcon | undefined;
      readonly label: string;
    };
    readonly headingId: string;
    readonly lead?: string | undefined;
    readonly title: SectionTitle;
  }
) =>
  h.div.attr("data-slot", "section-opener").children(
    uiSiteSectionCounter(h, props.counter),
    h.div
      .class(
        "border-border relative mx-auto max-w-6xl overflow-hidden border-t px-6 py-16 text-center sm:py-20"
      )
      .children(
        uiPixelFieldCss(h),
        h.div
          .class("relative mx-auto flex max-w-3xl flex-col items-center gap-5")
          .children(
            uiSiteEyebrow(h, props.eyebrow),
            uiSiteSectionHeadline(h, {
              id: props.headingId,
              title: props.title,
            }),
            props.lead === undefined
              ? null
              : h.p
                  .class(
                    "text-muted-foreground max-w-[40rem] text-base sm:text-lg"
                  )
                  .children(props.lead)
          )
      )
  );

export const uiProductIntro = <Msg>(
  h: Html.H<Msg>,
  props: {
    readonly action?:
      | { readonly href: string; readonly label: string }
      | undefined;
    readonly className?: string | undefined;
    readonly counter: string;
    readonly eyebrow: {
      readonly icon?: SiteIcon | undefined;
      readonly label: string;
    };
    readonly headingId: string;
    readonly lead: string;
    readonly title: SectionTitle;
  }
) =>
  h.div.attr("data-slot", "product-intro").children(
    uiSiteSectionCounter(h, props.counter),
    h.div
      .class(
        cx(
          "border-border relative mx-auto max-w-6xl overflow-hidden border-t px-6 py-16 sm:px-8 sm:py-20",
          props.className
        )
      )
      .children(
        uiPixelFieldCss(h),
        h.div.class("relative grid gap-6 lg:grid-cols-2 lg:gap-x-16").children(
          h.div
            .class("flex flex-col items-start gap-5 lg:col-start-1")
            .children(
              uiSiteEyebrow(h, props.eyebrow),
              uiSiteSectionHeadline(h, {
                id: props.headingId,
                title: props.title,
              })
            ),
          h.p
            .class(
              "text-muted-foreground max-w-[40rem] self-end text-base sm:text-lg lg:col-start-2 lg:row-span-2 lg:row-start-1"
            )
            .children(props.lead),
          props.action === undefined
            ? null
            : h.a
                .attr("href", props.action.href)
                .class(
                  buttonClasses(
                    "outline",
                    "default",
                    "w-fit gap-1.5 lg:col-start-1"
                  )
                )
                .children(
                  props.action.label,
                  icon(h, ArrowRight, "size-4 shrink-0")
                )
        )
      )
  );

// ---------------------------------------------------------------------------
// AppMock & ProductPair
// ---------------------------------------------------------------------------

const currentModeClass: Readonly<Record<AppMode, string>> = {
  console: "bg-primary text-primary-foreground",
  studio: "bg-card text-foreground ring-border ring-1",
};

const renderModeSwitch = <Msg>(
  h: Html.H<Msg>,
  mode: AppMode,
  modes: Readonly<Record<AppMode, string>>
) =>
  h.span
    .class(
      "bg-secondary ring-border flex items-center gap-0.5 rounded-[6px] p-0.5 ring-1 ring-inset"
    )
    .children(
      h.span
        .class(
          cx(
            "flex size-6 shrink-0 items-center justify-center rounded-[4px]",
            mode === "console" ? "bg-primary" : "bg-card ring-border ring-1"
          )
        )
        .children(pealMark(h, "size-4")),
      ...(["studio", "console"] as const).map((item) =>
        h.span
          .key(item)
          .class(
            cx(
              "flex h-6 flex-1 items-center justify-center rounded-[4px] px-1 text-[11px] font-medium whitespace-nowrap",
              item === mode ? currentModeClass[item] : "text-muted-foreground"
            )
          )
          .children(modes[item])
      )
    );

const renderIconSpot = <Msg>(h: Html.H<Msg>, node: View.Input<Msg>) =>
  h.span
    .class(
      "text-muted-foreground flex size-6 shrink-0 items-center justify-center [&_svg]:size-3.5"
    )
    .children(node);

const navItemClass =
  "flex h-7 items-center gap-2 rounded-[6px] px-2 text-xs [&_svg]:size-3.5 [&_svg]:shrink-0";

const renderMockCalendar = <Msg>(
  h: Html.H<Msg>,
  days: Extract<AppMockContent, { readonly kind: "calendar" }>["days"]
) =>
  h.div
    .class(
      "bg-card border-border grid min-w-0 flex-1 auto-cols-fr grid-flow-col rounded-lg border"
    )
    .children(
      ...days.map((day, index) =>
        h.div
          .key(day.label)
          .class(
            cx(
              "flex min-w-0 flex-col gap-1.5 p-2",
              index > 0 ? "border-border border-s" : undefined
            )
          )
          .children(
            h.span
              .class("text-muted-foreground font-mono text-[11px] tabular-nums")
              .children(day.label),
            ...day.posts.map((post) =>
              h.span
                .key(`${post.time}${post.chip.text}`)
                .class(
                  "border-border bg-surface-2/40 flex flex-col gap-1 rounded-[6px] border p-1.5"
                )
                .children(
                  h.span
                    .class(
                      "text-foreground flex items-center gap-1.5 font-mono text-[11px] tabular-nums"
                    )
                    .children(uiSiteMark(h, post.mark, "size-3"), post.time),
                  h.span
                    .class(
                      "flex min-w-0 [&>span]:block [&>span]:max-w-full [&>span]:truncate"
                    )
                    .children(uiMockChip(h, post.chip))
                )
            )
          )
      )
    );

const renderMockCards = <Msg>(h: Html.H<Msg>, cards: readonly AppMockCard[]) =>
  h.div.class("flex min-w-0 flex-1 flex-col gap-3").children(
    ...cards.map((card) =>
      h.div
        .key(card.title)
        .class("bg-card border-border rounded-lg border")
        .children(
          h.div
            .class(
              "border-border flex items-center justify-between gap-2 border-b px-3 py-2"
            )
            .children(
              h.span
                .class("text-foreground text-[13px] font-semibold")
                .children(card.title),
              card.caption === undefined
                ? null
                : h.span
                    .class(
                      "text-muted-foreground truncate font-mono text-[11px]"
                    )
                    .children(card.caption)
            ),
          h.ul.children(
            ...card.rows.map((row) =>
              h.li
                .key(`${row.label}${row.value}`)
                .class(
                  "border-border flex items-center justify-between gap-3 border-b px-3 py-2 text-[13px] last:border-b-0"
                )
                .children(
                  h.span
                    .class("text-foreground min-w-0 truncate font-mono text-xs")
                    .children(row.label),
                  h.span
                    .class("flex shrink-0 items-center gap-2")
                    .children(
                      h.span
                        .class(
                          "text-muted-foreground font-mono text-[11px] tabular-nums"
                        )
                        .children(row.value),
                      row.chip === undefined ? null : uiMockChip(h, row.chip)
                    )
                )
            )
          )
        )
    )
  );

export const uiAppMock = <Msg>(h: Html.H<Msg>, props: AppMockProps) =>
  h.div
    .attrs({ "aria-hidden": "true", "data-slot": "app-mock" })
    .class(
      cx(
        "bg-background border-border surface-highlight flex min-w-0 flex-col overflow-hidden rounded-xl border text-start",
        props.className
      )
    )
    .children(
      h.div.class("flex min-h-0 flex-1").children(
        h.div
          .class("hidden w-44 shrink-0 flex-col gap-1 px-2 sm:flex")
          .children(
            h.span
              .class("flex h-9 shrink-0 items-center gap-0.5")
              .children(
                h.span
                  .class("flex min-w-0 flex-1 items-center gap-1.5 px-1")
                  .children(
                    h.span
                      .class(
                        "bg-brand-tint text-brand-text flex size-4 shrink-0 items-center justify-center rounded-[4px] text-[8px] font-semibold"
                      )
                      .children(props.workspace.slice(0, 2).toUpperCase()),
                    h.span
                      .class(
                        "text-foreground min-w-0 truncate text-xs font-medium"
                      )
                      .children(props.workspace),
                    icon(
                      h,
                      ChevronDown,
                      "text-muted-foreground size-3 shrink-0"
                    )
                  ),
                renderIconSpot(h, icon(h, Search, "size-3.5")),
                renderIconSpot(h, icon(h, SquarePen, "size-3.5"))
              ),
            renderModeSwitch(h, props.mode, props.modes),
            h.div.class("flex flex-1 flex-col gap-3 py-2").children(
              ...props.groups.map((group) =>
                h.div
                  .key(group.label ?? "")
                  .class("flex flex-col gap-px")
                  .children(
                    group.label === undefined
                      ? null
                      : h.span
                          .class(
                            "text-muted-foreground px-2 pb-0.5 text-[11px]"
                          )
                          .children(group.label),
                    ...group.items.map((item) =>
                      h.span
                        .key(item.label)
                        .class(
                          cx(
                            navItemClass,
                            item.current === true
                              ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                              : "text-sidebar-foreground"
                          )
                        )
                        .children(
                          uiSiteIcon(h, item.icon, "size-3.5"),
                          item.label
                        )
                    )
                  )
              )
            ),
            h.span
              .class(cx(navItemClass, "text-sidebar-foreground"))
              .children(
                icon(h, SlidersHorizontal, "size-3.5"),
                h.span.class("flex-1 truncate").children(props.settings),
                icon(h, ChevronRight, "text-muted-foreground size-3.5")
              )
          ),
        h.div
          .class("flex min-w-0 flex-1 flex-col sm:pe-1.5 sm:pt-1.5")
          .children(
            h.div
              .class(
                "bg-card border-border flex flex-1 flex-col overflow-hidden border-b sm:rounded-lg sm:border"
              )
              .children(
                h.div
                  .class(
                    "border-border flex h-12 shrink-0 items-center gap-3 border-b px-3"
                  )
                  .children(
                    h.span
                      .class("sm:hidden")
                      .children(renderModeSwitch(h, props.mode, props.modes)),
                    h.span
                      .class(
                        "flex min-w-0 flex-1 items-center gap-1.5 text-[13px]"
                      )
                      .children(
                        props.section === undefined
                          ? null
                          : h.span
                              .class(
                                "text-muted-foreground flex shrink-0 items-center gap-1.5"
                              )
                              .children(
                                props.section,
                                h.span
                                  .class("text-muted-foreground/60")
                                  .children("›")
                              ),
                        h.span
                          .class("text-foreground truncate font-medium")
                          .children(props.page)
                      ),
                    ...(props.actions ?? []).map((action) =>
                      h.span
                        .key(action)
                        .class(
                          "text-foreground flex h-6 shrink-0 items-center gap-1 rounded-[6px] px-1.5 text-xs font-medium [&_svg]:size-3.5"
                        )
                        .children(icon(h, Plus, "size-3.5"), action)
                    )
                  ),
                h.div
                  .class("flex flex-1 p-3")
                  .children(
                    props.content.kind === "calendar"
                      ? renderMockCalendar(h, props.content.days)
                      : renderMockCards(h, props.content.cards)
                  )
              )
          )
      ),
      h.div
        .class("flex h-9 shrink-0 items-center justify-between px-2 sm:ps-3")
        .children(
          h.span
            .class(
              "bg-brand-tint text-brand-text flex size-5 items-center justify-center rounded-full text-[10px] font-semibold"
            )
            .children(props.account),
          renderIconSpot(h, icon(h, CircleHelp, "size-3.5"))
        )
    );

export const uiProductPair = <Msg>(
  h: Html.H<Msg>,
  props: {
    readonly className?: string | undefined;
    readonly mocks: readonly [AppMockProps, AppMockProps];
    readonly products: readonly [ProductSummary, ProductSummary];
  }
) =>
  h.div
    .attr("data-slot", "product-pair")
    .class(cx("border-border mx-auto max-w-6xl border-t", props.className))
    .children(
      h.ul.class("border-border grid border-b md:grid-cols-2").children(
        ...props.products.map((product, index) =>
          h.li
            .key(product.name)
            .class(
              cx(
                "flex flex-col gap-1.5 p-6 sm:p-8",
                index === 0
                  ? "border-border border-b md:border-e md:border-b-0"
                  : undefined
              )
            )
            .children(
              h.span
                .class("text-foreground text-[15px] font-semibold")
                .children(product.name),
              h.span
                .class("text-muted-foreground text-base sm:text-lg")
                .children(product.line)
            )
        )
      ),
      h.div
        .class(
          "bg-muted border-border grid gap-3 border-b p-3 sm:p-6 lg:grid-cols-2"
        )
        .children(
          ...props.mocks.map((mock) =>
            uiAppMock(h, { ...mock, className: "min-h-80" })
          )
        )
    );

// ---------------------------------------------------------------------------
// ProductBento
// ---------------------------------------------------------------------------

const renderBentoPreviews = <Msg>(
  h: Html.H<Msg>,
  previews: readonly BentoPreview[]
) =>
  h.ul
    .attr("aria-hidden", "true")
    .class(
      "bg-card border-border surface-highlight overflow-hidden rounded-xl border"
    )
    .children(
      ...previews.map((preview) =>
        h.li
          .key(preview.name)
          .class(
            "border-border flex flex-col gap-1.5 border-b p-3 last:border-b-0"
          )
          .children(
            h.span
              .class("flex flex-wrap items-center gap-x-2 gap-y-1")
              .children(
                h.span
                  .class(
                    "text-foreground me-auto flex items-center gap-1.5 text-[13px] font-medium"
                  )
                  .children(uiSiteMark(h, preview.mark), preview.name),
                h.span
                  .class("text-foreground font-mono text-[11px] tabular-nums")
                  .children(preview.count),
                uiMockChip(h, preview.fit)
              ),
            h.span
              .class(
                "text-muted-foreground line-clamp-2 text-xs leading-relaxed"
              )
              .children(preview.text)
          )
      )
    );

const renderBentoReview = <Msg>(h: Html.H<Msg>, review: BentoReview) =>
  h.div
    .attr("aria-hidden", "true")
    .class(
      "bg-card border-border surface-highlight overflow-hidden rounded-xl border"
    )
    .children(
      h.div
        .class("border-border flex items-center gap-3 border-b px-3 py-2")
        .children(
          h.span
            .class("flex gap-1")
            .children(
              h.span.class("border-border-strong size-2 rounded-full border"),
              h.span.class("border-border-strong size-2 rounded-full border"),
              h.span.class("border-border-strong size-2 rounded-full border")
            ),
          h.span
            .class(
              "bg-muted text-muted-foreground min-w-0 flex-1 truncate rounded-[4px] px-2 py-0.5 font-mono text-[11px]"
            )
            .children(review.url)
        ),
      h.div
        .class("flex flex-col gap-3 p-3")
        .children(
          uiMockChip(h, review.status),
          h.p
            .class("text-foreground text-[13px] leading-relaxed")
            .children(review.text),
          h.div
            .class("bg-muted flex gap-2 rounded-lg p-2.5")
            .children(
              h.span
                .class(
                  "bg-brand-tint text-brand-text flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold"
                )
                .children(review.comment.initials),
              h.span
                .class("flex min-w-0 flex-col gap-0.5")
                .children(
                  h.span
                    .class(
                      "text-foreground flex items-center gap-1.5 text-xs font-medium"
                    )
                    .children(
                      review.comment.name,
                      h.span
                        .class(
                          "bg-card border-border text-muted-foreground rounded-[4px] border px-1 text-[10px]"
                        )
                        .children(review.comment.badge)
                    ),
                  h.span
                    .class("text-muted-foreground text-xs")
                    .children(review.comment.text)
                )
            ),
          h.div
            .class("flex flex-wrap gap-2")
            .children(
              h.span
                .class(
                  "bg-primary text-primary-foreground inline-flex h-7 items-center rounded-[6px] px-2.5 text-xs font-medium"
                )
                .children(review.approve),
              h.span
                .class(
                  "bg-card border-border text-foreground inline-flex h-7 items-center rounded-[6px] border px-2.5 text-xs font-medium"
                )
                .children(review.requestChanges)
            )
        )
    );

const renderBentoCard = <Msg>(
  h: Html.H<Msg>,
  card: BentoCard,
  className?: string
) =>
  h.div.class(cx("flex flex-col gap-6 p-6 sm:p-8", className)).children(
    h.div.class("flex flex-col gap-3").children(
      h.p
        .class("text-muted-foreground flex items-center gap-2 text-[13px]")
        .children(
          uiSiteIcon(h, card.icon, "text-foreground size-4 shrink-0"),
          card.label
        ),
      h.p
        .class("text-muted-foreground text-base leading-relaxed sm:text-lg")
        .children(
          h.strong.class("text-foreground font-semibold").children(card.lead),
          " ",
          card.text
        ),
      card.link === undefined
        ? null
        : h.a
            .attr("href", card.link.href)
            .class(
              "text-brand-text focus-visible:ring-ring/50 inline-flex w-fit items-center gap-1 rounded-[4px] text-sm font-medium outline-none hover:underline focus-visible:ring-3"
            )
            .children(card.link.label, icon(h, ChevronRight, "size-4 shrink-0"))
    ),
    h.div
      .class("mt-auto")
      .children(
        card.illustration.kind === "previews"
          ? renderBentoPreviews(h, card.illustration.previews)
          : renderBentoReview(h, card.illustration.review)
      )
  );

const renderBentoTileBody = <Msg>(h: Html.H<Msg>, tile: BentoTile) => [
  h.span
    .attr("aria-hidden", "true")
    .class(
      "bg-surface-2 border-border relative flex h-16 items-center justify-center overflow-hidden rounded-lg border"
    )
    .children(
      h.span
        .class(
          "bg-brand-tint text-brand-text flex size-9 items-center justify-center rounded-md"
        )
        .children(uiSiteIcon(h, tile.icon, "size-5"))
    ),
  h.span
    .class("flex flex-col gap-1")
    .children(
      h.span
        .class(
          "text-foreground flex items-center gap-2 text-[15px] font-semibold"
        )
        .children(uiSiteIcon(h, tile.icon, "size-4 shrink-0"), tile.label),
      h.span
        .class("text-muted-foreground text-[13px] leading-snug")
        .children(tile.text)
    ),
];

export const uiProductBento = <Msg>(
  h: Html.H<Msg>,
  props: {
    readonly cards: readonly [BentoCard, BentoCard];
    readonly className?: string | undefined;
    readonly tiles: readonly BentoTile[];
  }
) =>
  h.div
    .attr("data-slot", "product-bento")
    .class(cx("border-border mx-auto max-w-6xl border-t", props.className))
    .children(
      h.div
        .class("border-border grid border-b md:grid-cols-2")
        .children(
          renderBentoCard(
            h,
            props.cards[0],
            "border-border border-b md:border-e md:border-b-0"
          ),
          renderBentoCard(h, props.cards[1])
        ),
      h.ul
        .class(
          "border-border grid grid-cols-2 border-b md:grid-cols-4 [&>li]:border-border [&>li]:border-e [&>li]:border-b md:[&>li]:border-b-0 [&>li:nth-child(2n)]:border-e-0 md:[&>li:nth-child(2n)]:border-e md:[&>li:nth-child(4n)]:border-e-0 [&>li:nth-last-child(-n+2)]:border-b-0"
        )
        .children(
          ...props.tiles.map((tile) =>
            h.li.key(tile.label).children(
              tile.href === undefined
                ? h.div
                    .class("flex h-full flex-col gap-4 p-5")
                    .children(...renderBentoTileBody(h, tile))
                : h.a
                    .attr("href", tile.href)
                    .class(
                      "hover:bg-accent/60 focus-visible:ring-ring/50 flex h-full flex-col gap-4 p-5 outline-none focus-visible:ring-3 focus-visible:ring-inset"
                    )
                    .children(...renderBentoTileBody(h, tile))
            )
          )
        )
    );

// ---------------------------------------------------------------------------
// ProductRows static helpers (tiles & hosted connect demo)
// ---------------------------------------------------------------------------

export const uiProductRowMeta = <Msg>(h: Html.H<Msg>, row: ProductRow) =>
  h.div
    .class("border-border flex flex-col gap-3 p-6 sm:p-8 md:border-e")
    .children(
      h.h3
        .class(
          "text-foreground flex items-center gap-2 text-[15px] font-semibold"
        )
        .children(uiSiteIcon(h, row.icon, "size-4 shrink-0"), row.title),
      h.p
        .class("text-muted-foreground text-base leading-relaxed")
        .children(row.text),
      row.link === undefined
        ? null
        : h.a
            .attr("href", row.link.href)
            .class(
              "text-brand-text focus-visible:ring-ring/50 inline-flex w-fit items-center gap-1 rounded-[4px] text-sm font-medium outline-none hover:underline focus-visible:ring-3"
            )
            .children(row.link.label, icon(h, ChevronRight, "size-4 shrink-0"))
    );

const renderRowTiles = <Msg>(
  h: Html.H<Msg>,
  tiles: Extract<RowDemo, { readonly kind: "tiles" }>["tiles"]
) =>
  h.ul
    .class(
      "bg-card border-border grid grid-cols-2 overflow-hidden rounded-xl border sm:grid-cols-4 [&>li]:border-border [&>li]:border-e [&>li]:border-b [&>li:nth-child(2n)]:border-e-0 sm:[&>li:nth-child(2n)]:border-e sm:[&>li:nth-child(4n)]:border-e-0 [&>li:nth-last-child(-n+2)]:border-b-0 sm:[&>li:nth-last-child(-n+4)]:border-b-0"
    )
    .children(
      ...tiles.map((tile) =>
        h.li.key(tile.title).children(
          h.a
            .attr("href", tile.href)
            .class(
              "hover:bg-accent/60 focus-visible:ring-ring/50 flex h-full items-center gap-2.5 p-3 outline-none focus-visible:ring-3 focus-visible:ring-inset"
            )
            .children(
              h.span
                .class(
                  "bg-card border-border text-foreground flex size-8 shrink-0 items-center justify-center rounded-[6px] border"
                )
                .children(uiSiteMark(h, tile.mark)),
              h.span
                .class("text-foreground min-w-0 truncate text-sm font-medium")
                .children(tile.title)
            )
        )
      )
    );

const renderRowConnect = <Msg>(h: Html.H<Msg>, connect: ConnectPage) =>
  h.div
    .attr("aria-hidden", "true")
    .class(
      "bg-background border-border flex flex-col gap-3 rounded-xl border p-4 sm:p-6"
    )
    .children(
      h.span
        .class(
          "bg-card border-border text-muted-foreground w-fit max-w-full truncate rounded-[4px] border px-2 py-0.5 font-mono text-[11px]"
        )
        .children(connect.url),
      h.div
        .class(
          "bg-card border-border surface-highlight overflow-hidden rounded-xl border"
        )
        .children(
          h.span.class("bg-brand block h-1"),
          h.div.class("flex flex-col gap-3 p-4").children(
            h.span
              .class("flex items-center gap-2")
              .children(
                h.span
                  .class(
                    "bg-foreground text-background flex size-7 items-center justify-center rounded-[6px] text-[11px] font-semibold"
                  )
                  .children(connect.partner.initials),
                h.span
                  .class("text-foreground text-[13px] font-medium")
                  .children(connect.partner.name)
              ),
            h.span
              .class("text-foreground text-[15px] font-semibold")
              .children(connect.heading),
            h.span
              .class("text-muted-foreground text-[13px]")
              .children(connect.asks),
            h.ul
              .class("border-border flex flex-col rounded-lg border")
              .children(
                ...connect.rows.map((row) =>
                  h.li
                    .key(row.name)
                    .class(
                      "border-border flex items-center justify-between gap-3 border-b px-3 py-2 last:border-b-0"
                    )
                    .children(
                      h.span
                        .class(
                          "text-foreground flex items-center gap-2 text-[13px]"
                        )
                        .children(uiSiteMark(h, row.mark), row.name),
                      row.connected
                        ? h.span
                            .class(
                              "bg-success-tint text-success-text rounded-[4px] px-1.5 py-0.5 font-mono text-[11px] tracking-[0.04em]"
                            )
                            .children(row.action)
                        : h.span
                            .class(
                              "bg-primary text-primary-foreground inline-flex h-7 items-center rounded-[6px] px-2.5 text-xs font-medium"
                            )
                            .children(row.action)
                    )
                )
              )
          )
        )
    );

export const uiProductStaticRow = <Msg>(
  h: Html.H<Msg>,
  row: ProductRow & {
    readonly demo: Exclude<RowDemo, { readonly kind: "code" }>;
  }
) =>
  h.section
    .attr("aria-label", row.title)
    .class(
      "border-border grid border-b md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]"
    )
    .children(
      uiProductRowMeta(h, row),
      h.div
        .class("min-w-0 p-3 sm:p-6")
        .children(
          row.demo.kind === "tiles"
            ? renderRowTiles(h, row.demo.tiles)
            : renderRowConnect(h, row.demo.connect)
        )
    );

// ---------------------------------------------------------------------------
// FeatureGrid & FeatureCell
// ---------------------------------------------------------------------------

const renderRepositoryCard = <Msg>(
  h: Html.H<Msg>,
  illustration: Extract<FeatureIllustration, { readonly kind: "repository" }>
) =>
  h.div
    .class(
      "bg-card border-border surface-highlight overflow-hidden rounded-xl border"
    )
    .children(
      h.div
        .class(
          "border-border flex items-center justify-between gap-3 border-b px-4 py-3"
        )
        .children(
          h.a
            .attr("href", illustration.href)
            .class(
              "text-foreground focus-visible:ring-ring/50 flex min-w-0 items-center gap-2 rounded-[4px] text-sm font-medium outline-none hover:underline focus-visible:ring-3"
            )
            .children(
              uiSiteMark(h, illustration.mark),
              h.span.class("truncate").children(illustration.name)
            ),
          illustration.stars === undefined
            ? null
            : h.span
                .class(
                  "text-foreground inline-flex items-center gap-1 font-mono text-xs tabular-nums"
                )
                .children(
                  icon(h, Star, "size-3.5 shrink-0"),
                  illustration.stars,
                  h.span.class("sr-only").children(illustration.starsLabel)
                )
        ),
      illustration.pulls.length === 0
        ? null
        : h.div.children(
            h.p
              .class(
                "text-muted-foreground px-4 pt-3 font-mono text-[11px] tracking-[0.04em]"
              )
              .children(illustration.pullsLabel),
            h.ul.children(
              ...illustration.pulls.map((pull) =>
                h.li
                  .key(String(pull.number))
                  .class("border-border border-b last:border-b-0")
                  .children(
                    h.a
                      .attr("href", pull.href)
                      .class(
                        "hover:bg-accent focus-visible:ring-ring/50 flex items-start gap-2 px-4 py-2.5 text-[13px] outline-none focus-visible:ring-3 focus-visible:ring-inset"
                      )
                      .children(
                        uiSiteIcon(
                          h,
                          "pull-request",
                          "text-brand mt-0.5 size-3.5 shrink-0"
                        ),
                        h.span
                          .class("flex min-w-0 flex-col")
                          .children(
                            h.span
                              .class("text-foreground")
                              .children(pull.title),
                            h.span
                              .class(
                                "text-muted-foreground font-mono text-[11px] tabular-nums"
                              )
                              .children(`#${String(pull.number)}`)
                          )
                      )
                  )
              )
            )
          )
    );

const renderFeatureIllustration = <Msg>(
  h: Html.H<Msg>,
  illustration: FeatureIllustration
) => {
  switch (illustration.kind) {
    case "window": {
      return uiMockWindow(h, {
        rows: illustration.rows,
        url: illustration.url,
      });
    }

    case "chips": {
      return h.div
        .attr("aria-hidden", "true")
        .class("flex flex-wrap gap-1.5")
        .children(...illustration.chips.map((chip) => uiMockChip(h, chip)));
    }

    case "pixel": {
      return h.div
        .attr("aria-hidden", "true")
        .class(
          "bg-surface-2 border-border relative flex h-36 items-center justify-center overflow-hidden rounded-xl border"
        )
        .children(
          uiPixelFieldCss(h),
          h.span
            .class(
              "bg-brand-tint text-brand-text border-border relative flex size-14 items-center justify-center rounded-xl border"
            )
            .children(uiSiteIcon(h, illustration.icon, "size-7"))
        );
    }

    case "repository": {
      return renderRepositoryCard(h, illustration);
    }

    default: {
      return null;
    }
  }
};

const placeGridCells = (cells: readonly FeatureCellContent[]) => {
  let column = 0;

  return cells.map((cell) => {
    if (cell.wide === true) {
      column = 0;

      return { cell, left: false };
    }

    const left = column === 0;
    column = left ? 1 : 0;

    return { cell, left };
  });
};

export const uiSiteFeatureGrid = <Msg>(
  h: Html.H<Msg>,
  props: {
    readonly cells: readonly FeatureCellContent[];
    readonly className?: string | undefined;
  }
) =>
  h.div
    .attr("data-slot", "feature-grid")
    .class(
      cx(
        "border-border mx-auto grid max-w-6xl border-t md:grid-cols-2",
        props.className
      )
    )
    .children(
      ...placeGridCells(props.cells).map(({ cell, left }) => {
        const wide = cell.wide === true;

        return h.div
          .key(cell.label)
          .class(
            cx(
              "border-border flex flex-col gap-6 border-b p-6 sm:p-8",
              left ? "md:border-e" : undefined,
              wide
                ? "md:col-span-2 md:items-center md:px-[18%] md:text-center"
                : undefined
            )
          )
          .children(
            h.div
              .class(
                cx("flex flex-col gap-3", wide ? "md:items-center" : undefined)
              )
              .children(
                h.p
                  .class(
                    "text-muted-foreground flex items-center gap-2 text-[13px]"
                  )
                  .children(
                    uiSiteIcon(h, cell.icon, "text-foreground size-4 shrink-0"),
                    cell.label
                  ),
                h.p
                  .class(
                    "text-muted-foreground text-base leading-relaxed sm:text-lg"
                  )
                  .children(
                    h.strong
                      .class("text-foreground font-semibold")
                      .children(cell.lead),
                    " ",
                    cell.text
                  ),
                cell.link === undefined
                  ? null
                  : h.a
                      .attr("href", cell.link.href)
                      .class(
                        "text-brand-text focus-visible:ring-ring/50 inline-flex w-fit items-center gap-1 rounded-[4px] text-sm font-medium outline-none hover:underline focus-visible:ring-3"
                      )
                      .children(
                        cell.link.label,
                        icon(h, ChevronRight, "size-4 shrink-0")
                      )
              ),
            cell.illustration === undefined
              ? null
              : h.div
                  .class(wide ? "w-full max-w-md" : undefined)
                  .children(renderFeatureIllustration(h, cell.illustration))
          );
      })
    );

// ---------------------------------------------------------------------------
// CtaBand (0 KB client JS with BrandField ambient wash)
// ---------------------------------------------------------------------------

export const uiSiteCtaBand = <Msg>(
  h: Html.H<Msg>,
  props: {
    readonly className?: string | undefined;
    readonly line: string;
    readonly primary?: CtaLink | undefined;
    readonly secondary?: CtaLink | undefined;
    readonly title: string;
  }
) =>
  h.section
    .attrs({ "aria-label": props.title, "data-slot": "cta-band" })
    .class(cx(props.className))
    .children(
      h.div
        .class(
          "border-border relative isolate mx-auto max-w-6xl overflow-hidden border-t"
        )
        .children(
          uiPixelGlowCss(h, "band"),
          h.div
            .class(
              "mx-auto flex max-w-3xl flex-col items-center gap-5 px-6 py-24 text-center sm:py-28"
            )
            .children(
              h.h2
                .class(
                  "text-foreground text-[30px] leading-[1.1] font-semibold tracking-[-0.025em] sm:text-[40px]"
                )
                .children(props.title),
              h.p
                .class(
                  "text-muted-foreground max-w-[40rem] text-base text-balance sm:text-lg"
                )
                .children(props.line),
              h.div
                .class("mt-4 flex flex-wrap items-center justify-center gap-3")
                .children(
                  props.primary === undefined
                    ? null
                    : h.a
                        .attrs(
                          props.primary.measure === undefined
                            ? { href: props.primary.href }
                            : {
                                "data-measure-cta": props.primary.measure,
                                "data-measure-place": "closing",
                                href: props.primary.href,
                              }
                        )
                        .class(buttonClasses("default", "default"))
                        .children(props.primary.label),
                  props.secondary === undefined
                    ? null
                    : h.a
                        .attrs(
                          props.secondary.measure === undefined
                            ? { href: props.secondary.href }
                            : {
                                "data-measure-cta": props.secondary.measure,
                                "data-measure-place": "closing",
                                href: props.secondary.href,
                              }
                        )
                        .class(buttonClasses("outline", "default"))
                        .children(props.secondary.label)
                )
            )
        )
    );

// ---------------------------------------------------------------------------
// Highlighted CodeLines (SSR token spans on --code-* CSS custom properties)
// ---------------------------------------------------------------------------

const tokenKindClass: Readonly<Record<CodeTokenKind, string>> = {
  comment: "text-code-comment",
  constant: "text-code-constant",
  deleted: "text-code-deleted",
  keyword: "text-code-keyword",
  punctuation: "text-code-punctuation",
  string: "text-code-string",
  type: "text-code-type",
};

export const uiCodeLines = <Msg>(
  h: Html.H<Msg>,
  props: {
    readonly highlighted: string;
    readonly lineNumbers?: boolean | undefined;
    readonly minLines?: number | undefined;
  }
) => {
  const lineNumbers = props.lineNumbers ?? false;
  const lines = decodeHighlighted(props.highlighted);

  return h.pre
    .style({ "--code-lines": String(props.minLines ?? 0) })
    .class(
      "text-code-foreground py-4 font-mono text-[13px] leading-relaxed @min-[48rem]:min-h-[calc(var(--code-lines)*1lh+2rem)]"
    )
    .children(
      h.code.class("block w-max min-w-full").children(
        ...lines.map((runs, index) => {
          const lineNumber = index + 1;

          return h.span
            .key(String(lineNumber))
            .class("flex pe-4")
            .children(
              lineNumbers
                ? h.span
                    .attr("aria-hidden", "true")
                    .class(
                      "bg-code-background text-code-comment sticky start-0 w-[5ch] shrink-0 ps-[1ch] pe-[1.5ch] text-end tabular-nums select-none"
                    )
                    .children(String(lineNumber))
                : h.span.attr("aria-hidden", "true").class("w-4 shrink-0"),
              h.span
                .attr("data-code-line", "")
                .class("whitespace-pre")
                .children(
                  ...runs.map((run) =>
                    run.kind === undefined
                      ? run.text
                      : h.span
                          .key(String(run.offset))
                          .class(tokenKindClass[run.kind])
                          .children(run.text)
                  ),
                  "\n"
                )
            );
        })
      )
    );
};

/** Extracts plain source text from encoded highlighted lines for clipboard copy. */
export const highlightedPlainText = (highlighted: string): string =>
  decodeHighlighted(highlighted)
    .map((runs) => runs.map((run) => run.text).join(""))
    .join("\n");

/**
 * Splits a `CodeBlockContent` into choices and panel metadata (keeps parity
 * with tests and server renderers).
 */
export const codeBlockParts = (content: CodeBlockContent) => {
  const lineNumbers = content.lineNumbers ?? false;

  const minLines =
    content.samples.length > 1
      ? Math.max(
          ...content.samples.map((sample) =>
            highlightedLineCount(sample.highlighted)
          )
        )
      : undefined;

  const samples: readonly CodeChoice[] = content.samples.map((sample) => ({
    filename: sample.filename,
    icon: sample.icon,
    label: sample.label,
    mark: sample.mark,
    value: sample.value,
  }));

  return {
    panels: content.samples.map((sample, index) => ({
      lines: { highlighted: sample.highlighted, lineNumbers, minLines },
      slot: `panel${index}` as const,
    })),
    props: {
      copied: content.copied,
      copy: content.copy,
      label: content.label,
      response:
        content.response === undefined
          ? undefined
          : {
              filename: content.response.filename,
              label: content.response.label,
              value: content.response.value,
            },
      samples,
    },
    response:
      content.response === undefined
        ? undefined
        : {
            lines: { highlighted: content.response.highlighted, lineNumbers },
          },
  };
};
