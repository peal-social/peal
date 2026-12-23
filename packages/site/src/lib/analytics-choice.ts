/** What a visitor said about analytics, kept in their browser. `null` means they haven't been asked. */
export type AnalyticsChoice = "accepted" | "declined";

/** We ask again after this many days, whatever the answer was. The cookie policy says the same. */
export const ANALYTICS_CHOICE_DAYS = 180;

const CHOICE_LIFETIME_MS = ANALYTICS_CHOICE_DAYS * 24 * 60 * 60 * 1000;

export const encodeAnalyticsChoice = (
  choice: AnalyticsChoice,
  nowMs: number
): string => `${choice}:${String(nowMs)}`;

/** Anything unreadable, dated in the future, or too old counts as no answer. */
export const decodeAnalyticsChoice = (
  raw: string | null,
  nowMs: number
): AnalyticsChoice | null => {
  const [choice, decidedAt] = (raw ?? "").split(":");
  const ageMs = nowMs - Number(decidedAt ?? "");

  if (
    (choice !== "accepted" && choice !== "declined") ||
    decidedAt === undefined ||
    decidedAt.length === 0 ||
    !(ageMs >= 0 && ageMs < CHOICE_LIFETIME_MS)
  ) {
    return null;
  }

  return choice;
};
