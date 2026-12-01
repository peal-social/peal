"use client";

import { Option, Schema } from "effect";
import type { ComponentProps } from "react";

import { MeasurementChoiceSchema } from "#auth/measurement-choice.ts";
import { Measurement } from "#components/measurement/measurement.tsx";
import type { KeepChoice } from "#components/measurement/measurement.tsx";

const decodeKept = Schema.decodeUnknownOption(MeasurementChoiceSchema);

/**
 * Keeps the person's choice on the server (`PUT /api/me/measurement`, on
 * the app's own origin with the session's cookie): when it was kept, on
 * the server's clock, or null when that failed.
 */
export const keepChoice: KeepChoice = async (choice) => {
  try {
    const response = await fetch("/api/me/measurement", {
      body: JSON.stringify({ choice }),
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      method: "PUT",
    });

    if (!response.ok) {
      return null;
    }

    const kept: unknown = await response.json();

    return Option.match(decodeKept(kept), {
      onNone: () => null,
      onSome: ({ choice: consent, decidedAt }) => ({ consent, decidedAt }),
    });
  } catch {
    return null;
  }
};

/** The measurement, with what keeps the person's choice: the server. */
export const KeptMeasurement = (
  props: Omit<ComponentProps<typeof Measurement>, "keep">
) => <Measurement {...props} keep={keepChoice} />;
