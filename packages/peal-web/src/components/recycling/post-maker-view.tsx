"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

/** What made a post, as the model's `Maker` says: a member (none), a recycling rule's occurrence, or a feed's item. */
export type Maker =
  | { readonly _tag: "None" }
  | {
      readonly _tag: "Recycling";
      readonly ruleId: string;
      readonly occurrence: number;
    }
  | { readonly _tag: "Feed"; readonly feedId: string };

/** The line a post made by a rule shows, with a link to that rule or feed. */
export const PostMakerView = ({
  link,
  maker,
}: {
  readonly link: ReactNode;
  readonly maker: Maker;
}) => {
  const tRecycling = useTranslations("Recycling");
  const tFeeds = useTranslations("Feeds");

  if (maker._tag === "None") {
    return null;
  }

  return (
    <p className="text-muted-foreground text-sm">
      {maker._tag === "Recycling"
        ? tRecycling("madeBy", { occurrence: maker.occurrence })
        : tFeeds("madeBy")}{" "}
      {link}
    </p>
  );
};
