import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";

const alertVariants = cva(
  "group/alert border-border relative grid w-full gap-0.5 rounded-lg border px-3 py-2.5 text-left text-sm has-data-[slot=alert-action]:relative has-data-[slot=alert-action]:pr-18 has-[>svg]:grid-cols-[auto_1fr] has-[>svg]:gap-x-2 *:[svg]:row-span-2 *:[svg]:translate-y-0.5 *:[svg]:text-current *:[svg:not([class*='size-'])]:size-4",
  {
    defaultVariants: {
      variant: "default",
    },
    variants: {
      variant: {
        default: "bg-card text-card-foreground",
        destructive:
          "border-destructive/25 bg-card text-destructive-text *:data-[slot=alert-description]:text-destructive-text/90 *:[svg]:text-current",
      },
    },
  }
);

type AlertVariantProps = VariantProps<typeof alertVariants>;

const alertTitleClass =
  "[&_a]:hover:text-foreground font-medium group-has-[>svg]/alert:col-start-2 [&_a]:underline [&_a]:underline-offset-3";

const alertDescriptionClass =
  "text-muted-foreground [&_a]:hover:text-foreground text-sm tabular-nums text-balance md:text-pretty [&_a]:underline [&_a]:underline-offset-3 [&_p:not(:last-child)]:mb-4";

const alertActionClass = "absolute top-2 right-2";

export {
  alertActionClass,
  alertDescriptionClass,
  alertTitleClass,
  alertVariants,
};

export type { AlertVariantProps };
