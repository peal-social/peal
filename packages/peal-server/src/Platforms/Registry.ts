import type { Platform } from "peal-domain-social-accounts/Platform";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import type { AnyAdapter } from "./Adapter.ts";

/**
 * The platform adapters the server has, by platform. A platform without
 * one is not offered for connecting, and a call for an account on it is
 * unavailable: nothing is sent.
 */
export class PlatformAdapters extends Context.Service<
  PlatformAdapters,
  {
    /** A social platform's adapter, or a website's account (its sign-in and token only). */
    readonly of: (platform: Platform) => AnyAdapter | undefined;
    /** Every platform with an adapter, in Peal's order. */
    readonly platforms: ReadonlyArray<Platform>;
  }
>()("Peal/Platforms/PlatformAdapters") {}

/** The registry with these adapters. */
export const adaptersOf = (adapters: ReadonlyArray<AnyAdapter>) =>
  Layer.succeed(PlatformAdapters, {
    of: (platform) => adapters.find((adapter) => adapter.platform === platform),
    platforms: adapters.map((adapter) => adapter.platform),
  });

/** No adapter at all. */
export const NoPlatforms = adaptersOf([]);
