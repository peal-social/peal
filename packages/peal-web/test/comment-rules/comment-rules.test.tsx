import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import { constVoid, identity } from "effect/Function";
import { NextIntlClientProvider } from "next-intl";
import { AutomationId } from "peal-domain-inbox/Automation/Automation.id";
import type { AutomationRow } from "peal-domain-inbox/Automation/Automations.query";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { Channel } from "#channels/accounts.ts";
import {
  commentRuleRequestOf,
  freshCommentRule,
  heldChannelsOf,
  keywordsTyped,
  ruleChannelsOf,
} from "#comment-rules/rules.ts";
import {
  CommentRuleFormView,
  CommentRuleView,
  RuleActionsView,
} from "#components/comment-rules/comment-rule-views.tsx";
import { loadMessages } from "#i18n/messages.ts";

// Comment rules in the web app, on the inbox model's automations: the
// request the form sends, the channels it offers, and how a rule reads,
// in both languages. Synthetic ids and text only.

const render = async (locale: "en" | "fr", view: ReactNode) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={await loadMessages(locale)}
      timeZone="UTC"
    >
      {view}
    </NextIntlClientProvider>
  );

const channelOf = (
  id: string,
  platform: Channel["platform"],
  status: Channel["status"] = "active"
): Channel => ({
  avatarUrl: null,
  displayName: null,
  handle: `@${id}`,
  id,
  label: null,
  login: null,
  platform,
  status,
});

const mastodon = channelOf("mastodon-1", "mastodon");
const bluesky = channelOf("bluesky-1", "bluesky");
const offInstagram = channelOf("instagram-1", "instagram", "disabled");
const staleFacebook = channelOf("facebook-1", "facebook", "reconnectNeeded");

const rule: AutomationRow = {
  answersFrom: DateTime.makeUnsafe("2026-11-30T07:00:00Z"),
  automationId: AutomationId.make("automation-1"),
  keywords: ["price", "prix"],
  paused: false,
  repliesToday: 3,
  reply: "The price list is on our site.",
  scope: {
    _tag: "SocialAccount",
    socialAccountId: SocialAccountId.make(mastodon.id),
  },
  startedBy: null,
};

describe("the channels a rule may start on", () => {
  it("offers those on, on a platform where rules answer, and says how to bring the others back", () => {
    const channels = [mastodon, bluesky, offInstagram, staleFacebook];

    expect(ruleChannelsOf(channels)).toStrictEqual([mastodon]);
    expect(heldChannelsOf(channels)).toStrictEqual([
      { channel: offInstagram, fix: "off" },
      { channel: staleFacebook, fix: "reconnect" },
    ]);
  });
});

describe("the request a rule's form sends", () => {
  it("trims keywords and the reply, and answers on the channel's posts", () => {
    expect(keywordsTyped(" price, , prix ")).toStrictEqual(["price", "prix"]);
    expect(
      commentRuleRequestOf({
        channelId: mastodon.id,
        keywords: "price, prix",
        reply: " See our site. ",
      })
    ).toStrictEqual({
      _tag: "Ready",
      request: {
        keywords: ["price", "prix"],
        reply: "See our site.",
        scope: { _tag: "SocialAccount", socialAccountId: mastodon.id },
      },
    });
  });

  it("says what is missing", () => {
    expect(commentRuleRequestOf(freshCommentRule)).toStrictEqual({
      _tag: "Missing",
      field: "channel",
    });
    expect(
      commentRuleRequestOf({ ...freshCommentRule, channelId: mastodon.id })
    ).toStrictEqual({ _tag: "Missing", field: "keywords" });
    expect(
      commentRuleRequestOf({
        channelId: mastodon.id,
        keywords: Array.from({ length: 11 }, (_, i) => `k${String(i)}`).join(
          ","
        ),
        reply: "x",
      })
    ).toStrictEqual({ _tag: "Missing", field: "keywords" });
    expect(
      commentRuleRequestOf({
        channelId: mastodon.id,
        keywords: "price",
        reply: " ",
      })
    ).toStrictEqual({ _tag: "Missing", field: "reply" });
  });
});

describe("a rule as the page shows it", () => {
  it("names its keywords, its state, where it answers and what it answered", async () => {
    const html = await render(
      "en",
      <CommentRuleView
        actions={null}
        replied={2}
        rule={rule}
        where="Answers under the posts of @mastodon-1"
      />
    );

    expect(
      [
        "When a comment says: price, prix",
        "Active",
        "The price list is on our site.",
        "Answers under the posts of @mastodon-1",
        "2 replies among the latest comments",
      ].filter((text) => !html.includes(text))
    ).toStrictEqual([]);
  });

  it("offers resume on a paused rule, and stop", async () => {
    const html = await render(
      "fr",
      <RuleActionsView
        busy={false}
        rule={{ ...rule, paused: true }}
        onPause={constVoid}
        onStop={constVoid}
      />
    );

    expect(html).toContain("Reprendre");
    expect(html).not.toContain(">Pause<");
  });

  it("the form says where rules answer when no channel can have one", async () => {
    const html = await render(
      "en",
      <CommentRuleFormView
        busy={false}
        channels={[bluesky]}
        draft={freshCommentRule}
        error={null}
        renderChannelsLink={identity}
        onChange={constVoid}
        onSubmit={constVoid}
      />
    );

    expect(html).toContain("Rules answer on");
    expect(html).toContain("Mastodon");
  });
});
