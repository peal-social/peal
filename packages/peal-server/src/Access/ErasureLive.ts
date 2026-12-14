import type * as Domain from "@alchemy.run/domain";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { Erasure } from "peal-domain-access/Erasure/Erasure.external";
import type { Outcome, PersonStep, WorkspaceStep } from "peal-domain-access/Erasure/Step";
import { AccountIndex as AdAccountIndex } from "peal-domain-ads/AdAccount/AccountIndex";
import { BoostIndex } from "peal-domain-ads/Boost/BoostIndex";
import { Insights } from "peal-domain-ads/Reads/Insights";
import { ConversationId } from "peal-domain-agent/Conversation/Conversation.id";
import { deskId } from "peal-domain-agent/Desk.id";
import { InternalApi as AgentInternalApi } from "peal-domain-agent/InternalApi.api";
import { InternalApi as AnalyticsInternalApi } from "peal-domain-analytics/InternalApi.api";
import { ProviderId } from "peal-domain-assistant/Provider/Catalogue";
import { EntryIndex } from "peal-domain-audit-logs/EntryIndex";
import { InternalApi as AutomationsInternalApi } from "peal-domain-automations/InternalApi.api";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { ArticleIndex } from "peal-domain-blogs/Article/ArticleIndex";
import { InternalApi as BlogsInternalApi } from "peal-domain-blogs/InternalApi.api";
import { InternalApi as InboxInternalApi } from "peal-domain-inbox/InternalApi.api";
import {
  Identifiers,
  Identity,
  Payments,
  accountSubject,
  identitySubject,
} from "peal-domain-legal/Hold/Identification";
import { InternalApi as LegalInternalApi } from "peal-domain-legal/InternalApi.api";
import { InternalApi as MediaInternalApi } from "peal-domain-media/InternalApi.api";
import { InternalApi as NotificationsInternalApi } from "peal-domain-notifications/InternalApi.api";
import { InternalApi as PublishingInternalApi } from "peal-domain-publishing/InternalApi.api";
import { UserId } from "peal-domain-shared/User.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { InternalApi as WebhooksInternalApi } from "peal-domain-webhooks/InternalApi.api";
import { ConnectionTokens } from "../Ads/ConnectionTokens.ts";
import { BoostsMayRun, eraseWorkspace as eraseAds } from "../Ads/Erasure.ts";
import { eraseWorkspace as eraseAnalytics } from "../Analytics/Reactions.ts";
import { KeyRows } from "../Assistant/ProviderKeys.ts";
import { AuthHandle } from "../Auth/AuthHandle.ts";
import { ApiKeySecretRows } from "../Auth/KeySecrets.ts";
import { eraseWorkspace as eraseBilling } from "../Billing/Erasure.ts";
import { eraseArticles } from "../Blogs/Cleanup.ts";
import { legalRetention } from "../Legal/Journaling.ts";
import { ProductAnalytics } from "../ProductAnalytics/ProductAnalytics.ts";
import { billingAccountSubject, workspaceSubject } from "../ProductAnalytics/ProductEvent.ts";
import { IdempotencyKeys } from "../Public/Idempotency.ts";

const done: Outcome = "done";
const wait: Outcome = "wait";

/**
 * Access's `Erasure`, over every model's in-process internal client and the
 * stores the server keeps for them, and Better Auth for sign-in. Each
 * command is named after the workspace or the person, so a step the run
 * makes again acts once.
 *
 * What a workspace's erasure reaches, in its order:
 *
 * - publishing: `EraseWorkspace` (`erase:<workspace>`), `done` once its
 *   `ErasureStatus` reads erased (its feeds, rules and saved things, then
 *   each post once no call is in flight);
 * - blogs: `EraseArticle` on each article (`erase:<article>`), `wait`
 *   while one's call to its site is under way; the article's history is
 *   then dropped by its own policy;
 * - ads: the stores and the connections' tokens, `wait` while a boost may
 *   still spend;
 * - inbox, webhooks, media (`EraseFolder`: the bucket's folder, then the
 *   files' histories), analytics (plus `ProductAnalytics.forget` for the
 *   workspace and its service identity), notifications: their
 *   `EraseWorkspace` (or `EraseWebhooks`, `EraseFolder`), each
 *   `erase:<workspace>`;
 * - social accounts: `RemoveAccount` on each account it holds
 *   (`erase:<account>`): the store deletes and revokes its tokens, and the
 *   account is forgotten at once;
 * - assistant: the workspace's own providers' sealed keys;
 * - billing: `eraseWorkspace` (`../Billing/Erasure.ts`): `ReleaseSender` on
 *   each form request tied to the workspace's contract (`release:<request>`),
 *   so its sender is forgotten five years on, as the registry's `contracts`
 *   period says, then `CloseCustomer` (`erase:<workspace>`), which ends
 *   every subscription the payment provider still bills;
 * - agent: `EraseConversation` on each conversation (`erase:<conversation>`),
 *   `EraseShelf` on each person's own skills (`erase:<desk>`) and
 *   `EraseCatalogue` on the workspace's (`erase:<workspace>`), from its
 *   `Desks`; each is then removed by the agent's own policies;
 * - audit logs: the workspace's entries; short links: nothing yet (see the report);
 * - idempotency: the public API's records of the workspace's requests,
 *   with the answers they keep (`Public/Idempotency.ts`).
 *
 * What a closing account's forgetting reaches, in the workspaces it
 * leaves: notifications (`ForgetPerson`), and the agent: the person's
 * conversations and own skills there, and their name on the workspace's
 * skills (`ForgetAuthor`).
 *
 * The legal hold reads the person's name and address from Better Auth and
 * sends them to be sealed under the hold's own keys, and their sign-ins;
 * the closing deletes the account, its sessions and its sign-ins there,
 * and forgets the person in product analytics (`ProductAnalytics.forget`).
 */
export const erasureCalls = Effect.gen(function* () {
  const publishing = yield* PublishingInternalApi.Client;
  const inbox = yield* InboxInternalApi.Client;
  const webhooks = yield* WebhooksInternalApi.Client;
  const media = yield* MediaInternalApi.Client;
  const notifications = yield* NotificationsInternalApi.Client;
  const socialAccounts = yield* SocialAccountsInternalApi.Client;
  const legal = yield* LegalInternalApi.Client;
  const agent = yield* AgentInternalApi.Client;
  const automations = yield* AutomationsInternalApi.Client;
  const keyRows = yield* KeyRows;
  const apiKeySecretRows = yield* ApiKeySecretRows;
  const entries = yield* EntryIndex;
  const idempotencyKeys = yield* IdempotencyKeys;
  const handle = yield* AuthHandle;
  const productAnalytics = yield* ProductAnalytics;
  const context = yield* Effect.context<
    | ArticleIndex
    | Domain.Api.ClientKey<"blogs-internal">
    | typeof BlogsInternalApi.Client.Identifier
    | Domain.Api.ClientKey<"analytics-internal">
    | typeof AnalyticsInternalApi.Client.Identifier
    | AdAccountIndex
    | BoostIndex
    | Insights
    | ConnectionTokens
    | Domain.Api.ClientKey<"publishing-internal">
    | Domain.Api.ClientKey<"inbox-internal">
    | Domain.Api.ClientKey<"webhooks-internal">
    | Domain.Api.ClientKey<"media-internal">
    | Domain.Api.ClientKey<"notifications-internal">
    | Domain.Api.ClientKey<"social-accounts-internal">
    | Domain.Api.ClientKey<"legal-internal">
    | Domain.Api.ClientKey<"agent-internal">
    | Domain.Api.ClientKey<"automations-internal">
    | Domain.Api.ClientKey<"billing-internal">
    | typeof BillingInternalApi.Client.Identifier
  >();

  /** Better Auth's internal adapter, for what sign-in holds of a person. */
  const adapter = Effect.gen(function* () {
    const auth = yield* handle.auth;
    const instance = yield* auth.auth;
    const better = yield* Effect.promise(() => instance.$context);

    return better.internalAdapter;
  }).pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);

  /**
   * Forgets `distinctIds` in product analytics (purging the local queue and
   * requesting deletion at PostHog). Idempotent: a provider failure is logged
   * with ids and error tag only so erasure of the rest of the workspace or
   * account is never blocked by an analytics outage.
   */
  const forgetAnalytics = (distinctIds: ReadonlyArray<string>) =>
    productAnalytics.forget(distinctIds).pipe(
      Effect.asVoid,
      Effect.catchTag("ProductAnalyticsErasureFailed", (error) =>
        Effect.logWarning(
          "Product analytics did not confirm erasure; persons may need manual deletion at PostHog",
        ).pipe(
          Effect.annotateLogs({
            distinctIds: distinctIds.join(","),
            "event.name": "peal.erasure.analytics_failed",
            "peal.product_analytics.error": Predicate.hasProperty(error.cause, "_tag")
              ? String(error.cause._tag)
              : "unknown",
          }),
        ),
      ),
    );

  const eraseStep = (step: WorkspaceStep, workspaceId: WorkspaceId) => {
    const id = `erase:${workspaceId}`;
    return Match.value(step).pipe(
      Match.literalsExhaustive({
        automations: () =>
          automations
            .EraseWorkspace({ workspaceId }, { commandId: id })
            .pipe(Effect.orDie, Effect.as(done)),
        publishing: () =>
          Effect.gen(function* () {
            yield* publishing.EraseWorkspace({ workspaceId }, { commandId: id });
            // The publishing erasure saga finishes in a couple of seconds when no
            // post is in flight; poll briefly before yielding to the 1-minute durable wait.
            const status = yield* publishing.ErasureStatus.get(workspaceId, { atLeast: [] }).pipe(
              Effect.repeat({
                schedule: Schedule.spaced("50 millis"),
                until: (read) => read?.status === "erased",
                times: 120,
              }),
            );

            return status?.status === "erased" ? done : wait;
          }).pipe(Effect.orDie),
        blogs: () =>
          eraseArticles(workspaceId).pipe(
            Effect.map((remaining) => (remaining.length === 0 ? done : wait)),
          ),
        ads: () =>
          eraseAds(workspaceId).pipe(
            Effect.as(done),
            Effect.catchIf(
              (error): error is BoostsMayRun => Schema.is(BoostsMayRun)(error),
              () => Effect.succeed(wait),
            ),
          ),
        inbox: () =>
          inbox
            .EraseWorkspace({ workspaceId }, { commandId: id })
            .pipe(Effect.orDie, Effect.as(done)),
        webhooks: () =>
          webhooks
            .EraseWebhooks({ workspaceId }, { commandId: id })
            .pipe(Effect.orDie, Effect.as(done)),
        socialAccounts: () =>
          Effect.gen(function* () {
            const held = yield* socialAccounts.Holdings.get(workspaceId, { atLeast: [] });
            for (const accountId of held?.accounts ?? []) {
              yield* socialAccounts.RemoveAccount(
                { accountId, cause: "workspaceErased" },
                { commandId: `erase:${accountId}` },
              );
            }

            return done;
          }).pipe(Effect.orDie),
        media: () =>
          media.EraseFolder({ workspaceId }, { commandId: id }).pipe(Effect.orDie, Effect.as(done)),
        analytics: () =>
          eraseAnalytics(workspaceId).pipe(
            Effect.flatMap(() =>
              forgetAnalytics([
                workspaceId,
                workspaceSubject(workspaceId),
                billingAccountSubject(workspaceId),
              ]),
            ),
            Effect.as(done),
          ),
        notifications: () =>
          notifications
            .EraseWorkspace({ workspaceId }, { commandId: id })
            .pipe(Effect.orDie, Effect.as(done)),
        assistant: () =>
          Effect.forEach(ProviderId.literals, (provider) => keyRows.remove(workspaceId, provider), {
            concurrency: 1,
            discard: true,
          }).pipe(Effect.as(done)),
        auditLogs: () => entries.removeWorkspace(workspaceId).pipe(Effect.as(done)),
        billing: () =>
          // The senders let go, and the customer closed: what the payment provider still bills ends.
          eraseBilling(workspaceId).pipe(Effect.as(done)),
        agent: () =>
          Effect.gen(function* () {
            // Each conversation and each person's own skills, then the workspace's skills.
            const desks = yield* agent.Desks.get(workspaceId, { atLeast: [] });
            for (const conversationId of Object.keys(desks?.conversations ?? {})) {
              yield* agent.EraseConversation(
                { conversationId: ConversationId.make(conversationId) },
                { commandId: `erase:${conversationId}` },
              );
            }
            for (const userId of Object.keys(desks?.shelves ?? {})) {
              const desk = deskId(workspaceId, UserId.make(userId));
              yield* agent.EraseShelf({ deskId: desk }, { commandId: `erase:${desk}` });
            }
            yield* agent.EraseCatalogue({ workspaceId }, { commandId: id });

            return done;
          }).pipe(Effect.orDie),
        shortLinks: () => Effect.succeed(done),
        idempotency: () =>
          Effect.all(
            [
              idempotencyKeys.removeWorkspace(workspaceId),
              apiKeySecretRows.removeWorkspace(workspaceId),
            ],
            { concurrency: 1 },
          ).pipe(Effect.as(done)),
      }),
      Effect.withSpan("Erasure.erase"),
    );
  };

  const forgetStep = (step: PersonStep, userId: UserId, workspaceIds: ReadonlyArray<WorkspaceId>) =>
    Match.value(step).pipe(
      Match.literalsExhaustive({
        agent: () =>
          Effect.gen(function* () {
            // In each workspace they left: their conversations and their own skills go, their name leaves the workspace's skills.
            for (const workspaceId of workspaceIds) {
              const desks = yield* agent.Desks.get(workspaceId, { atLeast: [] });
              for (const [conversationId, owner] of Object.entries(desks?.conversations ?? {})) {
                if (owner !== userId) continue;
                yield* agent.EraseConversation(
                  { conversationId: ConversationId.make(conversationId) },
                  { commandId: `erase:${conversationId}` },
                );
              }
              const desk = deskId(workspaceId, userId);
              yield* agent.EraseShelf({ deskId: desk }, { commandId: `forget:${desk}` });
              yield* agent.ForgetAuthor(
                { workspaceId, userId },
                { commandId: `forget:${workspaceId}:${userId}` },
              );
            }

            return done;
          }),
        notifications: () =>
          notifications
            .ForgetPerson({ userId }, { commandId: `forget:${userId}` })
            .pipe(Effect.as(done)),
        publishing: () => Effect.succeed(done),
        blogs: () => Effect.succeed(done),
        ads: () => Effect.succeed(done),
        inbox: () => Effect.succeed(done),
        auditLogs: () => Effect.succeed(done),
      }),
      Effect.withSpan("Erasure.forget"),
      Effect.orDie,
    );

  const hold = Effect.fn("Erasure.hold")(function* (userId: UserId) {
    if (!(yield* legalRetention.pipe(Effect.orDie))) return;
    const internal = yield* adapter;
    const user = yield* Effect.promise(() => internal.findUserById(userId));
    if (user === null) return;
    const signIns = yield* Effect.promise(() => internal.findAccounts(userId));
    yield* legal
      .PlaceHold(
        {
          userId,
          closedAt: yield* DateTime.now,
          identity: Identity.plain(identitySubject(userId), { name: user.name, email: user.email }),
          identifiers: Identifiers.plain(
            accountSubject(userId),
            signIns.map((each) => ({ provider: each.providerId, accountId: each.accountId })),
          ),
          payments: Payments.plain(accountSubject(userId), []),
        },
        { commandId: `hold:${userId}` },
      )
      .pipe(
        // A closure run twice: the first placed the hold, closed at its own instant, which stands.
        Effect.catchTag("CommandIdReused", () => Effect.void),
        Effect.orDie,
      );
  });

  const close = Effect.fn("Erasure.close")(function* (userId: UserId) {
    const internal = yield* adapter;
    yield* Effect.promise(() => internal.deleteUserSessions(userId));
    yield* Effect.promise(() => internal.deleteAccounts(userId));
    yield* Effect.promise(() => internal.deleteUser(userId));
    yield* forgetAnalytics([userId]);
  });

  return {
    erase: (args: { readonly step: WorkspaceStep; readonly workspaceId: WorkspaceId }) =>
      eraseStep(args.step, args.workspaceId).pipe(Effect.provide(context)),
    forget: (args: {
      readonly step: PersonStep;
      readonly userId: UserId;
      readonly workspaceIds: ReadonlyArray<WorkspaceId>;
    }) => forgetStep(args.step, args.userId, args.workspaceIds).pipe(Effect.provide(context)),
    hold: (args: { readonly userId: UserId }) => hold(args.userId).pipe(Effect.provide(context)),
    close: (args: { readonly userId: UserId }) => close(args.userId).pipe(Effect.asVoid),
  };
});

/** The calls as access's `Erasure`. */
export const ErasureLive = Erasure.toLayer(erasureCalls);

type Calls = Effect.Success<typeof erasureCalls>;

/**
 * Access is hosted first, and its erasures reach every model hosted after
 * it: `layer` gives the access model its `Erasure` at once, and each call
 * waits until `fill`, built once every model is up, hands it
 * {@link ErasureLive}. An erasure runs from a policy, after its commit, so
 * the wait holds no command. Call it once per build.
 */
export const erasureSlot = () => {
  class Slot extends Context.Service<
    Slot,
    {
      readonly impl: Deferred.Deferred<Calls>;
    }
  >()("Peal/Access/ErasureSlot") {}
  const slot = Layer.effect(
    Slot,
    Effect.map(Deferred.make<Calls>(), (impl) => ({ impl })),
  );
  const layer = Erasure.toLayer(
    Effect.map(Slot, ({ impl }) => ({
      erase: (args: Parameters<Calls["erase"]>[0]) =>
        Deferred.await(impl).pipe(Effect.flatMap((calls) => calls.erase(args))),
      forget: (args: Parameters<Calls["forget"]>[0]) =>
        Deferred.await(impl).pipe(Effect.flatMap((calls) => calls.forget(args))),
      hold: (args: Parameters<Calls["hold"]>[0]) =>
        Deferred.await(impl).pipe(Effect.flatMap((calls) => calls.hold(args))),
      close: (args: Parameters<Calls["close"]>[0]) =>
        Deferred.await(impl).pipe(Effect.flatMap((calls) => calls.close(args))),
    })),
  ).pipe(Layer.provide(slot));
  /** Hands the slot the calls, built over what `erasureCalls` reads (every model's clients). */
  const fill = Layer.effectDiscard(
    Effect.gen(function* () {
      const { impl } = yield* Slot;
      const calls = yield* erasureCalls;
      yield* Deferred.succeed(impl, calls);
    }),
  ).pipe(Layer.provide(slot));
  return { layer, fill };
};

/** An `Erasure` for a host that erases nothing (a test of something else): every call dies, saying so. */
export const NoErasure = Erasure.toLayer(
  Effect.succeed({
    erase: () => Effect.die(new Error("No erasure on this host")),
    forget: () => Effect.die(new Error("No erasure on this host")),
    hold: () => Effect.die(new Error("No erasure on this host")),
    close: () => Effect.die(new Error("No erasure on this host")),
  }),
);
