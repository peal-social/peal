// What the browser's tabs tell each other, and which choice holds in each.
import { describe, expect, it } from "@effect/vitest";
import { Option } from "effect";

import { answerNews, consentNow, tabNewsOf } from "#measurement/tabs.ts";

const undecided = { consent: "undecided", decidedAt: null } as const;

const granted = {
  consent: "granted",
  decidedAt: "2026-11-18T10:00:00.000Z",
} as const;

const refused = {
  consent: "refused",
  decidedAt: "2026-11-18T11:00:00.000Z",
} as const;

describe(consentNow, () => {
  it("takes the choice made here while the server still says what it said then", () => {
    expect(
      consentNow(undecided, { ...granted, over: undecided })
    ).toStrictEqual(granted);
  });

  it("takes the server's once the page read it again", () => {
    // Another tab withdrew, or the choice expired.
    expect(consentNow(refused, { ...granted, over: undecided })).toStrictEqual(
      refused
    );
    expect(consentNow(undecided, null)).toStrictEqual(undecided);
  });
});

describe(tabNewsOf, () => {
  it("reads a choice and a sign-out, and nothing else", () => {
    expect(
      Option.getOrNull(
        tabNewsOf(JSON.stringify({ ...refused, kind: "chosen" }))
      )
    ).toStrictEqual({ ...refused, kind: "chosen" });
    expect(
      Option.getOrNull(tabNewsOf(JSON.stringify({ kind: "signedOut" })))
    ).toStrictEqual({
      kind: "signedOut",
    });
    expect(
      Option.isNone(tabNewsOf(JSON.stringify({ kind: "chosen" })))
    ).toBeTruthy();
  });

  it("reads a sign-in, and nothing that is not news", () => {
    expect(
      Option.getOrNull(tabNewsOf(JSON.stringify({ kind: "signedIn" })))
    ).toStrictEqual({ kind: "signedIn" });
    expect(Option.isNone(tabNewsOf("signedOut"))).toBeTruthy();
    expect(Option.isNone(tabNewsOf(null))).toBeTruthy();
  });
});

// Better Auth's session answer, as far as the measurement reads it.
const answer = (id: string | null) =>
  JSON.stringify(id === null ? null : { session: {}, user: { id } });

describe(answerNews, () => {
  it("says nothing changed while the same person is signed in", () => {
    expect(answerNews(answer("synthetic"), "synthetic")).toBe("same");
    expect(answerNews("not json", "synthetic")).toBe("same");
  });

  it("says it changed once nobody is signed in", () => {
    expect(answerNews(answer(null), "synthetic")).toBe("changed");
  });

  it("says another person signed in", () => {
    expect(answerNews(answer("someone-else"), "synthetic")).toBe("otherPerson");
  });
});
