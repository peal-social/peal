import type * as Domain from "@alchemy.run/domain";
import { getIPFromHeader } from "@better-auth/core/utils/ip";
import type { Connection, SignedInWith } from "peal-domain-legal/Journal/Connection";
import { Journal } from "peal-domain-legal/Journal/Journal";
import type { Actor } from "peal-domain-shared/Actor";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Auth } from "../Auth/Auth.ts";
import { JournalDays } from "./JournalDays.ts";

/**
 * Whether the server keeps what French law has a host keep (`PEAL_LEGAL_RETENTION`,
 * off by default): only an operator the law obliges may hold it (GDPR,
 * data minimisation). Off, nothing is journaled and no hold is placed;
 * what was kept still ends at its term, and answers are still given.
 */
export const legalRetention = Config.Boolean("PEAL_LEGAL_RETENTION").pipe(Config.withDefault(false));

const Call = Schema.Struct({ commandId: Schema.optional(Schema.NullOr(Schema.String)) });
const decodeCall = Schema.decodeUnknownOption(Call);

/**
 * The client's address as Better Auth reads it for its rate limits: from
 * the headers the edge sets (`AUTH_IP_HEADERS`), past the trusted proxies
 * (`AUTH_TRUSTED_PROXIES`). In full, IPv6 included: it identifies a
 * connection, not a rate-limit bucket. Null when no header names one.
 */
export const addressOf = (
  headers: Headers.Headers,
  settings: { readonly ipAddressHeaders: ReadonlyArray<string>; readonly trustedProxies: ReadonlyArray<string> },
): string | null => {
  for (const name of settings.ipAddressHeaders) {
    const value = Headers.get(headers, name.toLowerCase());
    if (Option.isNone(value)) continue;
    const address = getIPFromHeader(value.value, { ipv6Subnet: 128, trustedProxies: [...settings.trustedProxies] });
    if (address !== null) return address;
  }
  return null;
};

/**
 * Who a connection was, from the actor the session judged: a member or a
 * person, with the credential they came with. Staff and the server make no
 * connection the law asks to keep, and an actor made in process (no
 * credential) came from no network.
 */
const signedInOf = (
  actor: Actor,
): Option.Option<Pick<Connection, "signedInWith" | "keyId" | "userId" | "impersonatedBy" | "workspaceId">> => {
  if (actor._tag !== "Member" && actor._tag !== "Person") return Option.none();
  const via = actor.via;
  if (via === undefined) return Option.none();
  const signedInWith: SignedInWith = via._tag;
  const byKey = via._tag === "ApiKey" || via._tag === "PartnerKey";
  return Option.some({
    signedInWith,
    keyId: byKey ? via.keyId : null,
    // A key belongs to its workspace, not to the person who made it.
    userId: byKey ? null : actor.userId,
    impersonatedBy: via._tag === "Session" ? (via.impersonatedBy ?? null) : null,
    workspaceId: actor._tag === "Member" ? actor.workspaceId : null,
  });
};

/**
 * A member Api whose commands create, change or delete content: every
 * command of it, or only the commands named (by tag), when the Api mixes
 * content with settings the law does not ask to journal.
 */
export type ContentApi = Domain.Api.Any | readonly [Domain.Api.Any, ReadonlyArray<string>];

const isNamed = (entry: ContentApi): entry is readonly [Domain.Api.Any, ReadonlyArray<string>] => Array.isArray(entry);

/** The rpcs of the content commands, as the middleware sees them. */
export const contentRpcs = (contentApis: ReadonlyArray<ContentApi>): ReadonlySet<unknown> =>
  new Set<unknown>(
    contentApis.flatMap((entry) => {
      const named = isNamed(entry);
      const api: Domain.Api.Any = named ? entry[0] : entry;
      const only: ReadonlyArray<string> | undefined = named ? entry[1] : undefined;
      return api.commands
        .filter((command: Domain.Api.Any["commands"][number]) => only === undefined || only.includes(command.tag))
        .map((command: Domain.Api.Any["commands"][number]) => command.rpc);
    }),
  );

/**
 * The publishing model's commands that create, change or delete a post or
 * what is said about it (its comments, approvals and review links), as the
 * former server's `posts` and `review` groups journaled them. Its rules,
 * feeds, queues, tags, signatures, sets and defaults are settings, not
 * content, and are left out (data minimisation).
 */
export const publishingContent = [
  "CreatePost", "EditPost", "SchedulePost", "SendPost", "UnschedulePost", "CancelPost", "DeletePost",
  "RetryTarget", "ConfirmTarget", "UnpublishTarget", "EditTarget", "DropTarget", "LeaveOutRest", "TagPost",
  "ApprovePost", "RejectPost", "ChooseApprovals", "RevokeLink", "AddComment", "ResolveThread",
] as const;

/**
 * Publishing's content commands on its internal Api: a review link's
 * making, which only the server's route sends, with the member's own
 * session, once it has drawn the token.
 */
export const publishingServerContent = ["MakeLink"] as const;

/**
 * The connection journal's writer, around the `Audited` middleware every
 * member-facing command lists after `Session`: for each command of
 * `contentApis` (the member Apis whose commands create, change or delete
 * content) that answered without refusing, one line in the legal model's
 * `Journal`, with when, the address and protocol it came over and how it
 * signed in, never what it carried; and the line's day opened once
 * (`JournalDays`). The request's id (`x-request-id`, else the command's id)
 * is the line's, so a retried request is kept once. A line that fails is
 * logged and never changes the command's answer.
 *
 * With `PEAL_LEGAL_RETENTION` off (the default) it is `audited` as it is.
 * The protocol is that of `PUBLIC_URL`, which every request reaches Peal
 * through.
 */
export const journaling =
  (contentApis: ReadonlyArray<ContentApi>) =>
  <E, R>(audited: Layer.Layer<Audited, E, R>) =>
    Layer.unwrap(
      Effect.gen(function* () {
        if (!(yield* legalRetention)) return audited;
        return Layer.effect(
          Audited,
          Effect.gen(function* () {
            const inner = yield* Audited;
            const journal = yield* Journal;
            const days = yield* JournalDays;
            const { settings } = yield* Auth;
            const protocol = new URL(settings.publicUrl).protocol === "https:" ? "https" : "http";
            const content = contentRpcs(contentApis);
            const keep = (actor: Actor, headers: Headers.Headers, payload: unknown) =>
              Effect.gen(function* () {
                const who = signedInOf(actor);
                if (Option.isNone(who)) return;
                const at = yield* DateTime.now;
                const id = Option.getOrElse(
                  Option.orElse(Option.filter(Headers.get(headers, "x-request-id"), (value) => value !== ""), () =>
                    Option.flatMap(decodeCall(payload), (call) =>
                      Option.filter(Option.fromNullishOr(call.commandId), (value) => value !== ""),
                    ),
                  ),
                  () => crypto.randomUUID(),
                );
                yield* journal.record({ id, at, address: addressOf(headers, settings), protocol, ...who.value });
                yield* days.open(calendarDayOf(at));
              }).pipe(
                Effect.catchCause((cause) => Effect.logError("Could not keep a connection that changed content", cause)),
              );
            return (effect, options) =>
              content.has(options.rpc)
                ? Effect.gen(function* () {
                    const exit = yield* Effect.exit(inner(effect, options));
                    if (Exit.isSuccess(exit)) yield* keep(yield* CurrentActor, options.headers, options.payload);
                    return yield* exit;
                  })
                : inner(effect, options);
          }),
        ).pipe(Layer.provide(audited));
      }),
    );
