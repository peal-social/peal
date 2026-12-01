import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import { maxResend } from "peal-domain-webhooks/Limits";

import { failedToSendAgain } from "#webhooks/failed-again.ts";

const delivery = (deliveryId: string, minute: number, status: string) => ({
  createdAt: DateTime.makeUnsafe(
    `2026-11-10T09:${String(minute).padStart(2, "0")}:00Z`
  ),
  deliveryId,
  status,
});

describe(failedToSendAgain, () => {
  it("names the failed deliveries, oldest first, as the log lists them newest first", () => {
    expect(
      failedToSendAgain([
        delivery("c~ep", 3, "failed"),
        delivery("b~ep", 2, "succeeded"),
        delivery("a~ep", 1, "failed"),
        delivery("d~ep", 0, "pending"),
      ])
    ).toStrictEqual(["a~ep", "c~ep"]);
  });

  it("names as many as one call resends at most", () => {
    const many = Array.from({ length: maxResend + 5 }, (_, index) =>
      delivery(`e${String(index).padStart(3, "0")}~ep`, index % 60, "failed")
    );

    expect(failedToSendAgain(many)).toHaveLength(maxResend);
  });
});
