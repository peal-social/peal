import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import type * as Scope from "effect/Scope";
import { type Actor, member, staff } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { Session } from "peal-domain-shared/Session.middleware";
import type { ShortCode } from "peal-domain-short-links/Link/Link.id";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import { StaffApi as ShortLinksStaffApi } from "peal-domain-short-links/StaffApi.api";
import { pealInMemory } from "../src/PealLive.ts";
import { LinkStanding } from "../src/ShortLinks/LinkStanding.ts";
import { ShortCodes } from "../src/ShortLinks/ShortCodes.ts";
import { ShortLinkBase } from "../src/ShortLinks/ShortLinkBase.ts";

export const base = new URL("https://peal.test/l/");

/**
 * A {@link Session} that trusts the actor it is given, for an in-process
 * client a test calls with no request at all: the documented way to act
 * without a session (Alchemy's `clientInProcess`, "Calling it in process").
 * No route serves with it: the server's routes run `SessionLive`. A client
 * built with it takes a protocol of its own (`Domain.protocolInProcess`):
 * `clientInProcess`'s is one Layer value, which a world that built the
 * server's clients already holds, with their session.
 */
export const actingAs = (actor: Actor) =>
  Layer.succeed(Session, (effect) => Effect.provideService(effect, CurrentActor, actor));

/** What the other contexts answer about a link: live and in good standing unless told. */
export interface Standing {
  readonly live?: boolean;
  readonly active?: boolean;
}

/** Codes drawn in this order; the last one again once the list runs out. */
const codesFrom = (codes: ReadonlyArray<ShortCode>) =>
  Layer.effect(
    ShortCodes,
    Effect.map(Ref.make(0), (drawn) => ({
      draw: Ref.getAndUpdate(drawn, (n) => n + 1).pipe(
        Effect.flatMap((n) =>
          Effect.fromOption(Option.fromUndefinedOr(codes[Math.min(n, codes.length - 1)])),
        ),
        Effect.orDie,
      ),
    })),
  );

/** The ports `follow` and `create` need, as a test sets them. */
export const ports = (codes: ReadonlyArray<ShortCode>, standing: Standing = {}, withBase = true) =>
  Layer.mergeAll(
    codesFrom(codes),
    Layer.succeed(ShortLinkBase, { base: withBase ? Option.some(base) : Option.none() }),
    Layer.succeed(LinkStanding, {
      isLive: () => Effect.succeed(standing.live ?? true),
      isWorkspaceActive: () => Effect.succeed(standing.active ?? true),
    }),
  );

/**
 * Fresh models in memory for each test, with the ports: the short-links host
 * (so a test's own short-links clients find that model) and the server's
 * long-lived clients of both models.
 */
const world = (codes: ReadonlyArray<ShortCode>, standing: Standing = {}, withBase = true) => {
  const host = pealInMemory();
  return Layer.mergeAll(host.shortLinks, host.clients, ports(codes, standing, withBase));
};

export type World = Layer.Success<ReturnType<typeof world>>;

export const inWorld =
  (codes: ReadonlyArray<ShortCode>, standing: Standing = {}, withBase = true) =>
  <A, E>(effect: Effect.Effect<A, E, Scope.Scope | World>) =>
    effect.pipe(Effect.scoped, Effect.provide(world(codes, standing, withBase)));

export const workspaceClient = (actor: Actor) =>
  ShortLinksApi.pipe(
    Domain.protocolInProcess,
    Layer.build,
    Effect.flatMap((protocol) => Effect.provide(ShortLinksApi.client, protocol)),
    Effect.provide(actingAs(actor)),
  );

export const asMember = (workspaceId: string, permissions: ReadonlyArray<string>) =>
  workspaceClient(member(workspaceId, permissions));

export const asStaff = (staffId: string) =>
  ShortLinksStaffApi.pipe(
    Domain.protocolInProcess,
    Layer.build,
    Effect.flatMap((protocol) => Effect.provide(ShortLinksStaffApi.client, protocol)),
    Effect.provide(actingAs(staff(staffId))),
  );

/** Reads until `done` holds: views and projections catch up just after a command. */
/**
 * Reads until `done` holds, every 20 ms for at most ten seconds: long enough
 * for real work (a probe running ffprobe) on CI's slower runners, and no
 * longer than needed, as it answers as soon as the state is reached.
 */
export const eventually = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(Effect.repeat({ schedule: Schedule.spaced("20 millis"), until: done, times: 500 }));

/**
 * A command's commits as a read's `atLeast`. A commit's `sig` is typed
 * `string | undefined` and `atLeast`'s `string`, which the repository's
 * `exactOptionalPropertyTypes` tells apart: an absent one is left out.
 */
export const atLeastOf = (
  commits: ReadonlyArray<{
    readonly stream: string;
    readonly version: number;
    readonly sig?: string | undefined;
  }>,
) =>
  commits.map(({ stream, version, sig }) =>
    sig === undefined ? { stream, version } : { stream, version, sig },
  );

export const human = {
  method: "GET",
  purpose: undefined,
  userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X)",
};
export const crawler = {
  method: "GET",
  purpose: undefined,
  userAgent: "Mozilla/5.0 (compatible; Googlebot/2.1)",
};

/**
 * A Layer built in a build of its own, with its own memo map, and handed on
 * as the context it made. Within one build a Layer value is built once, so
 * a test that hosts its own copy of a model beside the server's (another
 * platform, a test clock, other ports) would otherwise share every piece
 * the two have in common, the model's own policies included: the server
 * goes apart, and the test's copy stays its own.
 */
export const apart = <A, E, R>(layer: Layer.Layer<A, E, R>) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const memo = yield* Layer.makeMemoMap;
      const scope = yield* Effect.scope;
      return Layer.succeedContext(yield* Layer.buildWithMemoMap(layer, memo, scope));
    }),
  );

/** Sends a JSON POST request with the given headers against the test HTTP client. */
export const postJson = (path: string, headers: Record<string, string>, body: unknown) =>
  HttpClient.execute(
    HttpClientRequest.post(path).pipe(
      HttpClientRequest.setHeaders(headers),
      HttpClientRequest.bodyJsonUnsafe(body),
    ),
  ).pipe(Effect.orDie);
