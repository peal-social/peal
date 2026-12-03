"use client";

import type * as React from "react";

import { cn } from "../lib/utils";
import {
  emptyStateActionsClass,
  emptyStateClass,
  emptyStateDescriptionClass,
  emptyStateHiddenClass,
  emptyStateTitleClass,
} from "../recipes/surface";
import { PixelFigure } from "./pixel-figure";

// The pixel icon's tones, dim to bright: the blue and lavender tints, then
// lavender, with blue on the brightest cells (DESIGN.md, "Empty states").
const tones = ["--brand-tint", "#EDE7FF", "--lavender", "--brand"] as const;

/**
 * What a list, a page or a pane shows when it has nothing (DESIGN.md,
 * "Empty states"): in its centre, the page's icon in pixels, a title, a
 * line or two, and the next step.
 */
const EmptyState = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="empty-state"
    className={cn(emptyStateClass, className)}
    {...props}
  />
);

/**
 * The page's icon as still pixel art, 80 px square: `icon` is an SVG, such
 * as a lucide icon. Screen readers skip it.
 */
const EmptyStateIcon = ({ icon }: { readonly icon: React.ReactNode }) => (
  <PixelFigure art={icon} className="mb-2 size-20" tones={[...tones]} />
);

const EmptyStateTitle = ({
  children,
  className,
  ...props
}: Omit<React.ComponentProps<"h2">, "children"> & {
  readonly children: React.ReactNode;
}) => (
  <h2
    data-slot="empty-state-title"
    className={cn(emptyStateTitleClass, className)}
    {...props}
  >
    {children}
  </h2>
);

const EmptyStateDescription = ({
  className,
  ...props
}: React.ComponentProps<"p">) => (
  <p
    data-slot="empty-state-description"
    className={cn(emptyStateDescriptionClass, className)}
    {...props}
  />
);

/** The next step, and at most one other: a primary and an outline button. */
const EmptyStateActions = ({
  className,
  ...props
}: React.ComponentProps<"div">) => (
  <div
    data-slot="empty-state-actions"
    className={cn(emptyStateActionsClass, className)}
    {...props}
  />
);

/**
 * How many items the filters hide, in a bordered strip, with the way to
 * show them at its end ("12 posts hidden by the filters · Clear").
 */
const EmptyStateHidden = ({
  className,
  ...props
}: React.ComponentProps<"div">) => (
  <div
    data-slot="empty-state-hidden"
    className={cn(emptyStateHiddenClass, className)}
    {...props}
  />
);

export {
  EmptyState,
  EmptyStateActions,
  EmptyStateDescription,
  EmptyStateHidden,
  EmptyStateIcon,
  EmptyStateTitle,
};
