import { describe, expect, it } from "@effect/vitest";
import { AsyncResult } from "effect/reactivity";
import { choicesOf } from "#posts/lookup-choices.ts";

describe(choicesOf, () => {
  it("lists what the lookup read, each as its choice", () => {
    expect(
      choicesOf(
        AsyncResult.success({
          items: [{ id: "549755885001", name: "Synthetic recipes" }],
          truncated: true,
        }),
        ({ id, name }) => ({ label: name, value: id }),
      ),
    ).toStrictEqual({
      _tag: "loaded",
      choices: [{ label: "Synthetic recipes", value: "549755885001" }],
      truncated: true,
    });
    expect(choicesOf(AsyncResult.initial(), () => ({ label: "", value: "" }))).toStrictEqual({
      _tag: "loading",
    });
  });
});
