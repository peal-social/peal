import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Content } from "peal-domain-blogs/Article/Content";
import { SitePlatform } from "peal-domain-blogs/Article/SiteRules";
import { BadRequest } from "peal-domain-blogs/Send/BadRequest.rejection";
import { PlatformUnavailable } from "peal-domain-blogs/Send/PlatformUnavailable.rejection";
import { refusalCodes } from "peal-domain-blogs/Send/Retries";
import { Site } from "peal-domain-blogs/Send/Site.external";
import { TokenExpired } from "peal-domain-blogs/Send/TokenExpired.rejection";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Gate } from "peal-domain-social-accounts/Gate";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { TokenVault } from "../SocialAccounts/TokenVault.ts";
import { ArticleReader } from "./ArticleReader.ts";
import { type Granted, type Refusal, type SiteAdapter, SiteAdapters } from "./SiteAdapters.ts";
import { SiteFiles } from "./SiteFiles.ts";

const isSite = Schema.is(SitePlatform);

/**
 * The social accounts' gate, as the blogs model's `Site` calls websites:
 * one call at a time per social account, across the pool. Inside it, the
 * call reads the social account's `Access` and the token in force, and
 * hands them to the site's adapter with the files that site took. Peal's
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
    const gate = yield* Gate;
    const socialAccounts = yield* SocialAccountsInternalApi.Client;
    const adapters = yield* SiteAdapters;
    const vault = yield* TokenVault;
    const files = yield* SiteFiles;
    return SiteGate.of({
      through: (socialAccountId, call) =>
        gate
          .serial(
            socialAccountId,
            Effect.gen(function* () {
              const access = yield* socialAccounts.Access.get(socialAccountId, { atLeast: [] }).pipe(Effect.orDie);
              if (access === null || access._tag !== "Connected" || !isSite(access.platform)) {
                return yield* new BadRequest({ code: refusalCodes.socialAccountDisconnected });
              }
              if (access.disabled) return yield* new BadRequest({ code: refusalCodes.socialAccountDisabled });
              if (access.reconnectNeeded) return yield* new TokenExpired();
              const adapter = adapters.of(access.platform);
              if (adapter === undefined) return yield* new PlatformUnavailable({ code: "noAdapter" });
              const set = yield* vault.current(socialAccountId);
              if (Option.isNone(set)) return yield* new PlatformUnavailable({ code: "noToken" });
              return yield* call(
                {
                  socialAccountId,
                  platform: access.platform,
                  secret: set.value.secret,
                  files: {
                    get: (assetId) => files.get(socialAccountId, assetId),
                    put: (assetId, file) => files.put(socialAccountId, assetId, file),
                  },
                },
                adapter,
              );
            }),
          )
          .pipe(
            Effect.catchTag("NotTaken", () => Effect.fail(new PlatformUnavailable({ code: refusalCodes.siteBusy }))),
            Effect.catchTag("Lost", () => Effect.die(new Error("the gate lost the call"))),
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
        state._tag === "Created" ? Effect.succeed(state.content) : Effect.fail(new BadRequest({ code: "articleNotFound" })),
      );
    const calling =
      <A>(run: (adapter: SiteAdapter) => (call: Parameters<SiteAdapter["publish"]>[0]) => Effect.Effect<A, Refusal>) =>
      (args: (typeof Site)["Service"]["publish"] extends (a: infer I) => unknown ? I : never) =>
        Effect.gen(function* () {
          const content = yield* contentOf(args.articleId);
          return yield* gate.through(args.socialAccountId, (granted, adapter) =>
            run(adapter)({
              ...granted,
              articleId: args.articleId,
              content,
              idempotencyKey: args.idempotencyKey,
              startedAt: args.startedAt,
              since: args.since,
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
            return yield* new BadRequest({ code: "noPendingUpdate" });
          }
          return yield* changing(args, change.content, (adapter) => adapter.update);
        }),
    };
  }),
);
