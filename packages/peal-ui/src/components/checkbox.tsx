"use client";

import {
  Checkbox as CheckboxPrimitive,
  CheckboxIndicator,
} from "@ui-sdk/react/checkbox";
import { CheckIcon, MinusIcon } from "lucide-react";
import type * as React from "react";

import { cn } from "../lib/utils";
import {
  checkboxBoxClass,
  checkboxControlClass,
  checkboxIndicatorClass,
} from "../recipes/form";

/**
 * ui-sdk renders the checkbox's native input, which the form submits, after
 * the control and absolutely positioned. The `checkbox-control` box around
 * both is its positioning context, so the input stays inside the control's
 * box: without it, the input is laid out against a distant ancestor, and
 * below the fold of a scrolling panel it stretches the document. The box is
 * the `peer` a following label reads; `className` still styles the control.
 * A box that stands for several (`checked="indeterminate"`, some of them
 * ticked) shows a dash.
 */
const Checkbox = ({
  className,
  ...props
}: Omit<
  React.ComponentProps<typeof CheckboxPrimitive>,
  "children" | "className"
> & {
  readonly className?: string | undefined;
}) => (
  <span data-slot="checkbox-control" className={checkboxControlClass}>
    <CheckboxPrimitive className={cn(checkboxBoxClass, className)} {...props}>
      <CheckboxIndicator className={checkboxIndicatorClass}>
        {(state) => (state.indeterminate ? <MinusIcon /> : <CheckIcon />)}
      </CheckboxIndicator>
    </CheckboxPrimitive>
  </span>
);

export { Checkbox };
