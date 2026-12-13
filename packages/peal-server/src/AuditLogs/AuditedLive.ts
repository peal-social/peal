import type * as Domain from "@alchemy.run/domain";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { StaffApi as AccessStaffApi } from "peal-domain-access/StaffApi.api";
import { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";
import { MemberApi as AgentApi } from "peal-domain-agent/MemberApi.api";
import { MemberApi as AssistantApi } from "peal-domain-assistant/MemberApi.api";
import { actionOf, Surface, targetsOf } from "peal-domain-audit-logs/Entry";
import { InternalApi as AuditLogsInternalApi } from "peal-domain-audit-logs/InternalApi.api";
import { MemberApi as AutomationsApi } from "peal-domain-automations/MemberApi.api";
import { MemberApi as BillingApi } from "peal-domain-billing/MemberApi.api";
import { StaffApi as BillingStaffApi } from "peal-domain-billing/StaffApi.api";
import { MemberApi as BlogsApi } from "peal-domain-blogs/MemberApi.api";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as NotificationsApi } from "peal-domain-notifications/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { Audited, surfaceHeader } from "peal-domain-shared/Audit.middleware";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import { StaffApi as ShortLinksStaffApi } from "peal-domain-short-links/StaffApi.api";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { MemberApi as WebhooksApi } from "peal-domain-webhooks/MemberApi.api";
import { parsePostHogSessionId, productSurfaceOf } from "../ProductAnalytics/Correlation.ts";
import { emitProductEvents, eventsForAuditedCommand } from "../ProductAnalytics/DomainEvents.ts";
import { ProductAnalytics } from "../ProductAnalytics/ProductAnalytics.ts";
import { randomUuid } from "../RandomIds.ts";

/**
 * The member-facing Apis whose commands are audited. A command's rpc is the
 * same in every Api that serves it, so the middleware cannot tell which Api
 * a call came through: the action is named from this list instead, as
 * `<domain>.<command>` in camelCase (`shortLinks.chooseDefault`). A new
 * member-facing Api joins it.
 *
 * Keyed by the command's own rpc, not its tag: tags are unique within a
 * model only, so two models may each have a `ChooseDefault`, and each is
 * named after its own Api.
 */
const audited: ReadonlyArray<readonly [Domain.Api.Any, string]> = [
  [ShortLinksApi, ShortLinksApi.apiName],
  [AccessApi, AccessApi.apiName],
  [BillingApi, BillingApi.apiName],
  [SocialAccountsApi, SocialAccountsApi.apiName],
  // The commands only the server's sign-in routes send (`ConnectAccount`), named as the social social accounts' own.
  [SocialAccountsInternalApi, SocialAccountsApi.apiName],
  [MediaApi, MediaApi.apiName],
  [PublishingApi, PublishingApi.apiName],
  [InboxApi, InboxApi.apiName],
  [AdsApi, AdsApi.apiName],
  [BlogsApi, BlogsApi.apiName],
  [WebhooksApi, WebhooksApi.apiName],
  [NotificationsApi, NotificationsApi.apiName],
  [AssistantApi, AssistantApi.apiName],
  [AgentApi, AgentApi.apiName],
  [AutomationsApi, AutomationsApi.apiName],
];

const actions = new Map<unknown, string>(
  audited.flatMap(([api, name]) =>
    api.commands.map((command) => [command.rpc, actionOf(name, command.tag)] as const),
  ),
);

/**
 * The staff Apis whose commands are kept in the staff's audit log, each
 * named `<staff api>.<command>` (`shortLinksStaff.disableLink`). A staff
 * Api whose commands list `Audited` joins it. The legal officers' answers
 * are kept by the legal model itself, in its register of requests.
 */
const staffAudited: ReadonlyArray<Domain.Api.Any> = [
  AccessStaffApi,
  ShortLinksStaffApi,
  BillingStaffApi,
];

const staffActions = new Map<unknown, string>(
  staffAudited.flatMap((api) =>
    api.commands.map((command) => [command.rpc, actionOf(api.apiName, command.tag)] as const),
  ),
);

const decodeSurface = Schema.decodeUnknownOption(Surface);
const Payload = Schema.Struct({
  commandId: Schema.String.pipe(Schema.NullOr, Schema.optional),
  input: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
});
const decodePayload = Schema.decodeUnknownOption(Payload);
const decodeStaffReason = Schema.decodeUnknownOption(StaffReason);

/** The target a staff command names its customer by: the paying workspace. */
const staffTargetsOf = <T extends Readonly<Record<string, unknown>>>(input: T) =>
  targetsOf(input).map((target) =>
    target.type === "customer" ? { type: "workspace", id: target.id } : target,
  );

/**
 * The `Audited` middleware: around each command, records it through the
 * audit logs' internal Api with the workspace and the actor from
 * `CurrentActor`, the action, how it ended, the surface the entry route
 * set, and the request's id as data (`x-request-id`, else the command's
 * id). Each entry is recorded under an id the server draws, never the
 * client's: an id a client reuses must not fold a later command into an
 * earlier entry. A record that fails is logged and never changes the
 * command's answer. A member's command is recorded in its workspace's log;
 * a staff member's, with the reason they gave (`reason` in its input), in
 * the staff's log. Nothing else is recorded.
 */
export const AuditedLive = Layer.effect(
  Audited,
  Effect.gen(function* () {
    const auditLogs = yield* AuditLogsInternalApi.Client;
    const analytics = yield* Effect.serviceOption(ProductAnalytics);

    return (effect, { rpc, payload, headers }) =>
      Effect.gen(function* () {
        const actor = yield* CurrentActor;
        const exit = yield* Effect.exit(effect);
        if (actor._tag === "Person") {
          const impersonated =
            actor.via?._tag === "Session" && actor.via.impersonatedBy !== undefined;
          if (Option.isSome(analytics) && analytics.value.enabled && !impersonated) {
            const action = actions.get(rpc) ?? actionOf("unknown", rpc._tag);
            const call = decodePayload(payload);
            const inputWorkspace = Option.flatMap(call, (p) => {
              const workspaceId = p.input?.["workspaceId"];
              return Predicate.isString(workspaceId) ? Option.some(workspaceId) : Option.none();
            });
            if (Option.isSome(inputWorkspace)) {
              const failure = Exit.isFailure(exit)
                ? Cause.findErrorOption(exit.cause)
                : Option.none();
              const reason = Option.getOrNull(
                Option.map(failure, (error) =>
                  Predicate.hasProperty(error, "_tag") && Predicate.isString(error._tag)
                    ? error._tag
                    : null,
                ),
              );
              const surface = Option.getOrElse(
                Option.flatMap(Headers.get(headers, surfaceHeader), decodeSurface),
                () => "internal" as const,
              );
              const userAgent = Option.getOrUndefined(Headers.get(headers, "user-agent"));
              const productSurface = productSurfaceOf(surface, {
                hasSessionCookie: actor.via?._tag === "Session",
                userAgent,
              });
              const sessionId = Option.getOrUndefined(parsePostHogSessionId(headers));
              const entryId = yield* randomUuid;
              const commandId = Option.getOrElse(
                Option.flatMap(call, (p) => Option.fromNullishOr(p.commandId)),
                () => entryId,
              );
              const mapped = eventsForAuditedCommand({
                action,
                succeeded: Exit.isSuccess(exit),
                reason,
                workspaceId: inputWorkspace.value,
                actorKind: "user",
                userId: actor.userId,
                surface: productSurface,
                sessionId,
                commandId,
                eventId: entryId,
              });
              yield* emitProductEvents(mapped.events, mapped.groups).pipe(
                Effect.provideService(ProductAnalytics, analytics.value),
              );
            }
          }
          return yield* exit;
        }
        if (actor._tag !== "Member" && actor._tag !== "Staff") return yield* exit;
        const failure = Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none();
        // A rejection names its reason; a fault of the server's refused
        // nothing, so it fails without one.
        const reason = Option.getOrNull(
          Option.map(failure, (error) =>
            Predicate.hasProperty(error, "_tag") && Predicate.isString(error._tag)
              ? error._tag
              : null,
          ),
        );
        const call = decodePayload(payload);
        const givenRequestId = Option.orElse(Headers.get(headers, "x-request-id"), () =>
          Option.flatMap(call, (p) => Option.fromNullishOr(p.commandId)),
        );
        const requestId = Option.isSome(givenRequestId) ? givenRequestId.value : yield* randomUuid;
        // The entries' own ids are the server's: the client's request id is
        // data only, so reusing one never folds a command into another's entry.
        const entryId = yield* randomUuid;
        const surface = Option.getOrElse(
          Option.flatMap(Headers.get(headers, surfaceHeader), decodeSurface),
          () => "internal" as const,
        );
        if (actor._tag === "Staff") {
          if (!staffActions.has(rpc)) return yield* exit;
          const input = Option.getOrUndefined(call)?.input;
          const now = yield* DateTime.now;
          yield* auditLogs
            .RecordStaffEntry(
              {
                day: calendarDayOf(now),
                staffId: actor.staffId,
                action: staffActions.get(rpc) ?? actionOf("unknown", rpc._tag),
                reason:
                  input === undefined ? null : Option.getOrNull(decodeStaffReason(input["reason"])),
                result: Exit.isSuccess(exit) ? "success" : "failure",
                refusal: reason,
                surface,
                targets: input === undefined ? [] : staffTargetsOf(input),
                requestId,
              },
              { commandId: `staff:${entryId}` },
            )
            .pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Could not keep a staff command in the staff's audit log", cause),
              ),
            );
          return yield* exit;
        }
        const action = actions.get(rpc) ?? actionOf("unknown", rpc._tag);
        const now = yield* DateTime.now;
        yield* auditLogs
          .RecordEntry(
            {
              workspaceId: actor.workspaceId,
              day: calendarDayOf(now),
              action,
              result: Exit.isSuccess(exit) ? "success" : "failure",
              reason,
              surface,
              // A key is named by its id, anyone else by their user id.
              actor:
                actor.via?._tag === "ApiKey"
                  ? { type: "apiKey", id: actor.via.keyId }
                  : { type: "user", id: actor.userId },
              targets: Option.match(call, {
                onNone: () => [],
                onSome: (p) => targetsOf(p.input ?? {}),
              }),
              requestId,
            },
            { commandId: entryId },
          )
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Could not keep a command in the audit log", cause),
            ),
          );
        // Emit correlated product analytics event for non-impersonated member commands.
        const impersonated =
          actor.via?._tag === "Session" && actor.via.impersonatedBy !== undefined;
        if (Option.isSome(analytics) && analytics.value.enabled && !impersonated) {
          const userAgent = Option.getOrUndefined(Headers.get(headers, "user-agent"));
          const productSurface = productSurfaceOf(surface, {
            hasSessionCookie: actor.via?._tag === "Session",
            userAgent,
          });
          let actorKind: "api_key" | "partner_key" | "oauth" | "user";
          if (actor.via?._tag === "ApiKey") {
            actorKind = "api_key";
          } else if (actor.via?._tag === "PartnerKey") {
            actorKind = "partner_key";
          } else if (actor.via?._tag === "OAuth") {
            actorKind = "oauth";
          } else {
            actorKind = "user";
          }
          const sessionId = Option.getOrUndefined(parsePostHogSessionId(headers));
          const commandId = Option.getOrElse(
            Option.flatMap(call, (p) => Option.fromNullishOr(p.commandId)),
            () => requestId,
          );
          const mapped = eventsForAuditedCommand({
            action,
            succeeded: Exit.isSuccess(exit),
            reason,
            workspaceId: actor.workspaceId,
            actorKind,
            userId: actor.userId,
            surface: productSurface,
            sessionId,
            commandId,
            eventId: entryId,
          });
          yield* emitProductEvents(mapped.events, mapped.groups).pipe(
            Effect.provideService(ProductAnalytics, analytics.value),
          );
        }
        // Staff acting as the member: the command is theirs too, kept in
        // the staff's audit log under its own action, naming the account.
        if (actor.via?._tag === "Session" && actor.via.impersonatedBy !== undefined) {
          const staffNow = yield* DateTime.now;
          yield* auditLogs
            .RecordStaffEntry(
              {
                day: calendarDayOf(staffNow),
                staffId: actor.via.impersonatedBy,
                action: actions.get(rpc) ?? actionOf("unknown", rpc._tag),
                reason: null,
                result: Exit.isSuccess(exit) ? "success" : "failure",
                refusal: reason,
                surface,
                targets: [
                  { type: "user", id: actor.userId },
                  ...Option.match(call, {
                    onNone: () => [],
                    onSome: (p) => targetsOf({ workspaceId: actor.workspaceId, ...p.input }),
                  }),
                ],
                requestId,
              },
              { commandId: `staff:${entryId}` },
            )
            .pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning(
                  "Could not keep a command staff sent as someone in the staff's audit log",
                  cause,
                ),
              ),
            );
        }
        return yield* exit;
      });
  }),
);
