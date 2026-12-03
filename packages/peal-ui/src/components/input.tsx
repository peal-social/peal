"use client";

import { Input as InputPrimitive } from "@ui-sdk/react/input";
import type * as React from "react";

import { cn } from "../lib/utils";
import { inputClass } from "../recipes/form";

const Input = ({
  className,
  type,
  ...props
}: Omit<React.ComponentProps<typeof InputPrimitive>, "className"> & {
  readonly className?: string | undefined;
}) => (
  <InputPrimitive
    type={type}
    className={cn(inputClass, className)}
    {...props}
  />
);

export { Input };
