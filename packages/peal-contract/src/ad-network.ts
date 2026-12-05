import { Schema } from "effect";

/** The ad networks Peal reaches. */
export const AdNetworkSchema = Schema.Literals([
  "meta",
  "google",
  "linkedin",
  "tiktok",
  "pinterest",
  "x",
  "reddit",
  "snapchat",
  "microsoft",
]).annotate({
  description:
    "An ad network: `meta` (Facebook and Instagram), `google` (Google Ads; write gated behind `PEAL_ADS_GOOGLE_WRITE=on`), or `linkedin` (LinkedIn Ads).",
  identifier: "AdNetwork",
});

export type AdNetwork = typeof AdNetworkSchema.Type;
