import { Schema } from "effect";

/** The ad networks Peal reaches. */
export const AdNetworkSchema = Schema.Literals(["meta", "google"]).annotate({
  description:
    "An ad network: `meta` (Facebook and Instagram) and `google` (Google Ads; read only by default, write enabled with `PEAL_ADS_GOOGLE_WRITE=on`). Others may join them.",
  identifier: "AdNetwork",
});

export type AdNetwork = typeof AdNetworkSchema.Type;
