import { describe, expect, it } from "@effect/vitest";
import { DateTime, Option } from "effect";
import { NextIntlClientProvider } from "next-intl";
import type { Kept } from "peal-domain-publishing/Recycling/RuleState";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { PostId } from "peal-domain-shared/Post.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { renderToStaticMarkup } from "react-dom/server";

import {
  RepeatsLineView,
  RuleItemView,
} from "#components/recycling/recycling-views.tsx";
import { loadMessages } from "#i18n/messages.ts";
import {
  freshRepeat,
  isResumable,
  keyedTexts,
  ruleOf,
  ruleOfSource,
  ruleRequestOf,
} from "#recycling/rules.ts";
import type { RecyclingRule } from "#recycling/rules.ts";

// Repeating posts in the web app: the request the form sends, and how a
// rule reads, in both languages.

const at = (iso: string) => DateTime.makeUnsafe(iso);

const rule: RecyclingRule = {
  coming: [
    { at: at("2026-06-29T07:00:00Z"), occurrence: 3, variant: 1 },
    { at: at("2026-07-13T07:00:00Z"), occurrence: 4, variant: null },
  ],
  count: 10,
  endedReason: null,
  every: { count: 2, unit: "weeks" },
  id: "0190f3a0-0000-7000-8000-00000000ec01",
  made: 2,
  queueId: null,
  sourcePostId: "0190f3a0-0000-7000-8000-00000000d002",
  status: "active",
  until: null,
  variants: [{ text: "Open all summer, as before." }],
};

const render = async (locale: "en" | "fr", node: React.ReactNode) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={await loadMessages(locale)}
      timeZone="UTC"
    >
      {node}
    </NextIntlClientProvider>
  );

describe("the repeat form's request", () => {
  it("asks for what the form holds, and nothing it leaves empty", () => {
    expect(ruleRequestOf(freshRepeat)).toStrictEqual(
      Option.some({
        ending: { count: 3, until: null },
        interval: { count: 1, unit: "weeks" },
        queueId: null,
        variants: [],
      })
    );
    expect(
      ruleRequestOf({
        ...freshRepeat,
        ending: "until",
        every: 99,
        unit: "months",
        until: "2026-12-31",
        variants: [
          { key: 1, text: "  Another way  " },
          { key: 2, text: " " },
        ],
      })
    ).toStrictEqual(
      Option.some({
        ending: { count: null, until: { day: 31, month: 12, year: 2026 } },
        interval: { count: 12, unit: "months" },
        queueId: null,
        variants: [{ overrides: [], text: "Another way" }],
      })
    );
  });

  it("asks for nothing when the date it ends on is left empty", () => {
    expect(
      ruleRequestOf({ ...freshRepeat, ending: "until", until: "" })
    ).toStrictEqual(Option.none());
  });

  it("finds the rule going on for a post, and which may resume", () => {
    const ended = {
      ...rule,
      endedReason: "planLimit",
      status: "ended",
    } as const;

    expect(ruleOfSource([rule], rule.sourcePostId)).toBe(rule);
    expect(ruleOfSource([ended], rule.sourcePostId)).toBeUndefined();
    expect([isResumable(ended), isResumable(rule)]).toStrictEqual([
      true,
      false,
    ]);
    expect(keyedTexts(["a", "a"]).map(({ key }) => key)).toStrictEqual([
      "0:a",
      "1:a",
    ]);
  });
});

describe(ruleOf, () => {
  const kept: Kept = {
    _tag: "Kept",
    anchorAt: at("2026-06-15T07:00:00Z"),
    due: null,
    ending: { count: 4, until: null },
    interval: { count: 2, unit: "weeks" },
    lastDueAt: at("2026-06-15T07:00:00Z"),
    made: 2,
    nextDueAt: at("2026-07-13T07:00:00Z"),
    queueId: null,
    resumptions: 0,
    sourcePostId: PostId.make(rule.sourcePostId),
    starter: { userId: UserId.make("u1") },
    status: { _tag: "Active" },
    timeZone: TimeZone.make("Europe/Paris"),
    variants: [{ overrides: [], text: "Again" }],
    workspaceId: WorkspaceId.make("w1"),
  };

  it("foresees the next posts within the ending, and the variant of each", () => {
    expect(ruleOf("r1", kept).coming).toStrictEqual([
      { at: at("2026-07-13T07:00:00Z"), occurrence: 3, variant: null },
      { at: at("2026-07-27T07:00:00Z"), occurrence: 4, variant: 1 },
    ]);
  });

  it("names an ended rule's reason as the catalogue does", () => {
    expect(
      ruleOf("r1", {
        ...kept,
        status: {
          _tag: "Ended",
          endedAt: at("2026-07-01T00:00:00Z"),
          reason: "noSocialAccounts",
        },
      })
    ).toMatchObject({ coming: [], endedReason: "noChannels", status: "ended" });
  });
});

describe("a rule as the app shows it", () => {
  it("says how often, how far and what comes next, in English and French", async () => {
    const view = (
      <ul>
        <RuleItemView actions={null} rule={rule} source="source" />
      </ul>
    );

    const english = await render("en", view);
    const french = await render("fr", view);

    expect(english).toContain("Every 2 weeks");
    expect(english).toContain("2 of 10");
    expect(english).toContain(", with variant 1");
    expect(french).toContain("Toutes les 2 semaines");
    expect(french).toContain("Prochaines occurrences");
  });

  it("names why a rule ended, and the line a post it made shows", async () => {
    const ended = await render(
      "fr",
      <ul>
        <RuleItemView
          actions={null}
          rule={{ ...rule, endedReason: "queueGone", status: "ended" }}
          source="source"
        />
      </ul>
    );

    const line = await render(
      "en",
      <RepeatsLineView link="link" rule={rule} />
    );

    expect(ended).toContain(
      "Règle terminée : sa file d’attente a été supprimée."
    );
    expect(line).toContain("Repeats: Every 2 weeks, 2 of 10");
  });
});
