"use client";

import {
  Tabs as TabsPrimitive,
  TabsList as TabsListPrimitive,
  TabsPanel as TabsPanelPrimitive,
  TabsTab as TabsTabPrimitive,
} from "@ui-sdk/react/tabs";
import type * as React from "react";

import { cn } from "../lib/utils";
import {
  tabsClass,
  tabsContentClass,
  tabsListVariants,
  tabsTriggerClass,
} from "../recipes/surface";
import type { TabsListVariantProps } from "../recipes/surface";

type WithClassName<Props> = Omit<Props, "className"> & {
  readonly className?: string | undefined;
};

const Tabs = ({
  className,
  orientation = "horizontal",
  ...props
}: WithClassName<React.ComponentProps<typeof TabsPrimitive>>) => (
  <TabsPrimitive
    orientation={orientation}
    className={cn(tabsClass, className)}
    {...props}
  />
);

const TabsList = ({
  className,
  variant = "default",
  ...props
}: WithClassName<React.ComponentProps<typeof TabsListPrimitive>> &
  TabsListVariantProps) => (
  <TabsListPrimitive
    data-variant={variant}
    className={cn(tabsListVariants({ variant }), className)}
    {...props}
  />
);

const TabsTrigger = ({
  className,
  ...props
}: WithClassName<React.ComponentProps<typeof TabsTabPrimitive>>) => (
  <TabsTabPrimitive className={cn(tabsTriggerClass, className)} {...props} />
);

const TabsContent = ({
  className,
  ...props
}: WithClassName<React.ComponentProps<typeof TabsPanelPrimitive>>) => (
  <TabsPanelPrimitive className={cn(tabsContentClass, className)} {...props} />
);

export { Tabs, TabsContent, TabsList, TabsTrigger };

export { tabsListVariants } from "../recipes/surface";
