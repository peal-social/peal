import * as React from "react";

import { cn } from "../lib/utils";
import {
  alertActionClass,
  alertDescriptionClass,
  alertTitleClass,
  alertVariants,
} from "../recipes/alert";
import type { AlertVariantProps } from "../recipes/alert";

const Alert = ({
  className,
  variant,
  ...props
}: React.ComponentProps<"div"> & AlertVariantProps) => (
  <div
    data-slot="alert"
    role="alert"
    className={cn(alertVariants({ variant }), className)}
    {...props}
  />
);

const AlertTitle = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="alert-title"
    className={cn(alertTitleClass, className)}
    {...props}
  />
);

const AlertDescription = ({
  className,
  ...props
}: React.ComponentProps<"div">) => (
  <div
    data-slot="alert-description"
    className={cn(alertDescriptionClass, className)}
    {...props}
  />
);

const AlertAction = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="alert-action"
    className={cn(alertActionClass, className)}
    {...props}
  />
);

export { Alert, AlertTitle, AlertDescription, AlertAction };
