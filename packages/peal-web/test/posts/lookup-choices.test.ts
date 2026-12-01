import { describe, expect, it } from "@effect/vitest";
import { Cause } from "effect";
import { AsyncResult } from "effect/reactivity";

import { choicesOf, lookupFailureOf } from "#posts/lookup-choices.ts";
import type { LookupFailure } from "#posts/lookup-choices.ts";

/** A refusal as the model or the server answers it. */
interface Refusal {
  readonly _tag: string;
  readonly reason?: string;
}

const cases: readonly (readonly [Refusal, LookupFailure])[] = [
  [{ _tag: "LookupFailed", reason: "notSupported" }, "unavailable"],
  [{ _tag: "LookupFailed", reason: "reconnectNeeded" }, "reconnect"],
  [{ _tag: "LookupFailed", reason: "rateLimited" }, "rateLimited"],
  [{ _tag: "LookupFailed", reason: "unavailable" }, "unreachable"],
  [{ _tag: "UnknownSocialAccounts" }, "disabled"],
  [{ _tag: "CannotPost", reason: "reconnect" }, "reconnect"],
  [{ _tag: "CannotPost", reason: "disabled" }, "disabled"],
  [{ _tag: "RateLimited" }, "rateLimited"],
  [{ _tag: "NotOffered" }, "unavailable"],
  [{ _tag: "PlatformUnreachable" }, "unreachable"],
];

describe(lookupFailureOf, () => {
  it.each(cases)("words %o as %s", (refusal, failure) => {
    expect(lookupFailureOf(Cause.fail(refusal))).toBe(failure);
  });
});

describe(choicesOf, () => {
  it("lists what the lookup read, each as its choice", () => {
    expect(
      choicesOf(
        AsyncResult.success({
          items: [{ id: "549755885001", name: "Synthetic recipes" }],
          truncated: true,
        }),
        ({ id, name }) => ({ label: name, value: id })
      )
    ).toStrictEqual({
      _tag: "loaded",
      choices: [{ label: "Synthetic recipes", value: "549755885001" }],
      truncated: true,
    });
    expect(
      choicesOf(AsyncResult.initial(), () => ({ label: "", value: "" }))
    ).toStrictEqual({ _tag: "loading" });
  });
});
