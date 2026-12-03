import { renderElement } from "@ui-sdk/react/primitive";
import type { PartProps } from "@ui-sdk/react/primitive";

import { cn } from "../lib/utils";
import { badgeVariants } from "../recipes/badge";
import type { BadgeVariantProps } from "../recipes/badge";

const Badge = ({
  className,
  variant = "default",
  render,
  ...props
}: Omit<PartProps<"span">, "className"> &
  BadgeVariantProps & {
    readonly className?: string | undefined;
  }) =>
  renderElement(
    "span",
    {
      ...props,
      className: cn(badgeVariants({ variant }), className),
      "data-slot": "badge",
      "data-variant": variant,
    },
    render
  );

export { Badge };

export { badgeVariants } from "../recipes/badge";
