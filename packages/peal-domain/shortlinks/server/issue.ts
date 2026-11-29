import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { destinationOf } from "../src/destination.ts";
import type { ChannelId, PostId, PostTargetId, WorkspaceId } from "../src/ids.ts";
import { InternalApi } from "../src/InternalApi.api.ts";
import type { ShortCode } from "../src/ShortCode.ts";
import type { CodeTaken } from "../src/ShortLink/IssueShortLink.command.ts";
import { ShortCodes } from "./ShortCodes.ts";
import { ShortLinkBase, shortUrlOf } from "./ShortLinkBase.ts";

/** How many codes `issue` draws for one link before it gives up. */
export const maxCodeDraws = 5;

/** The links a part of a post on one channel asks short addresses for. */
export interface IssueRequest {
  readonly channelId: ChannelId;
  /** The addresses, in the order the text holds them. */
  readonly destinations: ReadonlyArray<string>;
  readonly part: number;
  readonly postId: PostId;
  readonly targetId: PostTargetId;
  readonly workspaceId: WorkspaceId;
}

/**
 * One short address per destination, in order: the one the target's part
 * has for it, or a new one. A destination that may not be shortened, or a
 * server without a base, answers it as written.
 */
export const issue = Effect.fn("ShortLinks.issue")(function* (request: IssueRequest) {
  const { base } = yield* ShortLinkBase;
  if (Option.isNone(base)) return request.destinations;

  const api = yield* InternalApi.Client;
  const codes = yield* ShortCodes;
  const { destinations, ...asked } = request;

  // The part's code for the destination, drawing again while another link
  // holds the one drawn: a defect past `maxCodeDraws`.
  const codeFor = (destination: string, draws: number): Effect.Effect<ShortCode> =>
    Effect.gen(function* () {
      const code = yield* codes.draw;
      // Strong: publishing sends the address next, so the redirect must know it first.
      const { reply } = yield* api.IssueShortLink({ ...asked, code, destination }, { consistency: "strong" });
      return yield* Effect.fromOption(Option.fromUndefinedOr(reply.codes[destination]));
    }).pipe(
      Effect.catchTag("CodeTaken", (taken: CodeTaken) =>
        draws + 1 < maxCodeDraws ? codeFor(destination, draws + 1) : Effect.die(taken),
      ),
      Effect.orDie,
    );

  return yield* Effect.forEach(destinations, (destination) =>
    Option.match(destinationOf(destination, base.value), {
      onNone: () => Effect.succeed(destination),
      onSome: (written) => codeFor(written, 0).pipe(Effect.map((code) => shortUrlOf(base.value, code))),
    }),
  );
});
