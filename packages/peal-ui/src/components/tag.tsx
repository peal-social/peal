import type { VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";

import { cn } from "../lib/utils";
import { tagClass, tagDotVariants } from "../recipes/surface";

/** A tag's colour alone: a dot, hidden from assistive technology. */
const TagDot = ({
  className,
  colour,
  ...props
}: ComponentProps<"span"> & VariantProps<typeof tagDotVariants>) => (
  <span
    aria-hidden="true"
    data-slot="tag-dot"
    className={cn(tagDotVariants({ colour }), className)}
    {...props}
  />
);

/**
 * A label filed on something: its colour as a dot, and its name, which
 * says what the colour cannot.
 */
const Tag = ({
  children,
  className,
  colour,
  ...props
}: ComponentProps<"span"> & VariantProps<typeof tagDotVariants>) => (
  <span data-slot="tag" className={cn(tagClass, className)} {...props}>
    <TagDot colour={colour} />
    <span className="truncate">{children}</span>
  </span>
);

export { Tag, TagDot };

export { tagColours } from "../recipes/surface";

export type { TagColour } from "../recipes/surface";
