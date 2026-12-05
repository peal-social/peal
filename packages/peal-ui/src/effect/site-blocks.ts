import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Check, ChevronDown, Copy, Globe, Menu as MenuIcon, X } from "lucide";

import type { PriceBand } from "../lib/graduated";
import { decodeHighlighted } from "../lib/highlighted-code";
import type { CodeTokenKind } from "../lib/highlighted-code";
import type { ThemePreference } from "../lib/theme";
import { cx } from "./cx";
import { icon } from "./icon";
import { uiAccordion, uiTabs } from "./overlays";
import { pealMark } from "./peal-mark";
import {
  buttonClasses,
  uiButton,
  uiLinkButton,
  uiSlider,
  uiThemeToggle,
} from "./primitives";
import { uiSiteIcon, uiSiteMark } from "./site-icons";
import type { SiteIcon, SiteMark } from "./site-icons";

// ---------------------------------------------------------------------------
// BrandField
// ---------------------------------------------------------------------------

const fieldGlowConfigs = [
  {
    className:
      "left-(--field-blue-x) top-(--field-blue-y) h-[calc(var(--m)*var(--field-blue-height))] w-[calc(var(--m)*var(--field-blue-width))] bg-(--field-blue-colour) opacity-(--field-blue-opacity) blur-[calc(var(--m)*var(--field-blue-blur))] [mix-blend-mode:var(--field-blue-blend)]",
    name: "blue",
  },
  {
    className:
      "left-(--field-lavender-x) top-(--field-lavender-y) h-[calc(var(--m)*var(--field-lavender-height))] w-[calc(var(--m)*var(--field-lavender-width))] bg-(--field-lavender-colour) opacity-(--field-lavender-opacity) blur-[calc(var(--m)*var(--field-lavender-blur))] [mix-blend-mode:var(--field-lavender-blend)]",
    name: "lavender",
  },
  {
    className:
      "left-(--field-lavender-deep-x) top-(--field-lavender-deep-y) h-[calc(var(--m)*var(--field-lavender-deep-height))] w-[calc(var(--m)*var(--field-lavender-deep-width))] bg-(--field-lavender-deep-colour) opacity-(--field-lavender-deep-opacity) blur-[calc(var(--m)*var(--field-lavender-deep-blur))] [mix-blend-mode:var(--field-lavender-deep-blend)]",
    name: "lavender-deep",
  },
  {
    className:
      "left-(--field-halo-x) top-(--field-halo-y) h-[calc(var(--m)*var(--field-halo-height))] w-[calc(var(--m)*var(--field-halo-width))] bg-(--field-halo-colour) opacity-(--field-halo-opacity) blur-[calc(var(--m)*var(--field-halo-blur))] [mix-blend-mode:var(--field-halo-blend)]",
    name: "halo",
  },
  {
    className:
      "left-(--field-sun-x) top-(--field-sun-y) h-[calc(var(--m)*var(--field-sun-height))] w-[calc(var(--m)*var(--field-sun-width))] bg-(--field-sun-colour) opacity-(--field-sun-opacity) blur-[calc(var(--m)*var(--field-sun-blur))] [mix-blend-mode:var(--field-sun-blend)]",
    name: "sun",
  },
] as const;

const fieldTick = <Msg>(h: Html.H<Msg>, className: string) =>
  h.span
    .class(cx("absolute -ms-[5px] -mt-[5px] size-[11px]", className))
    .children(
      h.span.class("absolute start-0 top-[5px] h-px w-full bg-(--field-tick)"),
      h.span.class("absolute start-[5px] top-0 h-full w-px bg-(--field-tick)")
    );

export const uiBrandField = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly captions?:
      | {
          readonly start?: string | undefined;
          readonly end?: string | undefined;
        }
      | undefined;
    readonly rails?: boolean | undefined;
    readonly railsClassName?: string | undefined;
    readonly className?: string | undefined;
  },
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.div
    .attr("data-slot", "brand-field")
    .class(
      cx(
        "relative isolate overflow-hidden bg-(image:--field-base) text-(--field-foreground)",
        options.className
      )
    )
    .children(
      h.div
        .attr("aria-hidden", "true")
        .class(
          "pointer-events-none absolute inset-0 -z-10 overflow-hidden [container-type:size] [--m:max(100cqw,220cqh)]"
        )
        .children(
          ...fieldGlowConfigs.map((glow) =>
            h.span
              .key(glow.name)
              .attr("data-glow", glow.name)
              .class(
                cx(
                  "absolute -translate-x-1/2 -translate-y-1/2 rounded-full",
                  glow.className
                )
              )
          )
        ),
      options.rails !== false &&
        h.div
          .attr("aria-hidden", "true")
          .class("pointer-events-none absolute inset-0 -z-10 overflow-hidden")
          .children(
            h.div
              .class(
                cx(
                  "absolute inset-x-[13%] inset-y-[14%]",
                  options.railsClassName
                )
              )
              .children(
                h.span.class(
                  "absolute -inset-y-[100vmax] start-0 w-px bg-(--field-rail)"
                ),
                h.span.class(
                  "absolute -inset-y-[100vmax] start-full w-px bg-(--field-rail)"
                ),
                h.span.class(
                  "absolute -inset-x-[100vmax] top-0 h-px bg-(--field-rail)"
                ),
                h.span.class(
                  "absolute -inset-x-[100vmax] top-full h-px bg-(--field-rail)"
                ),
                fieldTick(h, "start-0 top-0"),
                fieldTick(h, "start-full top-0"),
                fieldTick(h, "start-0 top-full"),
                fieldTick(h, "start-full top-full"),
                options.captions?.start !== undefined &&
                  h.span
                    .class(
                      "absolute start-2 top-full mt-2 font-mono text-xs tracking-[0.04em] lowercase text-(--field-caption)"
                    )
                    .children(options.captions.start),
                options.captions?.end !== undefined &&
                  h.span
                    .class(
                      "absolute end-2 top-full mt-2 font-mono text-xs tracking-[0.04em] lowercase text-(--field-caption)"
                    )
                    .children(options.captions.end)
              )
          ),
      ...children
    );

// ---------------------------------------------------------------------------
// SectionOpener & Eyebrow
// ---------------------------------------------------------------------------

export const uiEyebrow = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly text: string;
    readonly index?: string | undefined;
    readonly icon?: SiteIcon | undefined;
    readonly className?: string | undefined;
  }
) =>
  h.p
    .attr("data-slot", "eyebrow")
    .class(
      cx(
        "inline-flex items-center gap-2 font-mono text-xs tracking-[0.04em] text-muted-foreground tabular-nums",
        options.className
      )
    )
    .children(
      options.icon !== undefined &&
        uiSiteIcon(h, options.icon, "size-3.5 text-brand-text"),
      options.index !== undefined &&
        h.span.class("text-ink-tertiary").children(`[ ${options.index} ] ·`),
      h.span.children(options.text)
    );

export const uiSectionOpener = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly eyebrow: string;
    readonly index?: string;
    readonly title: string;
    readonly mutedTitle?: string;
    readonly description?: string;
    readonly icon?: SiteIcon;
    readonly id?: string;
    readonly className?: string;
  }
) => {
  const header = h.header
    .attr("data-slot", "section-opener")
    .class(
      cx(
        "border-border mx-auto flex max-w-6xl flex-col gap-3 border-b px-6 py-12 sm:px-8 sm:py-16",
        options.className
      )
    )
    .children(
      uiEyebrow(h, {
        icon: options.icon,
        index: options.index,
        text: options.eyebrow,
      }),
      h.h2
        .class(
          "max-w-3xl text-2xl leading-[1.15] font-semibold tracking-[-0.025em] text-foreground text-balance sm:text-[34px]"
        )
        .children(
          options.title,
          options.mutedTitle !== undefined &&
            h.span
              .class("text-muted-foreground")
              .children(` ${options.mutedTitle}`)
        ),
      options.description !== undefined &&
        h.p
          .class("max-w-2xl text-base leading-relaxed text-muted-foreground")
          .children(options.description)
    );

  return options.id === undefined ? header : header.attr("id", options.id);
};

// ---------------------------------------------------------------------------
// ProductShowcase (16px hairline frame in both light & dark)
// ---------------------------------------------------------------------------

export const uiProductShowcase = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly title?: string;
    readonly url?: string;
    readonly className?: string;
  },
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.div
    .attr("data-slot", "product-showcase")
    .class(
      cx(
        "border-border bg-card surface-highlight overflow-hidden rounded-frame border",
        options.className
      )
    )
    .children(
      (options.title !== undefined || options.url !== undefined) &&
        h.div
          .class(
            "border-border bg-muted/60 flex items-center justify-between gap-3 border-b px-4 py-2.5"
          )
          .children(
            h.div
              .attr("aria-hidden", "true")
              .class("flex items-center gap-1.5")
              .children(
                h.span.class("bg-hairline-strong size-2.5 rounded-full"),
                h.span.class("bg-hairline-strong size-2.5 rounded-full"),
                h.span.class("bg-hairline-strong size-2.5 rounded-full")
              ),
            options.url !== undefined &&
              h.span
                .class(
                  "border-border bg-card truncate rounded-md border px-2.5 py-0.5 font-mono text-[11px] text-muted-foreground"
                )
                .children(options.url),
            options.title !== undefined &&
              h.span
                .class("font-mono text-[11px] text-ink-tertiary")
                .children(options.title)
          ),
      h.div.class("p-4 sm:p-5").children(...children)
    );

// ---------------------------------------------------------------------------
// FeatureGrid (3-up -> 2-up -> 1-up hairline grid)
// ---------------------------------------------------------------------------

export interface SiteFeatureCell {
  readonly id: string;
  readonly icon?: SiteIcon;
  readonly title: string;
  readonly description: string;
  readonly badge?: string;
}

export const uiFeatureGrid = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly features: readonly SiteFeatureCell[];
    readonly columns?: 2 | 3;
    readonly className?: string;
  }
) =>
  h.div
    .attr("data-slot", "feature-grid")
    .class(
      cx(
        "border-border bg-border mx-auto grid max-w-6xl gap-px border-b",
        options.columns === 2
          ? "grid-cols-1 md:grid-cols-2"
          : "grid-cols-1 md:grid-cols-2 lg:grid-cols-3",
        options.className
      )
    )
    .children(
      ...options.features.map((cell) =>
        h.article
          .key(cell.id)
          .attr("data-slot", "feature-cell")
          .class("bg-card flex flex-col gap-2.5 p-6 sm:p-7")
          .children(
            h.div
              .class("flex items-center justify-between gap-2")
              .children(
                cell.icon !== undefined &&
                  h.span
                    .class(
                      "border-border bg-muted inline-flex size-8 items-center justify-center rounded-lg border text-foreground"
                    )
                    .children(uiSiteIcon(h, cell.icon, "size-4")),
                cell.badge !== undefined &&
                  h.span
                    .class(
                      "bg-brand-tint text-brand-text rounded-sm px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums"
                    )
                    .children(cell.badge)
              ),
            h.h3
              .class("text-[15px] font-semibold tracking-tight text-foreground")
              .children(cell.title),
            h.p
              .class("text-sm leading-relaxed text-muted-foreground")
              .children(cell.description)
          )
      )
    );

// ---------------------------------------------------------------------------
// CodeBlock (dual-theme token-driven syntax highlighting + language tabs + copy)
// ---------------------------------------------------------------------------

const codeTokenClass: Readonly<Record<CodeTokenKind, string>> = {
  comment: "text-code-comment",
  constant: "text-code-constant",
  deleted: "text-code-deleted",
  keyword: "text-code-keyword",
  punctuation: "text-code-punctuation",
  string: "text-code-string",
  type: "text-code-type",
};

export interface SiteCodeSample {
  readonly id: string;
  readonly label: string;
  readonly filename?: string;
  readonly highlighted: string;
  readonly plainText: string;
}

export const uiCodeBlock = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly samples: readonly SiteCodeSample[];
    readonly activeId: string;
    readonly copied: boolean;
    readonly copyLabel: string;
    readonly copiedLabel: string;
    readonly onSelect: (id: string) => Msg;
    readonly onCopy: (text: string) => Msg;
    readonly className?: string;
  }
) => {
  const active =
    options.samples.find((s) => s.id === options.activeId) ??
    options.samples[0];

  if (active === undefined) {
    return null;
  }

  const lines = decodeHighlighted(active.highlighted);

  return h.div
    .attr("data-slot", "code-block")
    .class(
      cx(
        "border-border bg-code-background overflow-hidden rounded-xl border text-sm",
        options.className
      )
    )
    .children(
      h.div
        .class(
          "border-border bg-card flex items-center justify-between gap-2 border-b px-3 py-2"
        )
        .children(
          h.div
            .attrs({ "aria-label": "Language", role: "tablist" })
            .class("flex items-center gap-1 overflow-x-auto")
            .children(
              ...options.samples.map((sample) => {
                const selected = sample.id === active.id;

                return h.button
                  .key(sample.id)
                  .attrs({
                    "aria-selected": selected ? "true" : "false",
                    "data-active": selected ? "" : undefined,
                    role: "tab",
                    type: "button",
                  })
                  .class(
                    cx(
                      "cursor-pointer rounded-md px-2.5 py-1 font-mono text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      selected
                        ? "bg-muted text-foreground font-medium"
                        : "text-muted-foreground hover:text-foreground"
                    )
                  )
                  .on("click", () => options.onSelect(sample.id))
                  .children(sample.label);
              })
            ),
          h.div.class("flex items-center gap-2").children(
            active.filename !== undefined &&
              h.span
                .class("hidden font-mono text-xs text-ink-tertiary sm:inline")
                .children(active.filename),
            uiButton(h, {
              ariaLabel: options.copied
                ? options.copiedLabel
                : options.copyLabel,
              onPress: options.onCopy(active.plainText),
              size: "xs",
              variant: "ghost",
            }).children(
              icon(h, options.copied ? Check : Copy, "size-3.5"),
              h.span.children(
                options.copied ? options.copiedLabel : options.copyLabel
              )
            )
          )
        ),
      h.pre
        .class(
          "text-code-foreground overflow-x-auto p-4 font-mono text-[13px] leading-relaxed tabular-nums"
        )
        .children(
          h.code.children(
            ...lines.map((line, li) =>
              h.span
                .key(String(li))
                .class("block min-h-[1.5em]")
                .children(
                  ...line.map((run, ri) =>
                    run.kind === undefined
                      ? run.text
                      : h.span
                          .key(String(ri))
                          .class(codeTokenClass[run.kind])
                          .children(run.text)
                  )
                )
            )
          )
        )
    );
};

// ---------------------------------------------------------------------------
// AccountPricer & RateCard
// ---------------------------------------------------------------------------

export const uiAccountPricer = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly accounts: number;
    readonly min?: number;
    readonly max?: number;
    readonly bands: readonly PriceBand[];
    readonly monthlyTotalFormatted: string;
    readonly perAccountFormatted: string;
    readonly labels: {
      readonly accountsLabel: string;
      readonly totalLabel: string;
      readonly averageLabel: string;
      readonly ctaLabel?: string;
      readonly ctaHref?: string;
    };
    readonly onAccountsChange: (accounts: number) => Msg;
    readonly className?: string;
  }
) =>
  h.div
    .attr("data-slot", "account-pricer")
    .class(
      cx(
        "border-border bg-card surface-highlight flex flex-col gap-5 rounded-xl border p-6",
        options.className
      )
    )
    .children(
      h.div
        .class("flex flex-wrap items-baseline justify-between gap-4")
        .children(
          h.div
            .class("flex flex-col gap-1")
            .children(
              h.span
                .class(
                  "font-mono text-xs tracking-[0.04em] text-muted-foreground"
                )
                .children(options.labels.accountsLabel),
              h.span
                .class(
                  "text-3xl font-semibold tracking-tight text-foreground tabular-nums"
                )
                .children(String(options.accounts))
            ),
          h.div
            .class("flex flex-col items-end gap-1 text-right")
            .children(
              h.span
                .class(
                  "font-mono text-xs tracking-[0.04em] text-muted-foreground"
                )
                .children(options.labels.totalLabel),
              h.span
                .class(
                  "text-3xl font-semibold tracking-tight text-foreground tabular-nums"
                )
                .children(options.monthlyTotalFormatted),
              h.span
                .class("text-xs text-muted-foreground tabular-nums")
                .children(
                  options.labels.averageLabel.replace(
                    "{price}",
                    options.perAccountFormatted
                  )
                )
            )
        ),
      uiSlider(h, {
        ariaLabel: options.labels.accountsLabel,
        key: `${options.key}-slider`,
        max: options.max ?? 100,
        min: options.min ?? 1,
        onMove: options.onAccountsChange,
        step: 1,
        value: options.accounts,
      }),
      options.labels.ctaLabel !== undefined &&
        options.labels.ctaHref !== undefined &&
        h.div.class("flex justify-end").children(
          uiLinkButton(h, {
            href: options.labels.ctaHref,
            size: "default",
            variant: "brand",
          }).children(options.labels.ctaLabel)
        )
    );

export interface SiteRateCardGroup {
  readonly id: string;
  readonly title: string;
  readonly icon?: SiteIcon;
  readonly rows: readonly {
    readonly label: string;
    readonly value: string;
    readonly included?: boolean;
  }[];
}

export const uiRateCard = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly openGroups: readonly string[];
    readonly groups: readonly SiteRateCardGroup[];
    readonly onToggleGroups: (open: readonly string[]) => Msg;
    readonly className?: string;
  }
) =>
  uiAccordion(h, {
    className: cx("mx-auto max-w-6xl px-6 sm:px-8", options.className),
    items: options.groups.map((group) => ({
      content: h.div.class("divide-hairline-tertiary divide-y").children(
        ...group.rows.map((row, idx) =>
          h.div
            .key(String(idx))
            .class(
              "flex items-center justify-between gap-4 py-2.5 text-sm tabular-nums"
            )
            .children(
              h.span.class("text-foreground").children(row.label),
              h.span
                .class(
                  "inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground"
                )
                .children(
                  row.included === true &&
                    icon(h, Check, "size-3.5 text-success-text"),
                  row.value
                )
            )
        )
      ),
      title: group.title,
      value: group.id,
    })),
    key: options.key,
    multiple: true,
    onChange: options.onToggleGroups,
    value: options.openGroups,
  });

// ---------------------------------------------------------------------------
// FaqSection, CtaBand, ChangelogRow, HeroStage
// ---------------------------------------------------------------------------

export interface SiteFaqGroup {
  readonly id: string;
  readonly title?: string;
  readonly questions: readonly {
    readonly id: string;
    readonly question: string;
    readonly answer: string;
  }[];
}

export const uiFaqSection = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly openItems: readonly string[];
    readonly groups: readonly SiteFaqGroup[];
    readonly onToggle: (open: readonly string[]) => Msg;
    readonly className?: string;
  }
) => {
  const flatItems = options.groups.flatMap((g) =>
    g.questions.map((q) => ({
      content: h.p
        .class("text-sm leading-relaxed text-muted-foreground")
        .children(q.answer),
      title: q.question,
      value: q.id,
    }))
  );

  return h.section
    .attr("data-slot", "faq-section")
    .class(cx("mx-auto max-w-3xl px-6 py-12 sm:px-8", options.className))
    .children(
      uiAccordion(h, {
        items: flatItems,
        key: options.key,
        multiple: false,
        onChange: options.onToggle,
        value: options.openItems,
      })
    );
};

export const uiCtaBand = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly eyebrow?: string;
    readonly title: string;
    readonly description?: string;
    readonly primaryAction: { readonly label: string; readonly href: string };
    readonly secondaryAction?: {
      readonly label: string;
      readonly href: string;
    };
    readonly captions?: {
      readonly start?: string;
      readonly end?: string;
    };
    readonly className?: string;
  }
) =>
  uiBrandField(
    h,
    {
      captions: options.captions,
      className: cx(
        "border-border mx-auto max-w-6xl border-y px-6 py-16 text-center sm:px-10 sm:py-20",
        options.className
      ),
    },
    h.div
      .class("mx-auto flex max-w-2xl flex-col items-center gap-4")
      .children(
        options.eyebrow !== undefined &&
          h.p
            .class("font-mono text-xs tracking-[0.04em] text-white/75")
            .children(options.eyebrow),
        h.h2
          .class(
            "text-2xl leading-[1.12] font-semibold tracking-[-0.025em] text-white text-balance sm:text-4xl"
          )
          .children(options.title),
        options.description !== undefined &&
          h.p
            .class("max-w-xl text-base leading-relaxed text-white/80")
            .children(options.description),
        h.div
          .class("mt-2 flex flex-wrap items-center justify-center gap-3")
          .children(
            h.a
              .attr("href", options.primaryAction.href)
              .class(
                "bg-white text-[#0c0a09] hover:bg-white/90 inline-flex h-9.5 items-center justify-center rounded-lg px-4 text-sm font-medium transition-colors"
              )
              .children(options.primaryAction.label),
            options.secondaryAction !== undefined &&
              h.a
                .attr("href", options.secondaryAction.href)
                .class(
                  "border-white/25 bg-white/10 text-white hover:bg-white/20 inline-flex h-9.5 items-center justify-center rounded-lg border px-4 text-sm font-medium backdrop-blur-xs transition-colors"
                )
                .children(options.secondaryAction.label)
          )
      )
  );

export const uiChangelogRow = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly version: string;
    readonly date: string;
    readonly title: string;
    readonly summary?: string;
    readonly body?: View.Content<Msg, R>;
    readonly className?: string;
  }
) =>
  h.article
    .attr("data-slot", "changelog-row")
    .class(
      cx(
        "border-border grid grid-cols-1 gap-4 border-b py-10 md:grid-cols-[12rem_minmax(0,1fr)] md:gap-8",
        options.className
      )
    )
    .children(
      h.div
        .class("flex flex-col gap-1 tabular-nums")
        .children(
          h.span
            .class("font-mono text-xs font-medium text-brand-text")
            .children(options.version),
          h.time
            .class("font-mono text-xs text-muted-foreground")
            .children(options.date)
        ),
      h.div
        .class("flex min-w-0 flex-col gap-3")
        .children(
          h.h2
            .class("text-xl font-semibold tracking-[-0.02em] text-foreground")
            .children(options.title),
          options.summary !== undefined &&
            h.p
              .class("text-sm leading-relaxed text-muted-foreground")
              .children(options.summary),
          options.body ?? null
        )
    );

export const uiHeroStage = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly activeTab: string;
    readonly tabs: readonly {
      readonly value: string;
      readonly label: string;
      readonly content: View.Content<Msg, R>;
    }[];
    readonly onTabChange: (value: string) => Msg;
    readonly className?: string;
  }
) =>
  h.div
    .attr("data-slot", "hero-stage")
    .class(cx("mx-auto w-full max-w-5xl", options.className))
    .children(
      uiTabs(h, {
        key: options.key,
        onChange: options.onTabChange,
        panel: (active) => {
          const found =
            options.tabs.find((t) => t.value === active) ?? options.tabs[0];

          return found === undefined ? h.div : found.content;
        },
        tabs: options.tabs.map((t) => ({ label: t.label, value: t.value })),
        value: options.activeTab,
      })
    );

// ---------------------------------------------------------------------------
// SiteHeader (sticky 56px with ThemeToggle) & SiteFooter
// ---------------------------------------------------------------------------

export interface SiteHeaderNavItem {
  readonly label: string;
  readonly href: string;
  readonly current?: boolean;
}

export const uiSiteHeader = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly brandHref: string;
    readonly brandLabel?: string;
    readonly nav: readonly SiteHeaderNavItem[];
    readonly themePreference: ThemePreference;
    readonly onThemeChange: (next: ThemePreference) => Msg;
    readonly mobileOpen: boolean;
    readonly onToggleMobile: () => Msg;
    readonly githubHref?: string;
    readonly githubStars?: number;
    readonly loginAction?: { readonly label: string; readonly href: string };
    readonly primaryAction?: { readonly label: string; readonly href: string };
  }
) =>
  h.header
    .attr("data-slot", "site-header")
    .class(
      "border-border bg-background/85 sticky top-0 z-40 h-14 border-b backdrop-blur-md"
    )
    .children(
      h.div
        .class(
          "mx-auto flex h-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6"
        )
        .children(
          h.div.class("flex items-center gap-6").children(
            h.a
              .attrs({
                "aria-label": options.brandLabel ?? "Peal home page",
                href: options.brandHref,
              })
              .class(
                "inline-flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground"
              )
              .children(pealMark(h, "size-5"), h.span.children("Peal")),
            h.nav
              .attr("aria-label", "Main")
              .class("hidden items-center gap-1 md:flex")
              .children(
                ...options.nav.map((item) =>
                  h.a
                    .key(item.href)
                    .attrs({
                      "aria-current":
                        item.current === true ? "page" : undefined,
                      href: item.href,
                    })
                    .class(
                      cx(
                        "rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors",
                        item.current === true
                          ? "bg-accent text-foreground"
                          : "text-muted-foreground hover:bg-accent/70 hover:text-foreground"
                      )
                    )
                    .children(item.label)
                )
              )
          ),
          h.div.class("flex items-center gap-2").children(
            uiThemeToggle(h, {
              compact: true,
              onChange: options.onThemeChange,
              preference: options.themePreference,
            }),
            options.loginAction !== undefined &&
              uiLinkButton(h, {
                className: "hidden sm:inline-flex",
                href: options.loginAction.href,
                size: "sm",
                variant: "ghost",
              }).children(options.loginAction.label),
            options.primaryAction !== undefined &&
              uiLinkButton(h, {
                href: options.primaryAction.href,
                size: "sm",
                variant: "brand",
              }).children(options.primaryAction.label),
            uiButton(h, {
              ariaLabel: options.mobileOpen ? "Close menu" : "Open menu",
              className: "md:hidden",
              onPress: options.onToggleMobile(),
              size: "icon-sm",
              variant: "ghost",
            }).children(icon(h, options.mobileOpen ? X : MenuIcon, "size-4"))
          )
        ),
      options.mobileOpen &&
        h.div
          .attr("data-slot", "site-header-mobile")
          .class("border-border bg-card border-b px-4 py-3 md:hidden")
          .children(
            h.nav
              .attr("aria-label", "Mobile")
              .class("flex flex-col gap-1")
              .children(
                ...options.nav.map((item) =>
                  h.a
                    .key(item.href)
                    .attr("href", item.href)
                    .class(
                      "rounded-md px-2.5 py-2 text-sm font-medium text-foreground hover:bg-accent"
                    )
                    .children(item.label)
                )
              )
          )
    );

export interface SiteFooterGroup {
  readonly label: string;
  readonly links: readonly {
    readonly label: string;
    readonly href: string;
    readonly current?: boolean;
  }[];
}

export const uiSiteFooter = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly brandHref: string;
    readonly columns: readonly SiteFooterGroup[];
    readonly copyright: string;
    readonly locales?: readonly {
      readonly code: string;
      readonly label: string;
      readonly href: string;
      readonly current?: boolean;
    }[];
  }
) =>
  h.footer
    .attr("data-slot", "site-footer")
    .class("border-border bg-background border-t text-sm")
    .children(
      h.div.class("mx-auto max-w-6xl px-6 py-12 sm:px-8").children(
        h.div
          .class("grid grid-cols-2 gap-8 sm:grid-cols-3 lg:grid-cols-5")
          .children(
            h.div
              .class(
                "col-span-2 flex flex-col gap-3 sm:col-span-3 lg:col-span-1"
              )
              .children(
                h.a
                  .attr("href", options.brandHref)
                  .class(
                    "inline-flex w-fit items-center gap-2 font-semibold tracking-tight text-foreground"
                  )
                  .children(pealMark(h, "size-5"), h.span.children("Peal")),
                h.p
                  .class("text-xs text-muted-foreground")
                  .children(options.copyright)
              ),
            ...options.columns.map((col) =>
              h.div
                .key(col.label)
                .class("flex flex-col gap-2.5")
                .children(
                  h.h3
                    .class(
                      "font-mono text-xs font-medium tracking-[0.04em] text-ink-tertiary uppercase"
                    )
                    .children(col.label),
                  h.ul.class("flex flex-col gap-1.5").children(
                    ...col.links.map((link) =>
                      h.li.key(link.href).children(
                        h.a
                          .attrs({
                            "aria-current":
                              link.current === true ? "page" : undefined,
                            href: link.href,
                          })
                          .class(
                            "text-[13px] text-muted-foreground transition-colors hover:text-foreground"
                          )
                          .children(link.label)
                      )
                    )
                  )
                )
            )
          ),
        options.locales !== undefined &&
          options.locales.length > 0 &&
          h.div
            .class(
              "border-border mt-10 flex flex-wrap items-center justify-between gap-3 border-t pt-6"
            )
            .children(
              h.div
                .class(
                  "inline-flex items-center gap-2 text-xs text-muted-foreground"
                )
                .children(
                  icon(h, Globe, "size-3.5"),
                  ...options.locales.map((loc) =>
                    h.a
                      .key(loc.code)
                      .attrs({
                        "aria-current":
                          loc.current === true ? "true" : undefined,
                        href: loc.href,
                      })
                      .class(
                        cx(
                          "rounded-sm px-1.5 py-0.5 transition-colors",
                          loc.current === true
                            ? "bg-accent font-medium text-foreground"
                            : "hover:text-foreground"
                        )
                      )
                      .children(loc.label)
                  )
                )
            )
      )
    );

export const uiConnectMenu = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly open: boolean;
    readonly label: string;
    readonly clients: readonly {
      readonly id: string;
      readonly label: string;
      readonly href: string;
      readonly mark: SiteMark;
    }[];
    readonly onToggle: () => Msg;
    readonly className?: string;
  }
) =>
  h.div
    .attr("data-slot", "connect-menu")
    .class(cx("relative inline-block", options.className))
    .children(
      h.button
        .attrs({
          "aria-expanded": options.open ? "true" : "false",
          "aria-haspopup": "menu",
          type: "button",
        })
        .class(buttonClasses("outline", "default"))
        .on("click", () => options.onToggle())
        .children(options.label, icon(h, ChevronDown, "size-3.5")),
      options.open &&
        h.div
          .attrs({ role: "menu" })
          .class(
            "border-hairline-strong bg-popover text-popover-foreground shadow-overlay absolute left-0 z-40 mt-1.5 min-w-52 rounded-lg border p-1"
          )
          .children(
            ...options.clients.map((client) =>
              h.a
                .key(client.id)
                .attrs({ href: client.href, role: "menuitem" })
                .class(
                  "hover:bg-accent flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] text-foreground transition-colors"
                )
                .children(
                  uiSiteMark(h, client.mark, "size-4"),
                  h.span.children(client.label)
                )
            )
          )
    );
