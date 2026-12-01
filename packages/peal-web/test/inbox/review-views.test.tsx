import { describe, expect, it } from "@effect/vitest";
import { NextIntlClientProvider } from "next-intl";
import { ReplyId } from "peal-domain-inbox/Comment/Reply.id";
import { ReviewId } from "peal-domain-inbox/Review/Review.id";
import type { ReviewRow } from "peal-domain-inbox/Review/Reviews.query";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  ReviewLocationRowView,
  reviewLocationsOf,
} from "#components/inbox/inbox-rows.tsx";
import type { InboxRowLink } from "#components/inbox/inbox-rows.tsx";
import {
  reviewKeptDays,
  ReviewSummaryView,
  ReviewView,
} from "#components/inbox/review-views.tsx";
import { loadMessages } from "#i18n/messages.ts";

import { account, at } from "./fixtures.ts";

// Synthetic ids and text only.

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

const RowLink: InboxRowLink = ({ children, ...props }) => (
  <a {...props}>{children}</a>
);

const location = SocialAccountId.make("00000000-0000-7000-8000-0000000000c2");

const review: ReviewRow = {
  archived: false,
  locationReply: "Sorry about the wait.",
  photos: 2,
  replies: [],
  reviewId: ReviewId.make(`${location}/review-1`),
  reviewer: null,
  socialAccountId: location,
  stars: 2,
  text: "<b>Slow</b> service.",
  updatedAt: at("2026-11-14T08:00:00Z"),
  waiting: false,
  withdrawal: null,
};

const waiting: ReviewRow = {
  ...review,
  locationReply: null,
  reviewId: ReviewId.make(`${location}/review-2`),
  reviewer: "Ada",
  updatedAt: at("2026-11-14T09:00:00Z"),
  waiting: true,
};

describe("the reviews' views", () => {
  it("count a location's reviews and those waiting, in both languages", async () => {
    const found = {
      latestAt: waiting.updatedAt,
      reviews: 2,
      socialAccountId: location,
      waiting: 1,
    };

    expect(reviewLocationsOf([waiting, review])).toStrictEqual([found]);

    const view = (
      <ReviewLocationRowView
        account={account}
        current={false}
        href={`/w/inbox/reviews/${location}`}
        link={RowLink}
        location={found}
      />
    );

    await expect(render("en", view)).resolves.toContain("1 waiting of 2");
    await expect(render("fr", view)).resolves.toContain("1 en attente sur 2");
  });

  it("show a review as text, its stars, its photos counted, and the location's reply", async () => {
    const html = await render("en", <ReviewView review={review} />);

    expect(html).toContain("&lt;b&gt;Slow&lt;/b&gt; service.");
    expect(
      [
        "2 stars",
        "Someone who stays anonymous",
        "2 photos, not shown",
        "Sorry about the wait.",
        "border-l-2",
      ].filter((text) => !html.includes(text))
    ).toStrictEqual([]);
  });

  it("mark a review that waits, with its actions and no reply under it", async () => {
    const html = await render(
      "en",
      <ReviewView
        actions={<button type="button">Reply</button>}
        review={waiting}
      />
    );

    expect(
      ["Waiting for an answer", "bg-brand", ">A<", ">Reply<"].filter(
        (text) => !html.includes(text)
      )
    ).toStrictEqual([]);
    expect(html).not.toContain("border-l-2");
  });

  it("say where Peal's replies stand, a doubt in red", async () => {
    const html = await render(
      "fr",
      <ReviewView
        review={{
          ...review,
          replies: [
            {
              authorId: null,
              automationId: null,
              replyId: ReplyId.make(`${review.reviewId}#1`),
              status: {
                _tag: "Unconfirmed",
                at: at("2026-11-14T10:00:00Z"),
                reason: "noResponse",
              },
              text: "Sorry about the wait.",
              writtenAt: at("2026-11-14T09:59:00Z"),
            },
          ],
        }}
      />
    );

    expect(html).toContain("Réponse pas encore confirmée");
    expect(html).toContain("text-destructive");
  });

  it("sum a location up: which, what waits, and how long Peal keeps a review", async () => {
    const html = await render(
      "en",
      <ReviewSummaryView account={account} reviews={[waiting, review]} />
    );

    expect(
      [
        "Location of",
        "1 waiting of 2",
        `Peal keeps each review for ${String(reviewKeptDays)} days`,
      ].filter((text) => !html.includes(text))
    ).toStrictEqual([]);
  });
});
