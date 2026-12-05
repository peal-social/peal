import { bootEffectIslands } from "peal-ui/effect/astro-boot";

bootEffectIslands({
  "site-footer": async () => {
    const mod = await import("peal-ui/effect/island-footer");

    return mod.hydrateSiteFooter;
  },
  "site-header": async () => {
    const mod = await import("peal-ui/effect/island-header");

    return mod.hydrateSiteHeader;
  },
});
