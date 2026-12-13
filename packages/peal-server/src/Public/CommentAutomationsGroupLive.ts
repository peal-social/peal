import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import type * as Headers from "effect/http/Headers";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type {
  AutomationLinkClicksSchema,
  CommentAutomationLogEntrySchema,
  CommentAutomationRepeatPolicySchema,
  CommentAutomationSchema,
  CommentAutomationScopeSchema,
} from "peal-contract/CommentAutomationsGroup";
import {
  AutomationExists,
  AutomationNotFound,
  AutomationNotPossible,
  AutomationOver,
  DmNotSupported,
  IdempotencyKeyReused,
  InvalidAutomationAction,
  InvalidKeywords,
  InvalidRequest,
  ReplyEmpty,
  ReplyTooLong,
  SocialAccountNotFound,
  TooManyAutomations,
} from "peal-contract/Errors";
import { PublicApi } from "peal-contract/PublicApi";
import {
  defaultTriggers,
  type DmAction,
  instagramOnlyTrigger,
  type RepeatPolicy,
} from "peal-domain-inbox/Automation/Actions";
import {
  actionsOf,
  alsoMatchInDmsOf,
  audienceOf,
  type AutomationState,
  commentReplyOf,
  dmOf,
  matchModeOf,
  publicReplyPolicyOf,
  repeatPolicyOf,
  repliesOn,
  triggersOf,
} from "peal-domain-inbox/Automation/Automation.aggregate";
import { AutomationId } from "peal-domain-inbox/Automation/Automation.id";
import type { AutomationRow } from "peal-domain-inbox/Automation/Automations.query";
import { executionStatusOf, type MatchRow } from "peal-domain-inbox/Automation/MatchIndex";
import type { Scope } from "peal-domain-inbox/Automation/Trigger";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import {
  automationAllowed,
  likeCommentAllowed,
  moderationAllowed,
  Platform as InboxPlatform,
  privateRepliesAllowed,
} from "peal-domain-inbox/Platform";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { ShortCode } from "peal-domain-short-links/Link/Link.id";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import * as Hashes from "../Hashes.ts";
import { attachExternalThread } from "../Inbox/ExternalThreads.ts";
import { randomUuid } from "../RandomIds.ts";
import { ShortLinkBase, shortUrlOf } from "../ShortLinks/ShortLinkBase.ts";
import { answer, atSurface, idempotency, workspaceOf } from "./Domain.ts";

type PublicAutomation = typeof CommentAutomationSchema.Type;
type PublicScope = typeof CommentAutomationScopeSchema.Type;
type PublicRepeat = typeof CommentAutomationRepeatPolicySchema.Type;
type PublicLogEntry = typeof CommentAutomationLogEntrySchema.Type;
type PublicLinkClicks = typeof AutomationLinkClicksSchema.Type;

const isInboxPlatform = Schema.is(InboxPlatform);
const decodeShortCode = Schema.decodeUnknownOption(ShortCode);

const publicScopeOf = (scope: Scope): PublicScope =>
  Match.valueTags(scope, {
    Post: (s): PublicScope => ({ type: "post", postId: s.postId }),
    PlatformPost: (s): PublicScope => ({
      type: "platform_post",
      socialAccountId: s.socialAccountId,
      platformPostId: s.platformPostId,
    }),
    SocialAccount: (s): PublicScope => ({
      type: "social_account",
      socialAccountId: s.socialAccountId,
    }),
  });

const publicRepeatOf = (repeat: RepeatPolicy): PublicRepeat =>
  Match.valueTags(repeat, {
    Once: (): PublicRepeat => ({ type: "once" }),
    Cooldown: (r): PublicRepeat => ({ type: "cooldown", hours: r.hours }),
    Always: (): PublicRepeat => ({ type: "always" }),
  });

const domainRepeatOf = (repeat: PublicRepeat | undefined): RepeatPolicy | undefined => {
  if (repeat === undefined) return undefined;
  return Match.value(repeat).pipe(
    Match.withReturnType<RepeatPolicy>(),
    Match.discriminatorsExhaustive("type")({
      once: () => ({ _tag: "Once" }),
      cooldown: (r) => ({ _tag: "Cooldown", hours: r.hours }),
      always: () => ({ _tag: "Always" }),
    }),
  );
};

/** Extracts distinct Peal short-link codes appearing in an automation's DM and reply templates. */
const extractShortCodes = (
  base: Option.Option<URL>,
  texts: ReadonlyArray<string>,
): ReadonlyArray<ShortCode> => {
  if (Option.isNone(base)) return [];
  const origin = base.value.origin;
  const basePath = base.value.pathname.replace(/\/+$/u, "");
  const escaped = `${origin}${basePath}/`.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const pattern = new RegExp(`${escaped}([A-Za-z0-9_-]{4,32})`, "gu");
  const codes = new Set<ShortCode>();
  for (const text of texts) {
    for (const match of text.matchAll(pattern)) {
      const candidate = match[1];
      if (candidate === undefined) continue;
      const decoded = decodeShortCode(candidate);
      if (Option.isSome(decoded)) codes.add(decoded.value);
    }
  }
  return [...codes];
};

const templateTextsOf = (
  dm: DmAction | null,
  commentReply: { readonly variations: ReadonlyArray<string> } | null,
): ReadonlyArray<string> => {
  const texts: Array<string> = [];
  if (dm !== null) {
    texts.push(dm.message);
    for (const button of dm.buttons ?? []) {
      if (button.type === "url") texts.push(button.url);
    }
    for (const card of dm.cards ?? []) {
      if (card.defaultUrl !== undefined && card.defaultUrl !== null) texts.push(card.defaultUrl);
      for (const button of card.buttons ?? []) {
        if (button.type === "url") texts.push(button.url);
      }
    }
  }
  if (commentReply !== null) {
    texts.push(...commentReply.variations);
  }
  return texts;
};

const commentReplyOfRow = (row: AutomationRow) => {
  if (row.commentReply !== undefined) return row.commentReply;
  return row.reply !== "" ? { variations: [row.reply] } : null;
};

const defaultPublicReplyPolicy = (hasDm: boolean, hasCommentReply: boolean) => {
  if (!hasDm) return "always" as const;
  return hasCommentReply ? ("after_dm" as const) : ("never" as const);
};

const toLogEntry = (row: MatchRow): PublicLogEntry => {
  const status = executionStatusOf(row);
  let failureCode: PublicLogEntry["failureCode"] = null;
  if (row.failureCode !== undefined) {
    failureCode = row.failureCode;
  } else if (row.outcome._tag === "Skipped") {
    failureCode = row.outcome.reason;
  }
  return {
    commentId: row.commentId,
    status,
    dmStatus: row.dmStatus ?? null,
    publicReplyStatus: row.publicReplyStatus ?? null,
    dmReplyId: row.dmReplyId ?? null,
    publicReplyId: row.publicReplyId ?? null,
    failureCode,
    at: row.at,
    updatedAt: row.updatedAt ?? row.at,
  };
};

const automationIdFromKey = (
  workspaceId: string,
  key: string | undefined,
): Effect.Effect<AutomationId> =>
  key === undefined
    ? Effect.map(randomUuid, (uuid) =>
        AutomationId.make(`auto_${uuid.replaceAll("-", "").slice(0, 20)}`),
      )
    : Effect.map(Hashes.sha256Hex(`${workspaceId}\u0000${key}`), (hex) =>
        AutomationId.make(`auto_${hex.slice(0, 20)}`),
      );

const commandOptionsOf = <T>(
  workspaceId: string,
  operation: string,
  key: string | undefined,
  requestHeaders: Headers.Headers,
  body: T,
) =>
  Effect.map(idempotency(workspaceId, operation, key, body), ({ commandId }) => ({
    headers: atSurface("api", requestHeaders),
    consistency: "strong" as const,
    ...(commandId === undefined ? {} : { commandId }),
  })).pipe(Effect.withSpan("commandOptionsOf"));

const positionsOf = (receipt: {
  readonly commits: ReadonlyArray<{ readonly stream: string; readonly version: number }>;
}) => receipt.commits.map(({ stream, version }) => ({ stream, version }));

const createErrors = {
  AutomationExists,
  AutomationNotPossible,
  InvalidKeywords,
  ReplyEmpty,
  ReplyTooLong,
  DmNotSupported,
  InvalidAutomationAction,
  TooManyAutomations,
  CommandIdReused: IdempotencyKeyReused,
} as const;

const updateErrors = {
  AutomationNotFound,
  AutomationOver,
  InvalidKeywords,
  ReplyEmpty,
  ReplyTooLong,
  DmNotSupported,
  InvalidAutomationAction,
  CommandIdReused: IdempotencyKeyReused,
} as const;

export const CommentAutomationsGroupLive = HttpApiBuilder.group(
  PublicApi,
  "commentAutomations",
  (handlers) =>
    Effect.gen(function* () {
      const inbox = yield* InboxApi.Client;
      const socialAccounts = yield* SocialAccountsInternalApi.Client;
      const shortLinks = yield* ShortLinksApi.Client;
      const { base: shortLinkBase } = yield* ShortLinkBase;

      const resolveLinkClicks = Effect.fn(function* (
        texts: ReadonlyArray<string>,
        requestHeaders: Headers.Headers,
        prefetched?: ReadonlyMap<string, PublicLinkClicks>,
      ): Effect.fn.Return<ReadonlyArray<PublicLinkClicks>> {
        const codes = extractShortCodes(shortLinkBase, texts);
        if (codes.length === 0) return [];
        if (prefetched !== undefined) {
          return codes.flatMap((code) => {
            const hit = prefetched.get(code);
            return hit === undefined ? [] : [hit];
          });
        }
        const entries = yield* Effect.forEach(
          codes,
          (code) =>
            shortLinks.Clicks.get(code, {
              headers: atSurface("api", requestHeaders),
            }).pipe(
              Effect.orElseSucceed(() => null),
              Effect.map((state): ReadonlyArray<PublicLinkClicks> => {
                if (state === null || state.workspaceId === null) return [];
                const total = Object.values(state.days).reduce((sum, count) => sum + count, 0);
                return [
                  {
                    code,
                    shortUrl: Option.getOrNull(
                      Option.map(shortLinkBase, (url) => shortUrlOf(url, code)),
                    ),
                    clicks: total,
                  },
                ];
              }),
            ),
          { concurrency: 8 },
        );

        return entries.flat();
      });

      const fromRow = Effect.fn(function* (
        row: AutomationRow,
        requestHeaders: Headers.Headers,
        prefetched?: ReadonlyMap<string, PublicLinkClicks>,
      ): Effect.fn.Return<PublicAutomation> {
        const dm = row.dm ?? null;
        const commentReply = commentReplyOfRow(row);
        const publicReplyPolicy =
          row.publicReplyPolicy ?? defaultPublicReplyPolicy(dm !== null, commentReply !== null);
        const linkClicks = yield* resolveLinkClicks(
          templateTextsOf(dm, commentReply),
          requestHeaders,
          prefetched,
        );

        return {
          id: row.automationId,
          status: row.paused ? "paused" : "active",
          scope: publicScopeOf(row.scope),
          keywords: row.keywords,
          matchMode: row.matchMode ?? "word",
          dm,
          commentReply,
          publicReplyPolicy,
          repeatPolicy: publicRepeatOf(row.repeatPolicy ?? { _tag: "Once" }),
          audience: row.audience ?? "all",
          actions: row.actions ?? [],
          alsoMatchInDms: row.alsoMatchInDms ?? false,
          triggers: row.triggers ?? defaultTriggers,
          answersFrom: row.answersFrom,
          repliesToday: row.repliesToday,
          endedReason: null,
          endedAt: null,
          linkClicks,
        };
      });

      const fromDetails = Effect.fn(function* (
        automationId: AutomationId,
        state: AutomationState,
        requestHeaders: Headers.Headers,
      ): Effect.fn.Return<PublicAutomation, AutomationNotFound> {
        if (state._tag === "Absent") {
          return yield* AutomationNotFound.make({ automationId });
        }
        if (state._tag === "Ended") {
          return {
            id: automationId,
            status: "ended",
            scope: { type: "post", postId: "" },
            keywords: [],
            matchMode: "word",
            dm: null,
            commentReply: null,
            publicReplyPolicy: "never",
            repeatPolicy: { type: "once" },
            audience: "all",
            actions: [],
            alsoMatchInDms: false,
            triggers: defaultTriggers,
            answersFrom: null,
            repliesToday: 0,
            endedReason: state.reason,
            endedAt: state.endedAt,
            linkClicks: [],
          };
        }
        const day = DateTime.formatIsoDateUtc(yield* DateTime.now);
        const dm = dmOf(state);
        const commentReply = commentReplyOf(state);
        const linkClicks = yield* resolveLinkClicks(
          templateTextsOf(dm, commentReply),
          requestHeaders,
        );

        return {
          id: automationId,
          status: state.paused ? "paused" : "active",
          scope: publicScopeOf(state.scope),
          keywords: state.keywords,
          matchMode: matchModeOf(state),
          dm,
          commentReply,
          publicReplyPolicy: publicReplyPolicyOf(state),
          repeatPolicy: publicRepeatOf(repeatPolicyOf(state)),
          audience: audienceOf(state),
          actions: actionsOf(state),
          alsoMatchInDms: alsoMatchInDmsOf(state),
          triggers: triggersOf(state),
          answersFrom: state.answersFrom,
          repliesToday: repliesOn(state, day),
          endedReason: null,
          endedAt: null,
          linkClicks,
        };
      });

      const readOne = (
        automationId: AutomationId,
        requestHeaders: Headers.Headers,
        atLeast?: ReadonlyArray<never>,
      ) =>
        inbox.Details.get(automationId, {
          headers: atSurface("api", requestHeaders),
          ...(atLeast === undefined ? {} : { atLeast }),
        }).pipe(
          answer({ AutomationNotFound }),
          Effect.flatMap((state) =>
            state === null
              ? Effect.fail(AutomationNotFound.make({ automationId }))
              : fromDetails(automationId, state, requestHeaders),
          ),
        );

      return handlers
        .handle(
          "list",
          Effect.fn(function* ({ query, request }) {
            const rows = yield* inbox
              .Automations({}, { headers: atSurface("api", request.headers), atLeast: [] })
              .pipe(answer({}));
            const filtered = rows.filter((row) => {
              if (query.status !== undefined) {
                const status = row.paused ? "paused" : "active";
                if (status !== query.status) return false;
              }
              if (query.socialAccountId !== undefined) {
                const scopeAccountId =
                  row.scope._tag === "SocialAccount" || row.scope._tag === "PlatformPost"
                    ? row.scope.socialAccountId
                    : null;
                if (scopeAccountId !== query.socialAccountId) {
                  return false;
                }
              }
              if (query.platformPostId !== undefined) {
                if (
                  row.scope._tag !== "PlatformPost" ||
                  row.scope.platformPostId !== query.platformPostId
                ) {
                  return false;
                }
              }
              if (query.postId !== undefined) {
                if (row.scope._tag !== "Post" || row.scope.postId !== query.postId) {
                  return false;
                }
              }
              return true;
            });
            const allTexts = filtered.flatMap((row) => {
              const dm = row.dm ?? null;
              const commentReply = commentReplyOfRow(row);
              return templateTextsOf(dm, commentReply);
            });
            const resolvedClicks = yield* resolveLinkClicks(allTexts, request.headers);
            const clicksByCode = new Map(resolvedClicks.map((entry) => [entry.code, entry]));
            const items = yield* Effect.forEach(
              filtered,
              (row) => fromRow(row, request.headers, clicksByCode),
              { concurrency: 1 },
            );

            return { items };
          }),
        )
        .handle(
          "create",
          Effect.fn(function* ({ headers, payload, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const hasAccount = payload.socialAccountId !== undefined;
            const hasPlatformPost = payload.platformPostId !== undefined;
            const hasPost = payload.postId !== undefined;
            if (hasPlatformPost && !hasAccount) {
              return yield* InvalidRequest.make({
                message: "`platformPostId` requires `socialAccountId`.",
                issues: [],
              });
            }
            if (hasAccount === hasPost) {
              return yield* InvalidRequest.make({
                message:
                  "Provide exactly one scope: `socialAccountId` (optionally with `platformPostId`) or `postId`.",
                issues: [],
              });
            }

            let scope: Scope;
            let externalPost: {
              readonly socialAccountId: SocialAccountId;
              readonly platformPostId: string;
            } | null = null;
            if (payload.socialAccountId !== undefined) {
              const socialAccountId = SocialAccountId.make(payload.socialAccountId);
              const access = yield* socialAccounts.Access.get(socialAccountId, {
                atLeast: [],
              }).pipe(Effect.orDie);
              if (
                access === null ||
                access._tag !== "Connected" ||
                access.workspaceId !== workspaceId
              ) {
                return yield* SocialAccountNotFound.make({ socialAccountId });
              }
              if (!isInboxPlatform(access.platform) || !automationAllowed(access.platform)) {
                return yield* AutomationNotPossible.make({ platform: access.platform });
              }
              if (
                (payload.dm !== undefined || payload.alsoMatchInDms === true) &&
                !privateRepliesAllowed(access.platform)
              ) {
                return yield* DmNotSupported.make({ platform: access.platform });
              }
              if (payload.audience === "followers_only" && access.platform !== "instagram") {
                return yield* InvalidAutomationAction.make({
                  problem: "followerGateInstagramOnly",
                });
              }
              if (
                payload.triggers !== undefined &&
                access.platform !== "instagram" &&
                payload.triggers.some(instagramOnlyTrigger)
              ) {
                return yield* InvalidAutomationAction.make({
                  problem: "triggerInstagramOnly",
                });
              }
              for (const sideEffect of payload.actions ?? []) {
                if (
                  (sideEffect === "like" && !likeCommentAllowed(access.platform)) ||
                  (sideEffect === "hide" && !moderationAllowed(access.platform, "hide"))
                ) {
                  return yield* InvalidAutomationAction.make({
                    problem: "sideEffectNotSupported",
                  });
                }
              }
              if (payload.platformPostId !== undefined) {
                const platformPostId = payload.platformPostId.trim();
                if (platformPostId.length === 0) {
                  return yield* InvalidAutomationAction.make({ problem: "invalidPlatformPostId" });
                }
                scope = { _tag: "PlatformPost", socialAccountId, platformPostId };
                externalPost = { socialAccountId, platformPostId };
              } else {
                scope = { _tag: "SocialAccount", socialAccountId };
              }
            } else {
              scope = { _tag: "Post", postId: PostId.make(payload.postId!) };
            }

            const automationId = yield* automationIdFromKey(
              workspaceId,
              headers["idempotency-key"],
            );
            const repeatPolicy = domainRepeatOf(payload.repeatPolicy);
            const receipt = yield* inbox
              .StartAutomation(
                {
                  automationId,
                  workspaceId,
                  scope,
                  keywords: payload.keywords,
                  ...(payload.dm === undefined ? {} : { dm: payload.dm }),
                  ...(payload.commentReply === undefined
                    ? {}
                    : { commentReply: payload.commentReply }),
                  ...(payload.publicReplyPolicy === undefined
                    ? {}
                    : { publicReplyPolicy: payload.publicReplyPolicy }),
                  ...(payload.matchMode === undefined ? {} : { matchMode: payload.matchMode }),
                  ...(repeatPolicy === undefined ? {} : { repeatPolicy }),
                  ...(payload.audience === undefined ? {} : { audience: payload.audience }),
                  ...(payload.actions === undefined ? {} : { actions: payload.actions }),
                  ...(payload.alsoMatchInDms === undefined
                    ? {}
                    : { alsoMatchInDms: payload.alsoMatchInDms }),
                  ...(payload.triggers === undefined ? {} : { triggers: payload.triggers }),
                },
                yield* commandOptionsOf(
                  workspaceId,
                  "comment-automations.create",
                  headers["idempotency-key"],
                  request.headers,
                  payload,
                ),
              )
              .pipe(answer(createErrors));

            // Ensure external platform posts are followed in inbox so comments are swept/received.
            if (externalPost !== null) {
              yield* attachExternalThread({
                workspaceId,
                socialAccountId: externalPost.socialAccountId,
                platformPostId: externalPost.platformPostId,
              }).pipe(Effect.ignore);
            }

            const state = yield* inbox.Details.get(automationId, {
              headers: atSurface("api", request.headers),
              atLeast: positionsOf(receipt),
            }).pipe(answer({}));
            if (state === null) {
              return yield* Effect.die(new Error(`Created automation ${automationId} not found`));
            }
            return yield* fromDetails(automationId, state, request.headers).pipe(Effect.orDie);
          }),
        )
        .handle(
          "get",
          Effect.fn(function* ({ params, request }) {
            const automationId = AutomationId.make(params.automationId);
            return yield* readOne(automationId, request.headers, []);
          }),
        )
        .handle(
          "update",
          Effect.fn(function* ({ headers, params, payload, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const automationId = AutomationId.make(params.automationId);

            // Check social account platform before calling ChangeAutomation when platform-restricted fields are changed.
            const needsPlatformCheck =
              (payload.dm !== undefined && payload.dm !== null) ||
              payload.alsoMatchInDms === true ||
              payload.audience === "followers_only" ||
              (payload.actions !== undefined && payload.actions.length > 0) ||
              (payload.triggers !== undefined && payload.triggers.some(instagramOnlyTrigger));
            if (needsPlatformCheck) {
              const current = yield* inbox.Details.get(automationId, {
                headers: atSurface("api", request.headers),
                atLeast: [],
              }).pipe(answer({ AutomationNotFound }));
              if (current === null || current._tag === "Absent") {
                return yield* AutomationNotFound.make({ automationId });
              }
              const scopedAccountId =
                current._tag === "Live" &&
                (current.scope._tag === "SocialAccount" || current.scope._tag === "PlatformPost")
                  ? current.scope.socialAccountId
                  : null;
              if (scopedAccountId !== null) {
                const access = yield* socialAccounts.Access.get(scopedAccountId, {
                  atLeast: [],
                }).pipe(Effect.orDie);
                if (
                  access !== null &&
                  access._tag === "Connected" &&
                  isInboxPlatform(access.platform)
                ) {
                  if (
                    ((payload.dm !== undefined && payload.dm !== null) ||
                      payload.alsoMatchInDms === true) &&
                    !privateRepliesAllowed(access.platform)
                  ) {
                    return yield* DmNotSupported.make({ platform: access.platform });
                  }
                  if (payload.audience === "followers_only" && access.platform !== "instagram") {
                    return yield* InvalidAutomationAction.make({
                      problem: "followerGateInstagramOnly",
                    });
                  }
                  if (
                    payload.triggers !== undefined &&
                    access.platform !== "instagram" &&
                    payload.triggers.some(instagramOnlyTrigger)
                  ) {
                    return yield* InvalidAutomationAction.make({
                      problem: "triggerInstagramOnly",
                    });
                  }
                  for (const sideEffect of payload.actions ?? []) {
                    if (
                      (sideEffect === "like" && !likeCommentAllowed(access.platform)) ||
                      (sideEffect === "hide" && !moderationAllowed(access.platform, "hide"))
                    ) {
                      return yield* InvalidAutomationAction.make({
                        problem: "sideEffectNotSupported",
                      });
                    }
                  }
                }
              }
            }

            const repeatPolicy = domainRepeatOf(payload.repeatPolicy);
            const receipt = yield* inbox
              .ChangeAutomation(
                {
                  automationId,
                  ...(payload.keywords === undefined ? {} : { keywords: payload.keywords }),
                  ...(payload.dm === undefined ? {} : { dm: payload.dm }),
                  ...(payload.commentReply === undefined
                    ? {}
                    : { commentReply: payload.commentReply }),
                  ...(payload.publicReplyPolicy === undefined
                    ? {}
                    : { publicReplyPolicy: payload.publicReplyPolicy }),
                  ...(payload.matchMode === undefined ? {} : { matchMode: payload.matchMode }),
                  ...(repeatPolicy === undefined ? {} : { repeatPolicy }),
                  ...(payload.audience === undefined ? {} : { audience: payload.audience }),
                  ...(payload.actions === undefined ? {} : { actions: payload.actions }),
                  ...(payload.alsoMatchInDms === undefined
                    ? {}
                    : { alsoMatchInDms: payload.alsoMatchInDms }),
                  ...(payload.triggers === undefined ? {} : { triggers: payload.triggers }),
                },
                yield* commandOptionsOf(
                  workspaceId,
                  `comment-automations.update:${automationId}`,
                  headers["idempotency-key"],
                  request.headers,
                  payload,
                ),
              )
              .pipe(answer(updateErrors));

            const state = yield* inbox.Details.get(automationId, {
              headers: atSurface("api", request.headers),
              atLeast: positionsOf(receipt),
            }).pipe(answer({ AutomationNotFound }));
            if (state === null) {
              return yield* AutomationNotFound.make({ automationId });
            }
            return yield* fromDetails(automationId, state, request.headers);
          }),
        )
        .handle(
          "delete",
          Effect.fn(function* ({ headers, params, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const automationId = AutomationId.make(params.automationId);
            yield* inbox
              .StopAutomation(
                { automationId, workspaceId },
                yield* commandOptionsOf(
                  workspaceId,
                  `comment-automations.delete:${automationId}`,
                  headers["idempotency-key"],
                  request.headers,
                  {},
                ),
              )
              .pipe(answer({ AutomationNotFound, CommandIdReused: IdempotencyKeyReused }));
          }),
        )
        .handle(
          "pause",
          Effect.fn(function* ({ headers, params, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const automationId = AutomationId.make(params.automationId);
            const receipt = yield* inbox
              .PauseAutomation(
                { automationId },
                yield* commandOptionsOf(
                  workspaceId,
                  `comment-automations.pause:${automationId}`,
                  headers["idempotency-key"],
                  request.headers,
                  {},
                ),
              )
              .pipe(
                answer({
                  AutomationNotFound,
                  AutomationOver,
                  CommandIdReused: IdempotencyKeyReused,
                }),
              );
            const state = yield* inbox.Details.get(automationId, {
              headers: atSurface("api", request.headers),
              atLeast: positionsOf(receipt),
            }).pipe(answer({ AutomationNotFound }));
            if (state === null) {
              return yield* AutomationNotFound.make({ automationId });
            }
            return yield* fromDetails(automationId, state, request.headers);
          }),
        )
        .handle(
          "resume",
          Effect.fn(function* ({ headers, params, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const automationId = AutomationId.make(params.automationId);
            const receipt = yield* inbox
              .ResumeAutomation(
                { automationId },
                yield* commandOptionsOf(
                  workspaceId,
                  `comment-automations.resume:${automationId}`,
                  headers["idempotency-key"],
                  request.headers,
                  {},
                ),
              )
              .pipe(
                answer({
                  AutomationNotFound,
                  AutomationOver,
                  CommandIdReused: IdempotencyKeyReused,
                }),
              );
            const state = yield* inbox.Details.get(automationId, {
              headers: atSurface("api", request.headers),
              atLeast: positionsOf(receipt),
            }).pipe(answer({ AutomationNotFound }));
            if (state === null) {
              return yield* AutomationNotFound.make({ automationId });
            }
            return yield* fromDetails(automationId, state, request.headers);
          }),
        )
        .handle(
          "logs",
          Effect.fn(function* ({ params, query, request }) {
            const automationId = AutomationId.make(params.automationId);
            const apiHeaders = atSurface("api", request.headers);
            const [matches, misses, details] = yield* Effect.all(
              [
                inbox
                  .Matches(
                    {
                      automationId,
                      ...(query.status === undefined ? {} : { status: query.status }),
                      ...(query.limit === undefined ? {} : { limit: query.limit }),
                    },
                    { headers: apiHeaders, atLeast: [] },
                  )
                  .pipe(answer({ AutomationNotFound })),
                query.missesLimit === 0
                  ? Effect.succeed([] as const)
                  : inbox
                      .Misses(
                        {
                          automationId,
                          ...(query.missesLimit === undefined ? {} : { limit: query.missesLimit }),
                        },
                        { headers: apiHeaders, atLeast: [] },
                      )
                      .pipe(answer({ AutomationNotFound })),
                inbox.Details.get(automationId, { headers: apiHeaders, atLeast: [] }).pipe(
                  answer({ AutomationNotFound }),
                ),
              ],
              { concurrency: 1 },
            );

            const linkClicks =
              details !== null && details._tag === "Live"
                ? yield* resolveLinkClicks(
                    templateTextsOf(dmOf(details), commentReplyOf(details)),
                    request.headers,
                  )
                : [];

            return {
              items: matches.map(toLogEntry),
              misses: misses.map((miss) => ({
                commentId: miss.commentId,
                textSnippet: miss.textSnippet,
                writtenAt: miss.writtenAt,
                at: miss.at,
              })),
              linkClicks,
            };
          }),
        );
    }),
);
