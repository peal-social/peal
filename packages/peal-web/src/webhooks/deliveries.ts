import type { Row } from "peal-domain-webhooks/Delivery/DeliveryIndex";

// A delivery's row of the log, as the page shows it: the attempts of its
// current run (a resend starts another), and how the last one ended.

/** A delivery of the log. */
export type Delivery = Row;

/** The attempts of the delivery's current run, in order. */
export const attemptsOfRun = (delivery: Delivery): Delivery["attempts"] =>
  delivery.attempts.filter(({ run }) => run === delivery.run);

/** How the last attempt of the current run ended, if one was made. */
export const lastAnswerOf = (
  delivery: Delivery
):
  | {
      readonly _tag: "Answered";
      readonly durationMs: number;
      readonly excerpt: string | null;
      readonly status: number;
    }
  | {
      readonly _tag: "Unanswered";
      readonly durationMs: number;
      readonly reason: string;
    }
  | null => {
  const last = attemptsOfRun(delivery).at(-1);

  if (last === undefined) {
    return null;
  }

  return last.outcome._tag === "Answered"
    ? {
        _tag: "Answered",
        durationMs: last.durationMs,
        excerpt: last.outcome.excerpt,
        status: last.outcome.status,
      }
    : {
        _tag: "Unanswered",
        durationMs: last.durationMs,
        reason: last.outcome.reason,
      };
};
