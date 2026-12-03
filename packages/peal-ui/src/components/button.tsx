import { Button as ButtonPrimitive } from "@ui-sdk/react/button";
import type * as React from "react";

import { buttonVariants } from "../recipes/button";
import type { ButtonVariantProps } from "../recipes/button";

type Primitive = React.ComponentProps<typeof ButtonPrimitive>;

// ui-sdk's Button: a native button, or, through `render`, a link that keeps
// its link semantics. Callers may pass `undefined` for an option they leave
// unset (`onClick={canSave ? save : undefined}`), which ui-sdk's props, read
// with exactOptionalPropertyTypes, do not take: each is passed only when set.
type ButtonProps = Omit<
  React.ComponentProps<"button">,
  "children" | "className" | "disabled" | "onClick" | "style" | "type"
> &
  ButtonVariantProps & {
    readonly children?: React.ReactNode;
    readonly className?: string | undefined;
    readonly disabled?: boolean | undefined;
    readonly focusableWhenDisabled?: boolean | undefined;
    readonly onClick?: Primitive["onClick"] | undefined;
    readonly pendingAnnouncement?: string | undefined;
    readonly render?: Primitive["render"] | undefined;
    readonly style?: React.CSSProperties | undefined;
    readonly type?: Primitive["type"] | undefined;
  };

const Button = ({
  className,
  disabled,
  focusableWhenDisabled,
  onClick,
  pendingAnnouncement,
  render,
  corners = "default",
  size = "default",
  style,
  type,
  variant = "default",
  ...props
}: ButtonProps) => (
  <ButtonPrimitive
    data-slot="button"
    className={buttonVariants({ className, corners, size, variant })}
    {...props}
    {...(disabled === undefined ? {} : { disabled })}
    {...(focusableWhenDisabled === undefined ? {} : { focusableWhenDisabled })}
    {...(onClick === undefined ? {} : { onClick })}
    {...(pendingAnnouncement === undefined ? {} : { pendingAnnouncement })}
    {...(render === undefined ? {} : { render })}
    {...(style === undefined ? {} : { style })}
    {...(type === undefined ? {} : { type })}
  />
);

export { Button };

export { buttonVariants } from "../recipes/button";
