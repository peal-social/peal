import type * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { SitePlatform } from "peal-domain-blogs/Article/SiteRules";
import { SiteSocialAccount } from "peal-domain-blogs/Clearance/SiteSocialAccount.context";
import { Sites } from "peal-domain-blogs/Clearance/Sites.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";

const Named = Schema.Struct({ input: Schema.Struct({ socialAccountId: SocialAccountId }) });
const namedOf = Schema.decodeUnknownOption(Named);
const isSite = Schema.is(SitePlatform);

/**
 * The `Sites` middleware, before `CreateArticle`: the social account the
 * command names, from the social accounts model's `Access` view, read as
 * the system. `Found` with its workspace and platform when it is connected
 * and on a website; `Missing` otherwise (gone, never admitted, or on a
 * social network, which never takes articles). The decision checks the
 * workspace.
 */
export const SitesLive = Layer.effect(
  Sites,
  Effect.gen(function* () {
    const socialAccounts = yield* SocialAccountsInternalApi.Client;
    const context = yield* Effect.context<Domain.Api.ClientKey<"social-accounts-internal">>();
    return (effect, { payload }) =>
      Effect.gen(function* () {
        const named = namedOf(payload);
        if (Option.isNone(named)) return yield* Effect.die(new Error("Sites needs the social account's id"));
        const access = yield* socialAccounts.Access.get(named.value.input.socialAccountId, { atLeast: [] }).pipe(
          Effect.orDie,
          Effect.provide(context),
        );
        const answer =
          access !== null && access._tag === "Connected" && isSite(access.platform)
            ? { _tag: "Found" as const, workspaceId: access.workspaceId, platform: access.platform }
            : { _tag: "Missing" as const };
        return yield* Effect.provideService(effect, SiteSocialAccount, answer);
      });
  }),
);
