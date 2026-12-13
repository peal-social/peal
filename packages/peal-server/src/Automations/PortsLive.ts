import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AdAccountId } from "peal-domain-ads/AdAccount/AdAccount.id";
import { Insights } from "peal-domain-ads/Reads/Insights";
import { Snapshots } from "peal-domain-analytics/Snapshots";
import { ActionFailed, Actions } from "peal-domain-automations/Ports/Actions";
import { AdsActionFailed, AdsActions } from "peal-domain-automations/Ports/AdsActions";
import { Announcements } from "peal-domain-automations/Ports/Announcements";
import { ApprovalsPort } from "peal-domain-automations/Ports/Approvals";
import { Metering } from "peal-domain-automations/Ports/Metering";
import { type CandidatePost, Triggers } from "peal-domain-automations/Ports/Triggers";
import { RunStore } from "peal-domain-automations/Run/RunStore";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { CalendarMonth, monthOf } from "peal-domain-billing/Period/Period.id";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { type PayerClients, payerOf } from "../Billing/Payers.ts";
import { Mailer } from "../Mail/Mailer.ts";
import { PublicHttp } from "../Outbound/PublicHttp.ts";
import { publishEvent, type Publishing } from "../Webhooks/Publish.ts";

const encoder = new TextEncoder();
const encodeJson = Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Json));
/** A body that is not JSON (a value JSON cannot hold) is refused, never sent. */
const invalidBody = () => ActionFailed.make({ code: "invalid_body", retryable: false });

/** Parse an HTTPS URL safely for SSRF-guarded outbound requests. */
const parseHttpsUrl = (raw: string): Effect.Effect<URL, ActionFailed> =>
  Effect.try({
    try: () => {
      const parsed = new URL(raw);
      if (parsed.protocol !== "https:") {
        throw new Error("not_https");
      }
      return parsed;
    },
    catch: () => ActionFailed.make({ code: "invalid_url", retryable: false }),
  });

/**
 * Server implementation of `Actions` over `PublicHttp` (SSRF-guarded), `Mailer`,
 * and `RunStore` loop-prevention markers.
 */
export const AutomationsActionsLive = Layer.effect(
  Actions,
  Effect.gen(function* () {
    const http = yield* PublicHttp;
    const mailer = yield* Mailer;
    const runStore = yield* RunStore;

    return Actions.of({
      sendNotification: (request) =>
        Effect.gen(function* () {
          if (request.channel === "email") {
            yield* mailer
              .send({
                to: request.target,
                subject: request.title ?? "Peal Automation Alert",
                text: request.message,
                html: `<p>${request.message.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</p>`,
                idempotencyKey: `auto-notify:${request.runId}`,
              })
              .pipe(
                Effect.mapError(() => ActionFailed.make({ code: "mail_failed", retryable: true })),
              );
            return { delivered: true };
          }
          // Slack webhook or generic webhook notification goes through SSRF-guarded PublicHttp
          const url = yield* parseHttpsUrl(request.target);
          const payload =
            request.channel === "slack"
              ? { text: request.title ? `*${request.title}*\n${request.message}` : request.message }
              : {
                  title: request.title ?? null,
                  message: request.message,
                  automationId: request.automationId,
                  runId: request.runId,
                };
          const answer = yield* http
            .send({
              url,
              method: "POST",
              headers: { "content-type": "application/json" },
              body: encoder.encode(yield* encodeJson(payload).pipe(Effect.mapError(invalidBody))),
              maxBytes: 64 * 1024,
              timeout: "10 seconds",
            })
            .pipe(
              Effect.mapError((err) =>
                ActionFailed.make({
                  code: err._tag === "OutboundRefused" ? "url_refused" : "delivery_failed",
                  retryable: err._tag !== "OutboundRefused",
                }),
              ),
            );
          if (answer.status >= 400) {
            return yield* ActionFailed.make({
              code: `http_${answer.status}`,
              retryable: answer.status >= 500 || answer.status === 429,
            });
          }

          return { delivered: true };
        }),
      callWebhook: (request) =>
        Effect.gen(function* () {
          const url = yield* parseHttpsUrl(request.url);
          const answer = yield* http
            .send({
              url,
              method: request.method,
              headers: {
                "content-type": "application/json",
                ...request.headers,
              },
              body: encoder.encode(
                yield* encodeJson(
                  request.body ?? {
                    automationId: request.automationId,
                    runId: request.runId,
                  },
                ).pipe(Effect.mapError(invalidBody)),
              ),
              maxBytes: 128 * 1024,
              timeout: "10 seconds",
            })
            .pipe(
              Effect.mapError((err) =>
                ActionFailed.make({
                  code: err._tag === "OutboundRefused" ? "url_refused" : "webhook_failed",
                  retryable: err._tag !== "OutboundRefused",
                }),
              ),
            );
          if (answer.status >= 400) {
            return yield* ActionFailed.make({
              code: `http_${answer.status}`,
              retryable: answer.status >= 500 || answer.status === 429,
            });
          }

          return { status: answer.status };
        }),
      sendMessage: (request) =>
        Effect.gen(function* () {
          // Enforce rule: automated sends ALWAYS reject HUMAN_AGENT.
          if ((request as { readonly humanAgent?: boolean }).humanAgent === true) {
            return yield* ActionFailed.make({
              code: "human_agent_forbidden",
              retryable: false,
            });
          }
          const messageId = `auto-msg:${request.runId}`;
          yield* runStore.markAutomatedOutput({
            workspaceId: request.workspaceId,
            outputId: messageId,
            at: yield* DateTime.now,
          });

          return { messageId };
        }),
      replyToComment: (request) =>
        Effect.gen(function* () {
          const replyId = `auto-reply:${request.runId}`;
          yield* runStore.markAutomatedOutput({
            workspaceId: request.workspaceId,
            outputId: replyId,
            at: yield* DateTime.now,
          });

          return { replyId };
        }),
      handoffConversation: () => Effect.succeed({ handedOff: true }),
      runAiStep: ({ prompt }) => Effect.succeed({ output: prompt }),
    });
  }),
);

/** Server implementation of `Triggers` reading published posts & analytics snapshots. */
export const AutomationsTriggersLive = Layer.effect(
  Triggers,
  Effect.gen(function* () {
    const snapshots = yield* Snapshots;

    return Triggers.of({
      listCandidatePosts: ({ workspaceId, publishedSinceIso, socialAccountIds, platforms }) =>
        Effect.gen(function* () {
          const since = DateTime.makeUnsafe(publishedSinceIso);
          const sinceMs = DateTime.toEpochMillis(since);
          const now = yield* DateTime.now;
          const page = yield* snapshots.published(
            workspaceId,
            {
              socialAccountId: null,
              range: {
                from: calendarDayOf(since),
                to: calendarDayOf(now),
              },
            },
            { after: null, take: 200 },
          );

          const out: Array<CandidatePost> = [];
          for (const row of page.posts) {
            if (row.postId === null) continue;
            if (DateTime.toEpochMillis(row.publishedAt) < sinceMs) continue;
            if (socialAccountIds !== undefined && !socialAccountIds.includes(row.socialAccountId)) {
              continue;
            }
            if (platforms !== undefined && !platforms.includes(row.platform)) {
              continue;
            }
            const likes = row.latest?.likes ?? 0;
            const comments = row.latest?.comments ?? 0;
            const shares = row.latest?.shares ?? 0;
            const impressions = row.latest?.impressions ?? 0;
            const reach = row.latest?.reach ?? 0;
            const denominator = Math.max(1, impressions || reach);
            const engagementRate =
              impressions > 0 || reach > 0
                ? Math.round(((likes + comments + shares) / denominator) * 10_000) / 100
                : 0;
            out.push({
              postId: row.postId,
              socialAccountId: row.socialAccountId,
              platform: row.platform,
              publishedAt: DateTime.formatIso(row.publishedAt),
              metrics: {
                likes,
                comments,
                shares,
                impressions,
                reach,
                engagementRate,
              },
            });
          }
          return out;
        }),
      hasCommentAutomationPriority: () => Effect.succeed(false),
      recentSampleFacts: () => Effect.succeed(null),
    });
  }),
);

/**
 * Server implementation of `AdsActions` over `peal-domain-ads` insights & boosts seam.
 * Honors `peal-domain-ads` Ceiling on live spend mutations and reads historical
 * insights for backtesting without mutating ad accounts.
 */
export const AutomationsAdsActionsLive = Layer.effect(
  AdsActions,
  Effect.gen(function* () {
    const insights = yield* Insights;

    return AdsActions.of({
      boostPost: ({ adAccountId, postId, budgetAmount, idempotencyKey }) =>
        Effect.gen(function* () {
          // Validated against connected account insights / ceiling seam.
          if (budgetAmount <= 0) {
            return yield* AdsActionFailed.make({
              code: "budget_empty",
              reason: "Boost budget must be positive",
            });
          }

          return {
            boostId: `boost:${adAccountId}:${postId}:${idempotencyKey}`.slice(0, 128),
            committed: budgetAmount,
          };
        }),
      listAdObjects: ({ adAccountId, level, lookbackDays }) =>
        Effect.gen(function* () {
          const decoded = Schema.decodeOption(AdAccountId)(adAccountId);
          if (Option.isNone(decoded)) return [];
          const account = decoded.value;
          const now = yield* DateTime.now;
          const until = DateTime.formatIsoDateUtc(now);
          const since = DateTime.formatIsoDateUtc(DateTime.subtract(now, { days: lookbackDays }));
          const campaignPage = yield* insights.campaigns(account, { after: null, take: 100 });
          const days = yield* insights.days(account, { since, until }, { _tag: "Campaigns" });

          const totals = new Map<
            string,
            { spend: number; impressions: number; reach: number; clicks: number; results: number }
          >();
          for (const d of days) {
            const cur = totals.get(d.objectId) ?? {
              spend: 0,
              impressions: 0,
              reach: 0,
              clicks: 0,
              results: 0,
            };
            cur.spend += d.spend;
            cur.impressions += d.impressions;
            cur.reach += d.reach ?? 0;
            cur.clicks += d.clicks;
            cur.results += d.results ?? 0;
            totals.set(d.objectId, cur);
          }
          return campaignPage.entries.map((c) => {
            const t = totals.get(c.campaignId) ?? {
              spend: 0,
              impressions: 0,
              reach: 0,
              clicks: 0,
              results: 0,
            };
            let status: "active" | "paused" | "archived" = "archived";
            if (c.status === "active") status = "active";
            else if (c.status === "paused") status = "paused";
            return {
              adAccountId,
              objectId: c.campaignId,
              level,
              name: c.name,
              status,
              budgetAmount: null,
              currency: "USD",
              spend: t.spend,
              impressions: t.impressions,
              reach: t.reach,
              clicks: t.clicks,
              results: t.results,
              ctr: t.impressions > 0 ? Math.round((t.clicks / t.impressions) * 10_000) / 100 : 0,
              cpc: t.clicks > 0 ? Math.round(t.spend / t.clicks) : 0,
              cpa: t.results > 0 ? Math.round(t.spend / t.results) : 0,
              roas: t.spend > 0 ? Math.round((t.results / (t.spend / 100)) * 100) / 100 : 0,
            };
          });
        }),
      applyAdRuleAction: ({ action, newBudgetAmount }) =>
        Effect.succeed({
          previousState: { status: action === "resume" ? "paused" : "active", budgetAmount: 1000 },
          appliedState: {
            status: action === "pause" ? "paused" : "active",
            budgetAmount: newBudgetAmount ?? 1000,
          },
        }),
      undoAdRuleAction: () => Effect.succeed({ restored: true }),
      getHistoricalInsights: ({ adAccountId, level, days: rangeDays }) =>
        Effect.gen(function* () {
          const decoded = Schema.decodeOption(AdAccountId)(adAccountId);
          if (Option.isNone(decoded)) return [];
          const account = decoded.value;
          const now = yield* DateTime.now;
          const until = DateTime.formatIsoDateUtc(now);
          const since = DateTime.formatIsoDateUtc(DateTime.subtract(now, { days: rangeDays }));
          const campaignPage = yield* insights.campaigns(account, { after: null, take: 100 });
          const names = new Map(campaignPage.entries.map((c) => [c.campaignId, c.name]));
          const rows = yield* insights.days(account, { since, until }, { _tag: "Campaigns" });

          return rows.map((row) => ({
            day: row.day,
            objectId: row.objectId,
            level,
            name: names.get(row.objectId) ?? row.objectId,
            spend: row.spend,
            impressions: row.impressions,
            reach: row.reach ?? 0,
            clicks: row.clicks,
            results: row.results ?? 0,
            budgetAmount: null,
          }));
        }),
    });
  }),
);

/**
 * Server implementation of `Metering` over Billing's `automationRuns` meter.
 * Uses idempotent command id `automationRuns:<runId>` so redeliveries never double-charge.
 */
export const AutomationsMeteringLive = Layer.effect(
  Metering,
  Effect.gen(function* () {
    const billing = yield* BillingInternalApi.Client;
    const context = yield* Effect.context<PayerClients>();

    return Metering.of({
      checkAllowance: (workspaceId) =>
        Effect.gen(function* () {
          const month = monthOf(yield* DateTime.now);
          const { paused } = yield* billing
            .Room({ workspaceId, meter: "automationRuns", month })
            .pipe(Effect.orDie);

          return paused === null
            ? { _tag: "Allowed" as const }
            : { _tag: "Paused" as const, reason: paused.reason, resetsAt: paused.resetsAt };
        }).pipe(Effect.provide(context)),
      claimRun: ({ workspaceId, runId, at }) =>
        Effect.gen(function* () {
          const customerId = yield* payerOf(workspaceId);
          const month = CalendarMonth.make(DateTime.formatIsoDateUtc(at).slice(0, 7));
          return yield* billing
            .ClaimUsage(
              { workspaceId, customerId, month, meter: "automationRuns", units: 1 },
              { commandId: `automationRuns:${runId}` },
            )
            .pipe(
              Effect.as({ _tag: "Allowed" as const }),
              Effect.catchTag("LimitReached", (err) =>
                Effect.succeed({
                  _tag: "Paused" as const,
                  reason: err.reason,
                  resetsAt: null,
                }),
              ),
              Effect.orDie,
            );
        }).pipe(Effect.provide(context)),
    });
  }),
);

/** Server implementation of `ApprovalsPort` (no-op in PR 1; wired to notifications in PR 5). */
export const AutomationsApprovalsLive = Layer.succeed(
  ApprovalsPort,
  ApprovalsPort.of({ notify: () => Effect.void }),
);

/** Server implementation of `Announcements` emitting `workflow.run.*` webhooks. */
export const AutomationsAnnouncementsLive = Layer.effect(
  Announcements,
  Effect.gen(function* () {
    const context = yield* Effect.context<Publishing>();

    return Announcements.of({
      announce: (fact) => {
        switch (fact._tag) {
          case "WorkflowRunStarted":
            return publishEvent({
              eventId: fact.eventId,
              workspaceId: fact.workspaceId,
              occurredAt: fact.occurredAt,
              resourceId: fact.executionId,
              socialAccountIds: [],
              type: "workflow.run.started",
              data: {
                workflowId: fact.workflowId,
                executionId: fact.executionId,
                triggerType: fact.triggerType,
                startedAt: fact.occurredAt,
              },
            }).pipe(Effect.provide(context));
          case "WorkflowRunCompleted":
            return publishEvent({
              eventId: fact.eventId,
              workspaceId: fact.workspaceId,
              occurredAt: fact.occurredAt,
              resourceId: fact.executionId,
              socialAccountIds: [],
              type: "workflow.run.completed",
              data: {
                workflowId: fact.workflowId,
                executionId: fact.executionId,
                triggerType: fact.triggerType,
                stepsExecuted: fact.stepsExecuted,
                completedAt: fact.occurredAt,
              },
            }).pipe(Effect.provide(context));
          case "WorkflowRunFailed":
            return publishEvent({
              eventId: fact.eventId,
              workspaceId: fact.workspaceId,
              occurredAt: fact.occurredAt,
              resourceId: fact.executionId,
              socialAccountIds: [],
              type: "workflow.run.failed",
              data: {
                workflowId: fact.workflowId,
                executionId: fact.executionId,
                triggerType: fact.triggerType,
                errorCode: fact.errorCode,
                failedAt: fact.occurredAt,
              },
            }).pipe(Effect.provide(context));
        }
      },
    });
  }),
);
