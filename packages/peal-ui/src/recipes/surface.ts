import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";

/** One bordered list container with hairline dividers (DESIGN.md, `list`). */
const listFrameClass =
  "divide-y divide-border overflow-hidden rounded-xl border border-border bg-card";

const emptyStateClass =
  "mx-auto flex min-h-[calc(100svh-14rem)] w-full max-w-md flex-1 flex-col items-center justify-center gap-3 px-4 py-12 text-center";

const emptyStateTitleClass = "text-[15px] font-semibold text-foreground";

const emptyStateDescriptionClass =
  "text-muted-foreground max-w-[28rem] text-sm text-balance";

const emptyStateActionsClass = "mt-2 flex flex-wrap justify-center gap-2";

const emptyStateHiddenClass =
  "text-muted-foreground [&_strong]:text-foreground border-border mt-2 flex items-center gap-4 rounded-lg border px-4 py-2.5 text-sm [&_strong]:font-medium";

const kbdClass =
  "bg-muted text-muted-foreground pointer-events-none inline-flex h-5 w-fit min-w-5 items-center justify-center gap-1 rounded-sm px-1 font-mono text-xs font-normal select-none [&_svg:not([class*='size-'])]:size-3";

const kbdGroupClass = "inline-flex items-center gap-1";

const kbdSequenceClass = "text-muted-foreground font-sans text-xs";

/** The colours of the theme's tag palette, by name. */
const tagColours = [
  "gray",
  "red",
  "orange",
  "amber",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
] as const;

type TagColour = (typeof tagColours)[number];

const tagDotVariants = cva("inline-block size-2 shrink-0 rounded-full", {
  defaultVariants: { colour: "gray" },
  variants: {
    colour: {
      amber: "bg-tag-amber",
      blue: "bg-tag-blue",
      gray: "bg-tag-gray",
      green: "bg-tag-green",
      orange: "bg-tag-orange",
      pink: "bg-tag-pink",
      purple: "bg-tag-purple",
      red: "bg-tag-red",
      teal: "bg-tag-teal",
    },
  },
});

const tagClass =
  "border-border bg-card text-foreground inline-flex h-5 w-fit max-w-full shrink-0 items-center gap-1.5 rounded-sm border px-2 text-xs font-medium whitespace-nowrap";

const tabsClass = "group/tabs flex gap-2 data-horizontal:flex-col";

const tabsListVariants = cva(
  "group/tabs-list text-muted-foreground inline-flex w-fit items-center justify-center rounded-lg p-[3px] group-data-horizontal/tabs:h-8.5 group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col data-[variant=line]:rounded-none",
  {
    defaultVariants: {
      variant: "default",
    },
    variants: {
      variant: {
        default: "bg-muted",
        line: "gap-1 bg-transparent",
      },
    },
  }
);

type TabsListVariantProps = VariantProps<typeof tabsListVariants>;

const tabsTriggerClass =
  "text-foreground/60 hover:text-foreground focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:outline-ring relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-2.5 py-0.5 text-sm font-medium whitespace-nowrap transition-all group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start focus-visible:ring-[3px] focus-visible:outline-1 disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 group-data-[variant=default]/tabs-list:data-[selected]:shadow-sm group-data-[variant=default]/tabs-list:aria-selected:bg-card group-data-[variant=default]/tabs-list:aria-selected:text-foreground group-data-[variant=default]/tabs-list:aria-selected:shadow-xs data-[selected]:bg-card data-[selected]:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

const tabsContentClass = "flex-1 text-sm outline-none";

const skeletonClass = "bg-muted animate-pulse rounded-md";

const separatorClass = "bg-border shrink-0";

export {
  emptyStateActionsClass,
  emptyStateClass,
  emptyStateDescriptionClass,
  emptyStateHiddenClass,
  emptyStateTitleClass,
  kbdClass,
  kbdGroupClass,
  kbdSequenceClass,
  listFrameClass,
  separatorClass,
  skeletonClass,
  tabsClass,
  tabsContentClass,
  tabsListVariants,
  tabsTriggerClass,
  tagClass,
  tagColours,
  tagDotVariants,
};

export type { TabsListVariantProps, TagColour };
