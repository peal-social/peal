import { describe, expect, it } from "@effect/vitest";
import { DateTime, Option } from "effect";
import { NextIntlClientProvider } from "next-intl";
import type { Kept } from "peal-domain-publishing/FollowUps/RuleState";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  FollowUpFormView,
  FollowUpRuleView,
  FollowsUpLineView,
} from "#components/follow-ups/follow-up-views.tsx";
import {
  followUpOfferOn,
  followUpRequestOf,
  freshFollowUp,
  ruleOf,
  ruleOfPost,
} from "#follow-ups/rules.ts";
import type { FollowUpRule } from "#follow-ups/rules.ts";
import { loadMessages } from "#i18n/messages.ts";

// Follow-up rules in the web app: the request the form sends, a rule as
// the model keeps it, and how a rule reads, in both languages.

const at = (iso: string) => DateTime.makeUnsafe(iso);

const postId = "0190f3a0-0000-7000-8000-00000000d002";

const rule: FollowUpRule = {
  approval: "pending",
  channelId: null,
  comment: "Thank you all for reading!",
  endedReason: null,
  id: "0190f3a0-0000-7000-8000-00000000f001",
  likes: 50,
  minutes: null,
  postId,
  repost: true,
  status: "active",
};

const render = async (locale: "en" | "fr", node: ReactNode) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={await loadMessages(locale)}
      timeZone="UTC"
    >
      {node}
    </NextIntlClientProvider>
  );

const noop = () => {
  // Nothing changes while rendering to markup.
};

describe("the follow-up form", () => {
  it("sends the likes, the comment trimmed and the repost", () => {
    expect(
      followUpRequestOf({ comment: "  Thanks!  ", likes: " 50 ", repost: true })
    ).toStrictEqual(
      Option.some({
        comment: "Thanks!",
        repost: true,
        trigger: { _tag: "Likes", likes: 50 },
      })
    );
    expect(followUpRequestOf({ ...freshFollowUp, repost: true })).toStrictEqual(
      Option.some({
        comment: null,
        repost: true,
        trigger: { _tag: "Likes", likes: 50 },
      })
    );
  });

  it("refuses likes that are not a whole number from 1, and a rule that does nothing", () => {
    expect(followUpRequestOf({ ...freshFollowUp, likes: "1.5" })).toBe("likes");
    expect(followUpRequestOf({ ...freshFollowUp, likes: "0" })).toBe("likes");
    expect(followUpRequestOf(freshFollowUp)).toBe("nothing");
  });

  it("shows the comment alone where only comments act, in French too", async () => {
    const html = await render(
      "fr",
      <FollowUpFormView
        busy={false}
        draft={freshFollowUp}
        error={null}
        offer="comment"
        onCancel={noop}
        onChange={noop}
        onSubmit={noop}
      />
    );

    expect(html).toContain("Commentaire");
    expect(html).not.toContain('type="checkbox"');
  });
});

describe("what the follow-up form offers on a post", () => {
  it("offers both while a target is on its way or live, and nothing otherwise", () => {
    expect(
      followUpOfferOn({ targets: [{ status: { _tag: "Pending" } }] })
    ).toBe("both");
    expect(
      followUpOfferOn({
        targets: [
          {
            removedAt: at("2026-07-07T00:00:00Z"),
            status: {
              _tag: "Published",
              keptPrivate: false,
              permalink: null,
              platformPostId: "1",
              publishedAt: at("2026-07-06T00:00:00Z"),
              thumbnailNotSet: false,
            },
          },
          {
            status: {
              _tag: "Failed",
              code: null,
              failedAt: at("2026-07-06T00:00:00Z"),
              reason: "contentRejected",
            },
          },
        ],
      })
    ).toBe("none");
  });
});

describe(ruleOf, () => {
  const kept: Kept = {
    _tag: "Kept",
    approval: { _tag: "NotNeeded" },
    comment: null,
    repost: true,
    scope: { _tag: "Account", socialAccountId: SocialAccountId.make("c1") },
    startedAt: at("2026-07-06T07:00:00Z"),
    starter: { userId: UserId.make("u1") },
    status: {
      _tag: "Ended",
      endedAt: at("2026-07-08T07:00:00Z"),
      reason: "socialAccountGone",
    },
    trigger: { _tag: "Delay", minutes: 90 },
    workspaceId: WorkspaceId.make("w1"),
  };

  it("reads a rule as the pages name it", () => {
    expect(ruleOf("r1", kept)).toStrictEqual({
      approval: "notNeeded",
      channelId: "c1",
      comment: null,
      endedReason: "channelGone",
      id: "r1",
      likes: null,
      minutes: 90,
      postId: null,
      repost: true,
      status: "ended",
    });
    expect(
      ruleOf("r2", {
        ...kept,
        scope: { _tag: "Post", postId: PostId.make(postId) },
        status: { _tag: "Active" },
      }).postId
    ).toBe(postId);
  });

  it("finds a post's rule that has not ended", () => {
    expect(ruleOfPost([rule], postId)).toBe(rule);
    expect(ruleOfPost([{ ...rule, status: "ended" }], postId)).toBeUndefined();
  });
});

describe("the workspace's follow-up rules", () => {
  it("say what each does and where it stands, in English and French", async () => {
    const view = (
      <ul>
        <FollowUpRuleView actions={null} rule={rule} scope="On a post" />
      </ul>
    );

    const english = await render("en", view);

    expect(english).toContain("At 50 likes: a comment and a repost");
    expect(english).toContain("Awaiting approval");
    expect(english).toContain("Thank you all for reading!");

    const after = await render(
      "fr",
      <FollowsUpLineView
        link="link"
        rule={{ ...rule, likes: null, minutes: 90 }}
      />
    );

    expect(after).toContain("90");
  });
});
