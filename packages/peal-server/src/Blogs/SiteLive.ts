import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { Content } from "peal-domain-blogs/Article/Content";
import { SitePlatform } from "peal-domain-blogs/Article/SiteRules";
import { BadRequest } from "peal-domain-blogs/Send/BadRequest.rejection";
import { PlatformUnavailable } from "peal-domain-blogs/Send/PlatformUnavailable.rejection";
import { refusalCodes } from "peal-domain-blogs/Send/Retries";
import { Site } from "peal-domain-blogs/Send/Site.external";
import { TokenExpired } from "peal-domain-blogs/Send/TokenExpired.rejection";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { PlatformCalls } from "../Platforms/Calls.ts";
import type { Unusable } from "../Platforms/Refusal/Unusable.ts";
import { ArticleReader } from "./ArticleReader.ts";
import { type Granted, type Refusal, type SiteAdapter, SiteAdapters } from "./SiteAdapters.ts";
import { SiteFiles } from "./SiteFiles.ts";

const isSite = Schema.is(SitePlatform);

/** Peal's own refusal of a call, before any site was asked, in the blogs model's words. */
const unusable = (reason: Unusable["reason"]): Refusal => {
  switch (reason) {
    case "disconnected":
    case "pending":
      return BadRequest.make({ code: refusalCodes.socialAccountDisconnected });
    case "disabled":
      return BadRequest.make({ code: refusalCodes.socialAccountDisabled });
    case "reconnectNeeded":
      return TokenExpired.make();
    case "noAdapter":
    case "noToken":
      return PlatformUnavailable.make({ code: reason });
  }
};

/**
 * The social accounts' gate, as the blogs model's `Site` calls websites:
 * one call at a time per social account, across the pool. Inside it, the
 * call reads the social account's `Access` and the token in force
 * (`PlatformCalls.withToken`: renewed first if it ran out; a site's
 * `TokenExpired` renews it once and tries again, and refused again marks
 * the account), and hands them to the site's adapter with the files that
 * site took. Peal's
 * own refusals come first, before any site is asked: a social account
 * gone, never admitted or not a website is `socialAccountDisconnected`,
 * one turned off `socialAccountDisabled`, one waiting for a reconnect a
 * refused token. A site without an adapter, or a social account with no
 * token set, is unavailable: nothing was sent. A call the gate did not
 * take is `PlatformUnavailable` `siteBusy`, which the model tries again
 * every minute; one it took and lost is a defect, which the model's sagas
 * read as a call that may have reached the site.
 */
export class SiteGate extends Context.Service<
  SiteGate,
  {
    readonly through: <A>(
      socialAccountId: SocialAccountId,
      call: (granted: Granted, adapter: SiteAdapter) => Effect.Effect<A, Refusal>,
    ) => Effect.Effect<A, Refusal>;
  }
>()("Peal/Blogs/SiteGate") {}

export const SiteGateLive = Layer.effect(
  SiteGate,
  Effect.gen(function* () {
    const calls = yield* PlatformCalls;
    const adapters = yield* SiteAdapters;
    const files = yield* SiteFiles;
    return SiteGate.of({
      through: <A>(
        socialAccountId: SocialAccountId,
        call: (granted: Granted, adapter: SiteAdapter) => Effect.Effect<A, Refusal>,
      ) =>
        calls
          .withToken<A, Refusal>(
            socialAccountId,
            (grant, access) =>
              Effect.gen(function* () {
                const platform = access.platform;
                if (!isSite(platform))
                  return yield* BadRequest.make({ code: refusalCodes.socialAccountDisconnected });
                const adapter = adapters.of(platform);
                if (adapter === undefined)
                  return yield* PlatformUnavailable.make({ code: "noAdapter" });
                return yield* call(
                  {
                    socialAccountId,
                    workspaceId: access.workspaceId,
                    platform,
                    secret: grant.secret,
                    files: {
                      get: (assetId) => files.get(socialAccountId, assetId),
                      put: (assetId, file) => files.put(socialAccountId, assetId, file),
                    },
                  },
                  adapter,
                );
              }),
            // The site refused the token: renewed once and tried again, and refused again the account is marked.
            (error) => error._tag === "TokenExpired",
          )
          .pipe(
            Effect.catchTags({
              Unusable: ({ reason }) => Effect.fail(unusable(reason)),
              // A renewal the site did not answer: nothing was sent.
              Unavailable: ({ code }) =>
                Effect.fail(PlatformUnavailable.make({ code: code ?? "renewal" })),
              NotTaken: () =>
                Effect.fail(PlatformUnavailable.make({ code: refusalCodes.siteBusy })),
              Lost: () => Effect.die(new Error("the gate lost the call")),
            }),
          ),
    });
  }),
);

/**
 * The blogs model's `Site`, through the {@link SiteGate}: what an article
 * says comes from its `Outgoing` view, an update's content from its
 * pending change, so no text travels in a call. An article gone, or an
 * update no longer pending, is refused before any site is asked. Defects
 * pass through: the model's sagas read one as unknown (a publish) or as
 * the site down (a search).
 */
export const SiteLive = Site.toLayer(
  Effect.gen(function* () {
    const gate = yield* SiteGate;
    const reader = yield* ArticleReader;
    const contentOf = (articleId: Parameters<typeof reader.read>[0]) =>
      Effect.flatMap(reader.read(articleId), (state) =>
        state._tag === "Created"
          ? Effect.succeed(state.content)
          : Effect.fail(BadRequest.make({ code: "articleNotFound" })),
      );
    // The article's time, where its status holds a schedule (a draft has none).
    const scheduledOf = (articleId: Parameters<typeof reader.read>[0]) =>
      Effect.map(reader.read(articleId), (state) =>
        state._tag === "Created" && "schedule" in state.status ? state.status.schedule.at : null,
      );
    const calling =
      <A>(
        run: (
          adapter: SiteAdapter,
        ) => (call: Parameters<SiteAdapter["publish"]>[0]) => Effect.Effect<A, Refusal>,
      ) =>
      (args: (typeof Site)["Service"]["publish"] extends (a: infer I) => unknown ? I : never) =>
        Effect.gen(function* () {
          const content = yield* contentOf(args.articleId);
          const scheduledAt = yield* scheduledOf(args.articleId);
          return yield* gate.through(args.socialAccountId, (granted, adapter) =>
            run(adapter)({
              ...granted,
              articleId: args.articleId,
              content,
              idempotencyKey: args.idempotencyKey,
              startedAt: args.startedAt,
              since: args.since,
              scheduledAt,
            }),
          );
        });
    const changing = (
      args: (typeof Site)["Service"]["update"] extends (a: infer I) => unknown ? I : never,
      content: Content | null,
      run: (adapter: SiteAdapter) => SiteAdapter["update"],
    ) =>
      gate.through(args.socialAccountId, (granted, adapter) =>
        run(adapter)({ ...granted, platformPostId: args.platformPostId, content }),
      );
    return {
      publish: calling((adapter) => adapter.publish),
      resume: calling((adapter) => adapter.resume),
      find: calling((adapter) => adapter.find),
      unpublish: (args) => changing(args, null, (adapter) => adapter.unpublish),
      update: (args) =>
        Effect.gen(function* () {
          const state = yield* reader.read(args.articleId);
          const change = state._tag === "Created" ? state.change : null;
          if (change?._tag !== "Update" || change.change !== args.change) {
            return yield* BadRequest.make({ code: "noPendingUpdate" });
          }
          return yield* changing(args, change.content, (adapter) => adapter.update);
        }),
    };
  }),
);
