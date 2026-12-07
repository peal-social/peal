import { describe, expect, it } from "@effect/vitest";
import { consentMessages } from "../src/lib/site/consent/messages";
import type { ConsentMessages } from "../src/lib/site/consent/messages";

// Every string of a catalogue, with its key.
const strings = ({ readout, ...rest }: ConsentMessages): [string, string][] => [
  ...Object.entries(rest),
  ...Object.entries(readout).map(([key, text]): [string, string] => [`readout.${key}`, text]),
];

describe("the consent notice's strings", () => {
  it("have the same keys in English and French", () => {
    expect(strings(consentMessages.fr).map(([key]) => key)).toStrictEqual(
      strings(consentMessages.en).map(([key]) => key),
    );
  });
});
