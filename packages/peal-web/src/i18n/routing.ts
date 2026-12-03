// English is the default and needs no prefix (/), French lives under /fr.
export const routing = {
  defaultLocale: "en",
  localePrefix: "as-needed",
  locales: ["en", "fr"],
} as const;

export type Locale = (typeof routing.locales)[number];

export const hasLocale = (locales: readonly Locale[], value: string | undefined): value is Locale =>
  value !== undefined && (locales as readonly string[]).includes(value);
