import { Schema } from "effect";

/** The ad networks Peal reaches. */
export const AdNetworkSchema = Schema.Literals(["meta", "google"]).annotate({
  description:
    "An ad network: `meta` is Meta's, for ads on Facebook and Instagram; `google` is Google Ads, read only (campaigns and their daily numbers, no ads, no boosts). Others may join them.",
  identifier: "AdNetwork",
});

export type AdNetwork = typeof AdNetworkSchema.Type;
