import * as Schema from "effect/Schema";
import type { Handler, Incoming, Reply } from "./fakeServers.ts";
import { textOf } from "./fakeText.ts";
import { type FakeGoogleOAuth, googleError, googleOrigins } from "./googleFake.ts";

// Google Business Profile's and Google Ads' APIs, as their references
// document them, behind the adapters' own port. Synthetic data only.

interface FakeLocalPost {
  readonly name: string;
  readonly body: Readonly<Record<string, Schema.Json>>;
  summary: string;
  state: string;
  readonly createTime: string;
}

interface FakeReview {
  readonly name: string;
  readonly starRating: string;
  readonly comment: string;
  readonly reviewer: { readonly displayName: string; readonly isAnonymous: boolean };
  readonly updateTime: string;
  reply: string | null;
}

/**
 * Google Business Profile for one Google user who manages one account
 * (`accounts/111`) with two locations, one verified (`locations/222`,
 * Voice of Merchant) and one not: local posts (made `LIVE`, or
 * `PROCESSING` first on request), reviews and their replies, and the
 * location's daily impressions.
 */
export const fakeGoogleBusiness = (
  oauth: FakeGoogleOAuth,
  options: { readonly processing?: boolean } = {},
) => {
  const location = "accounts/111/locations/222";
  const posts: Array<FakeLocalPost> = [];
  const reviews: Array<FakeReview> = [];
  let quotaZero = false;
  let next = 0;
  const postJson = (post: FakeLocalPost) => ({
    ...post.body,
    name: post.name,
    summary: post.summary,
    state: post.state,
    createTime: post.createTime,
    ...(post.state === "LIVE"
      ? { searchUrl: `https://local.google.com/place?id=${post.name.split("/").at(-1)}` }
      : {}),
  });
  const reviewJson = (review: FakeReview) => ({
    name: review.name,
    reviewId: review.name.split("/").at(-1),
    starRating: review.starRating,
    comment: review.comment,
    reviewer: review.reviewer,
    createTime: review.updateTime,
    updateTime: review.updateTime,
    reviewMediaItems: [{ mediaFormat: "PHOTO" }],
    ...(review.reply === null
      ? {}
      : { reviewReply: { comment: review.reply, updateTime: review.updateTime } }),
  });
  const guard = (request: Incoming): Reply | null => {
    if (!oauth.accepts(request.headers["authorization"])) {
      return googleError(401, "UNAUTHENTICATED");
    }
    if (quotaZero) return googleError(429, "RESOURCE_EXHAUSTED");
    return null;
  };

  const accounts: Handler = (request) =>
    guard(request) ?? {
      status: 200,
      body: {
        accounts: [{ name: "accounts/111", accountName: "Synthetic business", type: "PERSONAL" }],
      },
    };

  const information: Handler = (request) =>
    guard(request) ?? {
      status: 200,
      body: {
        locations: [
          {
            name: "locations/222",
            title: "Synthetic Bakery",
            storeCode: "S-1",
            storefrontAddress: { addressLines: ["1 Synthetic Street"], locality: "Nantes" },
            metadata: { hasVoiceOfMerchant: true },
          },
          { name: "locations/333", title: "Unverified", metadata: { hasVoiceOfMerchant: false } },
        ],
      },
    };

  const business: Handler = (request) => {
    const refused = guard(request);
    if (refused !== null) return refused;
    const path = request.path.replace(/^\/v4\//u, "");
    if (path === `${location}/localPosts` && request.method === "POST") {
      next += 1;
      const body = request.json as Readonly<Record<string, Schema.Json>>;
      const post: FakeLocalPost = {
        name: `${location}/localPosts/${next}`,
        body,
        summary: textOf(body["summary"]),
        state: options.processing === true ? "PROCESSING" : "LIVE",
        createTime: new Date().toISOString(),
      };
      posts.push(post);
      return { status: 200, body: postJson(post) };
    }
    if (path === `${location}/localPosts` && request.method === "GET") {
      return { status: 200, body: { localPosts: posts.map(postJson) } };
    }
    if (path.includes("/localPosts/")) {
      const post = posts.find((each) => each.name === path);
      if (post === undefined) return googleError(404, "NOT_FOUND");
      if (request.method === "GET") {
        post.state = "LIVE";
        return { status: 200, body: postJson(post) };
      }
      if (request.method === "DELETE") {
        posts.splice(posts.indexOf(post), 1);
        return { status: 200, body: {} };
      }
      post.summary = textOf((request.json as Schema.JsonObject)["summary"]);
      return { status: 200, body: postJson(post) };
    }
    if (path === `${location}/reviews`) {
      return {
        status: 200,
        body: {
          reviews: reviews.map(reviewJson),
          averageRating: 4.5,
          totalReviewCount: reviews.length,
        },
      };
    }
    const review = reviews.find((each) => each.name === path.replace(/\/reply$/u, ""));
    if (review === undefined) return googleError(404, "NOT_FOUND");
    if (path.endsWith("/reply") && request.method === "DELETE") {
      review.reply = null;
      return { status: 200, body: {} };
    }
    if (path.endsWith("/reply") && request.method === "PUT") {
      review.reply = textOf((request.json as Schema.JsonObject)["comment"]);
      return { status: 200, body: { comment: review.reply, updateTime: new Date().toISOString() } };
    }
    return { status: 200, body: reviewJson(review) };
  };

  const performance: Handler = (request) => {
    const refused = guard(request);
    if (refused !== null) return refused;
    if (request.path !== "/v1/locations/222:fetchMultiDailyMetricsTimeSeries")
      return googleError(404, "NOT_FOUND");
    const series = request.query.getAll("dailyMetrics").map((metric, index) => ({
      dailyMetric: metric,
      timeSeries: {
        datedValues: [
          { date: { year: 2026, month: 11, day: 28 }, value: String(10 + index) },
          { date: { year: 2026, month: 11, day: 29 } },
        ],
      },
    }));
    return {
      status: 200,
      body: { multiDailyMetricTimeSeries: [{ dailyMetricTimeSeries: series }] },
    };
  };

  return {
    location,
    servers: {
      [googleOrigins.accounts]: accounts,
      [googleOrigins.information]: information,
      [googleOrigins.business]: business,
      [googleOrigins.performance]: performance,
    },
    posts: () => [...posts],
    reviews: () => [...reviews],
    plantReview: (comment: string, anonymous = false) => {
      next += 1;
      const review: FakeReview = {
        name: `${location}/reviews/r${next}`,
        starRating: "FOUR",
        comment,
        reviewer: { displayName: "Synthetic Reviewer", isAnonymous: anonymous },
        updateTime: new Date().toISOString(),
        reply: null,
      };
      reviews.push(review);
      return review.name;
    },
    noAccess: () => {
      quotaZero = true;
    },
  };
};

/**
 * The Google Ads API for one Google user who reaches one account
 * (`customers/1234567890`, EUR, Europe/Paris) and one manager (`999`):
 * GAQL searches answered by what the query reads, the days in two pages.
 * Anything but a read answers 405.
 */
export const fakeGoogleAds = (oauth: FakeGoogleOAuth) => {
  const queries: Array<{
    readonly customer: string;
    readonly query: string;
    readonly developerToken: string | undefined;
  }> = [];
  const requests: Array<string> = [];
  const handler: Handler = (request) => {
    requests.push(`${request.method} ${request.path}`);
    if (request.method !== "GET" && !request.path.endsWith(":search"))
      return { status: 405, body: {} };
    if (!oauth.accepts(request.headers["authorization"])) {
      return {
        status: 401,
        body: {
          error: {
            code: 401,
            status: "UNAUTHENTICATED",
            details: [
              {
                "@type": "type.googleapis.com/google.ads.googleads.v26.errors.GoogleAdsFailure",
                errors: [{ errorCode: { authenticationError: "OAUTH_TOKEN_INVALID" } }],
              },
            ],
          },
        },
      };
    }
    if (request.path === "/v26/customers:listAccessibleCustomers") {
      return { status: 200, body: { resourceNames: ["customers/1234567890", "customers/999"] } };
    }
    const customer =
      /^\/v26\/customers\/(?<id>\d+)\/googleAds:search$/u.exec(request.path)?.groups?.["id"] ?? "";
    const body = request.json as Schema.JsonObject;
    const query = textOf(body["query"]);
    queries.push({ customer, query, developerToken: request.headers["developer-token"] });
    if (query.includes("FROM customer")) {
      return {
        status: 200,
        body: {
          results: [
            {
              customer: {
                resourceName: `customers/${customer}`,
                id: customer,
                descriptiveName: customer === "999" ? "Synthetic manager" : "Synthetic ads",
                currencyCode: "EUR",
                timeZone: "Europe/Paris",
                status: "ENABLED",
                manager: customer === "999",
              },
            },
          ],
        },
      };
    }
    if (query.includes("segments.date")) {
      return {
        status: 200,
        body:
          body["pageToken"] === undefined
            ? {
                results: [
                  {
                    campaign: { resourceName: "customers/1/campaigns/11", id: "11" },
                    segments: { date: "2026-11-28" },
                    metrics: { costMicros: "1234567", impressions: "100", clicks: "7" },
                  },
                ],
                nextPageToken: "synthetic-page-2",
              }
            : {
                results: [
                  {
                    campaign: { resourceName: "customers/1/campaigns/11", id: "11" },
                    segments: { date: "2026-11-29" },
                    metrics: { impressions: "5" },
                  },
                ],
              },
      };
    }
    if (query.includes("FROM campaign")) {
      return {
        status: 200,
        body: {
          results: [
            {
              campaign: {
                resourceName: "customers/1/campaigns/11",
                id: "11",
                name: "Synthetic campaign",
                status: "ENABLED",
              },
            },
            {
              campaign: {
                resourceName: "customers/1/campaigns/12",
                id: "12",
                name: "Old campaign",
                status: "REMOVED",
              },
            },
          ],
        },
      };
    }
    return googleError(400, "INVALID_ARGUMENT");
  };
  return { handler, queries: () => [...queries], requests: () => [...requests] };
};
