import * as Config from "effect/Config";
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
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ConnectionTokens } from "./Ads/ConnectionTokens.ts";
import { FakeSite } from "./Blogs/FakeSite.ts";
import { FakeInbox, plantComments } from "./Inbox/FakeInbox.ts";
import { type JobName, jobs, runNow } from "./Jobs.ts";
import { FakeReceivers } from "./Outbound/FakeReceivers.ts";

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
    const on = (yield* Config.String("PEAL_TEST_ROUTES").pipe(Config.withDefault("off"))) === "on";
    const guarded = <E, R>(handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
      on ? handler : Effect.succeed(notFound);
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
            const planted = yield* Schema.decodeUnknownEffect(PlantedComment)(yield* request.json);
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
            const signIn = yield* Schema.decodeUnknownEffect(AdSignIn)(yield* request.json);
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
    );
  }),
).pipe(Layer.orDie);
