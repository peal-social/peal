import { bootEffectIslands } from "peal-ui/effect/astro-client";

bootEffectIslands({
  "account-pricer": async () => {
    const mod = await import("peal-ui/effect/island-account-pricer");

    return mod.hydrateAccountPricer;
  },
  "code-block": async () => {
    const mod = await import("peal-ui/effect/island-code-block");

    return mod.hydrateCodeBlock;
  },
  "connect-menu": async () => {
    const mod = await import("peal-ui/effect/island-connect-menu");

    return mod.hydrateConnectMenu;
  },
  "faq-section": async () => {
    const mod = await import("peal-ui/effect/island-faq");

    return mod.hydrateFaqSection;
  },
  "hero-stage": async () => {
    const mod = await import("peal-ui/effect/island-hero-stage");

    return mod.hydrateHeroStage;
  },
  "rate-card": async () => {
    const mod = await import("peal-ui/effect/island-rate-card");

    return mod.hydrateRateCard;
  },
  "site-footer": async () => {
    const mod = await import("peal-ui/effect/island-footer");

    return mod.hydrateSiteFooter;
  },
  "site-header": async () => {
    const mod = await import("peal-ui/effect/island-header");

    return mod.hydrateSiteHeader;
  },
});
