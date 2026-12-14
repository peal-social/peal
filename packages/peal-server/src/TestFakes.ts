import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { adAccountIdOf } from "peal-domain-ads/AdAccount/AdAccount.id";
import { ConnectionId } from "peal-domain-ads/AdAccount/Connection.id";
import { InternalApi as AdsInternalApi } from "peal-domain-ads/InternalApi.api";
import { Currency } from "peal-domain-ads/Money";
import { NetworkAccountId } from "peal-domain-ads/Network";
import { TimeZone } from "peal-domain-ads/TimeZone";
import { Given, PostMetrics } from "peal-domain-analytics/Metrics";
import { Platform as AnalyticsPlatform } from "peal-domain-analytics/Platform";
import { Snapshots } from "peal-domain-analytics/Snapshots";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as ShortLinksInternalApi } from "peal-domain-short-links/InternalApi.api";
import { ShortCode } from "peal-domain-short-links/Link/Link.id";
import { Part } from "peal-domain-short-links/Link/Part";
import { ConnectionTokens } from "./Ads/ConnectionTokens.ts";
import { FakeSite } from "./Blogs/FakeSite.ts";
import { FakeInbox, plantComments } from "./Inbox/FakeInbox.ts";
import { type JobName, jobs, runNow } from "./Jobs.ts";
import { FakeReceivers } from "./Outbound/FakeReceivers.ts";
import { guardTestRoutes } from "./TestRoutes.ts";

const notFound = HttpServerResponse.empty({ status: 404 });
const badRequest = HttpServerResponse.empty({ status: 400 });

const PlantedComment = Schema.Struct({
  platformPostId: Schema.NonEmptyString,
  platformCommentId: Schema.NonEmptyString,
  text: Schema.String,
});

const AdSignIn = Schema.Struct({
  workspaceId: WorkspaceId,
  userId: UserId,
  account: Schema.String.check(Schema.isPattern(/^[0-9]+$/u)),
});

const AnalyticsSeed = Schema.Struct({
  workspaceId: WorkspaceId,
  accounts: Schema.Array(
    Schema.Struct({
      socialAccountId: SocialAccountId,
      platform: AnalyticsPlatform,
      days: Schema.Array(
        Schema.Struct({
          day: CalendarDay,
          followers: Given,
          following: Given,
          posts: Given,
          views: Given,
          reach: Given,
        }),
      ),
    }),
  ),
  posts: Schema.Array(
    Schema.Struct({
      targetId: PostTargetId,
      postId: Schema.NullOr(PostId),
      socialAccountId: SocialAccountId,
      platform: AnalyticsPlatform,
      platformPostId: Schema.String,
      permalink: Schema.NullOr(Schema.String),
      publishedAt: Schema.DateTimeUtcFromString,
      metrics: PostMetrics,
    }),
  ),
});

const ShortLinksSeed = Schema.Struct({
  workspaceId: WorkspaceId,
  links: Schema.Array(
    Schema.Struct({
      code: ShortCode,
      socialAccountId: SocialAccountId,
      postId: PostId,
      targetId: PostTargetId,
      part: Part,
      destination: Schema.String,
      clicksByDay: Schema.Array(
        Schema.Struct({
          day: CalendarDay,
          clicks: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 500 })),
        }),
      ),
    }),
  ),
});

const isJob = (name: string | undefined): name is JobName =>
  name !== undefined && Object.hasOwn(jobs, name);

/**
 * What a test, or the flow script against a local entry, does in place of
 * the outside world beyond the fake platform (`TestRoutes.ts`), off unless
 * `PEAL_TEST_ROUTES=on`:
 *
 * - `POST /test/jobs/<name>` runs a scheduled job now (`Jobs.ts`);
 * - `GET /test/receivers`: what was sent to the fake receiver host;
 * - `POST /test/inbox/comments` puts a comment under a post on the fake
 *   inbox, and `GET /test/inbox` says what it was sent and read;
 * - `GET /test/site`: the fake site's posts and calls;
 * - `POST /test/ads/connect`: a member's sign-in at the fake Meta, and one
 *   ad account connected through it, as the network's sign-in will.
 */
export const TestFakeRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const { guarded } = yield* guardTestRoutes;

    return Layer.mergeAll(
      HttpRouter.add(
        "POST",
        "/test/jobs/:name",
        guarded(
          Effect.gen(function* () {
            const { name } = yield* HttpRouter.params;
            if (!isJob(name)) return notFound;
            yield* runNow(name);

            return HttpServerResponse.empty({ status: 204 });
          }),
        ),
      ),
      HttpRouter.add(
        "GET",
        "/test/receivers",
        guarded(
          Effect.gen(function* () {
            const fake = yield* FakeReceivers;
            return yield* HttpServerResponse.json({ received: yield* fake.received });
          }).pipe(Effect.orDie),
        ),
      ),
      HttpRouter.add(
        "POST",
        "/test/inbox/comments",
        guarded(
          Effect.gen(function* () {
            const request = yield* HttpServerRequest;
            const rawBody = yield* request.json;
            const planted = yield* Schema.decodeUnknownEffect(PlantedComment)(rawBody);
            const fake = yield* FakeInbox;
            yield* fake.change(
              plantComments(planted.platformPostId, [
                {
                  platformCommentId: planted.platformCommentId,
                  parentId: null,
                  author: {
                    platformId: "synthetic-reader",
                    handle: "@reader@fake.invalid",
                    displayName: null,
                  },
                  fromSocialAccount: false,
                  text: planted.text,
                  permalink: null,
                  writtenAt: yield* DateTime.now,
                },
              ]),
            );

            return HttpServerResponse.empty({ status: 204 });
          }).pipe(Effect.orElseSucceed(() => badRequest)),
        ),
      ),
      HttpRouter.add(
        "GET",
        "/test/inbox",
        guarded(
          Effect.gen(function* () {
            const { sent, reads } = yield* (yield* FakeInbox).state;
            return yield* HttpServerResponse.json({ sent, reads });
          }).pipe(Effect.orDie),
        ),
      ),
      HttpRouter.add(
        "GET",
        "/test/site",
        guarded(
          Effect.gen(function* () {
            const fake = yield* FakeSite;
            return yield* HttpServerResponse.json({
              posts: yield* fake.posts,
              calls: yield* fake.calls,
            });
          }).pipe(Effect.orDie),
        ),
      ),
      HttpRouter.add(
        "POST",
        "/test/ads/connect",
        guarded(
          Effect.gen(function* () {
            const request = yield* HttpServerRequest;
            const rawBody = yield* request.json;
            const signIn = yield* Schema.decodeUnknownEffect(AdSignIn)(rawBody);
            const connectionId = ConnectionId.make(
              `connection-${signIn.workspaceId}-${signIn.account}`,
            );
            const adAccountId = adAccountIdOf(
              signIn.workspaceId,
              NetworkAccountId.make(`meta:${signIn.account}`),
            );
            const tokens = yield* ConnectionTokens;
            yield* tokens.save(
              connectionId,
              "meta",
              Redacted.make(`synthetic-fake-ads-token-${signIn.account}`),
            );
            const ads = yield* AdsInternalApi.Client;
            yield* ads.RecordSignIn({
              connectionId,
              workspaceId: signIn.workspaceId,
              network: "meta",
              userId: signIn.userId,
            });
            yield* ads.ConnectAdAccount(
              {
                adAccountId,
                connectionId,
                connectedBy: signIn.userId,
                name: "Synthetic ads",
                currency: Currency.make("EUR"),
                timeZone: TimeZone.make("Europe/Paris"),
                status: "active",
              },
              { consistency: "strong" },
            );
            return yield* HttpServerResponse.json({ adAccountId });
          }).pipe(
            Effect.catchTag(["SchemaError", "HttpServerError"], () => Effect.succeed(badRequest)),
            Effect.catch((error) =>
              HttpServerResponse.json(error, { status: 422 }).pipe(Effect.orDie),
            ),
          ),
        ),
      ),
      HttpRouter.add(
        "POST",
        "/test/analytics/seed",
        guarded(
          Effect.gen(function* () {
            const request = yield* HttpServerRequest;
            const rawBody = yield* request.json;
            const payload = yield* Schema.decodeUnknownEffect(AnalyticsSeed)(rawBody);
            const snapshots = yield* Snapshots;
            for (const acc of payload.accounts) {
              yield* snapshots.putSocialAccount({
                socialAccountId: acc.socialAccountId,
                workspaceId: payload.workspaceId,
                platform: acc.platform,
              });
              for (const row of acc.days) {
                yield* snapshots.saveSocialAccount(
                  acc.socialAccountId,
                  DateTime.makeUnsafe(`${row.day}T12:00:00Z`),
                  {
                    counters: {
                      followers: row.followers,
                      following: row.following,
                      posts: row.posts,
                    },
                    days: [{ day: row.day, views: row.views, reach: row.reach }],
                  },
                );
              }
            }
            for (const post of payload.posts) {
              yield* snapshots.putPost({
                targetId: post.targetId,
                postId: post.postId,
                workspaceId: payload.workspaceId,
                socialAccountId: post.socialAccountId,
                platform: post.platform,
                platformPostId: post.platformPostId,
                permalink: post.permalink,
                publishedAt: post.publishedAt,
              });
              yield* snapshots.savePost(post.targetId, post.publishedAt, post.metrics);
            }

            return HttpServerResponse.empty({ status: 204 });
          }).pipe(
            Effect.catchTag(["SchemaError", "HttpServerError"], () => Effect.succeed(badRequest)),
          ),
        ),
      ),
      HttpRouter.add(
        "POST",
        "/test/short-links/seed",
        guarded(
          Effect.gen(function* () {
            const request = yield* HttpServerRequest;
            const rawBody = yield* request.json;
            const payload = yield* Schema.decodeUnknownEffect(ShortLinksSeed)(rawBody);
            const shortLinks = yield* ShortLinksInternalApi.Client;
            for (const link of payload.links) {
              const created = yield* shortLinks
                .CreateLink(
                  {
                    code: link.code,
                    workspaceId: payload.workspaceId,
                    socialAccountId: link.socialAccountId,
                    postId: link.postId,
                    targetId: link.targetId,
                    part: link.part,
                    destination: link.destination,
                  },
                  { consistency: "strong" },
                )
                .pipe(
                  Effect.as(true),
                  Effect.catchTag("CodeTaken", () => Effect.succeed(false)),
                );
              if (created) {
                for (const dayEntry of link.clicksByDay) {
                  for (let i = 0; i < dayEntry.clicks; i += 1) {
                    yield* shortLinks.RecordClick({ code: link.code, day: dayEntry.day });
                  }
                }
              }
            }

            return HttpServerResponse.empty({ status: 204 });
          }).pipe(
            Effect.catchTag(["SchemaError", "HttpServerError"], () => Effect.succeed(badRequest)),
            Effect.catch((error) =>
              HttpServerResponse.json(error, { status: 422 }).pipe(Effect.orDie),
            ),
          ),
        ),
      ),
    );
  }),
).pipe(Layer.orDie);
