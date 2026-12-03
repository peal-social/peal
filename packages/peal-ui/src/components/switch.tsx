"use client";

import { Switch as SwitchPrimitive, SwitchThumb } from "@ui-sdk/react/switch";
import type * as React from "react";

import { cn } from "../lib/utils";
import {
  switchControlClass,
  switchThumbClass,
  switchTrackClass,
} from "../recipes/form";

/**
 * A setting that takes effect as soon as it changes (DESIGN.md,
 * "`switch`"): a 32 by 18 px track, `input` when off and ink when on,
 * its white thumb sliding to the end. Its label says what the setting is
 * and stays the same either way.
 *
 * ui-sdk renders the switch's native input after the control, absolutely
 * positioned: the `switch-control` box around both keeps it inside the
 * control's box (see `Checkbox`), and is the `peer` a following label
 * reads. `className` still styles the control.
 */
const Switch = ({
  className,
  ...props
}: Omit<
  React.ComponentProps<typeof SwitchPrimitive>,
  "children" | "className"
> & {
  readonly className?: string | undefined;
}) => (
  <span data-slot="switch-control" className={switchControlClass}>
    <SwitchPrimitive
      data-slot="switch"
      className={cn(switchTrackClass, className)}
      {...props}
    >
      <SwitchThumb data-slot="switch-thumb" className={switchThumbClass} />
    </SwitchPrimitive>
  </span>
);

export { Switch };
