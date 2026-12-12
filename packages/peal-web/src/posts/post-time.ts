import { DateTime } from "effect";

/**
 * When something about a post happened, as the Posts list, its inspector and
 * the post page's comments show it: the day, the month and the time, in the
 * locale's words.
 */
export const formatPostTime = (at: DateTime.Utc, locale: "en" | "fr"): string =>
  new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
  }).format(DateTime.toDateUtc(at));

/** Compact day and short month shown on narrow viewports (`< 640px`) so post titles keep room. */
export const formatPostDateShort = (at: DateTime.Utc, locale: "en" | "fr"): string =>
  new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
    day: "numeric",
    month: "short",
  }).format(DateTime.toDateUtc(at));
