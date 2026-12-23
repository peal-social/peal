import type { PealIconName } from "@peal/ui/tokens";

interface Product {
  readonly icon: PealIconName;
  readonly name: string;
  readonly tone: string;
}

/** Peal's four products. Each keeps the same icon and signal colour everywhere on the site. */
export const products = {
  ads: {
    icon: "megaphone",
    name: "Peal Ads",
    tone: "bg-[#9278f5] text-white dark:bg-[#b9a6ff] dark:text-black",
  },
  agents: {
    icon: "bot",
    name: "Peal Agents",
    tone: "bg-foreground text-background",
  },
  analytics: {
    icon: "barChart3",
    name: "Peal Analytics",
    tone: "bg-[#ffca00] text-black",
  },
  publish: {
    icon: "calendar",
    name: "Peal Publish",
    tone: "bg-[#415eee] text-white",
  },
} as const satisfies Record<string, Product>;

export type ProductId = keyof typeof products;
