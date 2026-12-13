import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { linksToShorten, withShortLinks } from "peal-domain-publishing/Rules/ShortLinks";
import type { PostId } from "peal-domain-shared/Post.id";
import type { PostTargetId } from "peal-domain-shared/PostTarget.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { codeLength } from "peal-domain-short-links/Link/Link.id";
import { create } from "../ShortLinks/Create.ts";
import { RandomShortCodes } from "../ShortLinks/ShortCodes.ts";
import { ShortLinkBase } from "../ShortLinks/ShortLinkBase.ts";

// From packages/peal-server/src/publishing/domain/short-links.ts and
// application/routed-platform-publisher.ts (`textSent`) on main: a post
// that asks for it goes out with its links' short addresses, which the
// short links model keeps, one per target, part and destination, so every
// run of an attempt sends the same text. The text stored is never touched.

/** One part of a post on one social account, as it goes out. */
export interface PartSent {
  readonly workspaceId: WorkspaceId;
  readonly socialAccountId: SocialAccountId;
  readonly postId: PostId;
  readonly targetId: PostTargetId;
  readonly part: number;
  readonly platform: string;
  readonly text: string;
}

/**
 * The text a part goes out with when its post asks for short links: its
 * links' short addresses, kept by the short links model. A server without
 * a base sends the text as written.
 */
export class Shortener extends Context.Service<
  Shortener,
  { readonly shorten: (part: PartSent) => Effect.Effect<string> }
>()("Peal/Publishing/Shortener") {}

/** Sends every text as written: a server without short links, and tests that test something else. */
export const NoShortener = Layer.succeed(Shortener, {
  shorten: (part) => Effect.succeed(part.text),
});

/**
 * The shortener over the short links model's internal Api and fresh codes
 * (`create`), under the base the server's short addresses start with.
 */
export const ShortenerLive = Layer.effect(
  Shortener,
  Effect.gen(function* () {
    const context = yield* Effect.context<Effect.Services<ReturnType<typeof create>>>();
    const { base } = yield* ShortLinkBase;

    return {
      shorten: (part) =>
        Option.match(base, {
          onNone: () => Effect.succeed(part.text),
          onSome: (url) => {
            const links = linksToShorten(part.text, part.platform, { base: url.href, codeLength });
            if (links.length === 0) return Effect.succeed(part.text);
            return create({
              workspaceId: part.workspaceId,
              socialAccountId: part.socialAccountId,
              postId: part.postId,
              targetId: part.targetId,
              part: part.part,
              destinations: links.map(({ address }) => address),
            }).pipe(
              Effect.map((urls) =>
                withShortLinks(
                  part.text,
                  links.map((link, index) => ({ ...link, shortUrl: urls[index] ?? link.address })),
                ),
              ),
              Effect.provide(context),
            );
          },
        }),
    };
  }),
);

/** Where the server's short addresses start (`SHORT_LINK_BASE`); unset, links go out as written. */
export const ShortLinkBaseFromConfig = Layer.effect(
  ShortLinkBase,
  Effect.map(Config.option(Config.String("SHORT_LINK_BASE")), (base) => ({
    base: Option.flatMap(base, (href) => Option.fromNullishOr(URL.parse(href))),
  })),
);

/** The shortener with its codes and base, given the short links model's internal client. */
export const ShortenerFromConfig = ShortenerLive.pipe(
  Layer.provide(Layer.mergeAll(RandomShortCodes, ShortLinkBaseFromConfig)),
);
