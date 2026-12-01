import type * as Domain from "@alchemy.run/domain";
import { Erasure } from "peal-domain-access/Erasure/Erasure.external";
import type { Outcome, PersonStep, WorkspaceStep } from "peal-domain-access/Erasure/Step";
import { AccountIndex as AdAccountIndex } from "peal-domain-ads/AdAccount/AccountIndex";
import { BoostIndex } from "peal-domain-ads/Boost/BoostIndex";
import { Insights } from "peal-domain-ads/Reads/Insights";
import { InternalApi as AnalyticsInternalApi } from "peal-domain-analytics/InternalApi.api";
import { ProviderId } from "peal-domain-assistant/Provider/Catalogue";
import { EntryIndex } from "peal-domain-audit-logs/EntryIndex";
import { ArticleIndex } from "peal-domain-blogs/Article/ArticleIndex";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { ContractRequestId } from "peal-domain-billing/Contract/ContractRequest.id";
import { InternalApi as BlogsInternalApi } from "peal-domain-blogs/InternalApi.api";
import { InternalApi as InboxInternalApi } from "peal-domain-inbox/InternalApi.api";
import { Identifiers, Identity, Payments, accountSubject, identitySubject } from "peal-domain-legal/Hold/Identification";
import { InternalApi as LegalInternalApi } from "peal-domain-legal/InternalApi.api";
import { InternalApi as MediaInternalApi } from "peal-domain-media/InternalApi.api";
import { InternalApi as NotificationsInternalApi } from "peal-domain-notifications/InternalApi.api";
import { InternalApi as PublishingInternalApi } from "peal-domain-publishing/InternalApi.api";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import type { UserId } from "peal-domain-shared/User.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as WebhooksInternalApi } from "peal-domain-webhooks/InternalApi.api";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ConnectionTokens } from "../Ads/ConnectionTokens.ts";
import { BoostsMayRun, eraseWorkspace as eraseAds } from "../Ads/Erasure.ts";
import { eraseWorkspace as eraseAnalytics } from "../Analytics/Reactions.ts";
import { KeyRows } from "../Assistant/ProviderKeys.ts";
import { AuthHandle } from "../Auth/AuthHandle.ts";
import { eraseArticles } from "../Blogs/Cleanup.ts";
import { legalRetention } from "../Legal/Journaling.ts";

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
 *   `ErasureStatus` reads erased (each post once no call is in flight);
 * - blogs: `EraseArticle` on each article (`erase:<article>`), `wait`
 *   while one's call to its site is under way; the article's history is
 *   then dropped by its own policy;
 * - ads: the stores and the connections' tokens, `wait` while a boost may
 *   still spend;
 * - inbox, webhooks, media (`EraseFolder`: the bucket's folder, then the
 *   files' histories), analytics, notifications: their `EraseWorkspace`
 *   (or `EraseWebhooks`, `EraseFolder`), each `erase:<workspace>`;
 * - social accounts: `RemoveAccount` on each account it holds
 *   (`erase:<account>`): the store deletes and revokes its tokens, and the
 *   account is forgotten at once;
 * - assistant: the workspace's own providers' sealed keys;
 * - billing: `ReleaseSender` on each form request tied to the workspace's
 *   contract (`release:<request>`), so its sender is forgotten five years
 *   on, as the registry's `contracts` period says;
 * - agent, audit logs, short links: nothing yet (see the report).
 *
 * The legal hold reads the person's name and address from Better Auth and
 * sends them to be sealed under the hold's own keys, and their sign-ins;
 * the closing deletes the account, its sessions and its sign-ins there.
 */
export const erasureCalls = Effect.gen(function* () {
    const publishing = yield* PublishingInternalApi.Client;
    const inbox = yield* InboxInternalApi.Client;
    const webhooks = yield* WebhooksInternalApi.Client;
    const media = yield* MediaInternalApi.Client;
    const notifications = yield* NotificationsInternalApi.Client;
    const socialAccounts = yield* SocialAccountsInternalApi.Client;
    const legal = yield* LegalInternalApi.Client;
    const billing = yield* BillingInternalApi.Client;
    const keyRows = yield* KeyRows;
    const entries = yield* EntryIndex;
    const handle = yield* AuthHandle;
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
    >();

    /** Better Auth's internal adapter, for what sign-in holds of a person. */
    const adapter = Effect.gen(function* () {
      const auth = yield* handle.auth;
      const instance = yield* auth.auth;
      const better = yield* Effect.promise(() => instance.$context);
      return better.internalAdapter;
    }).pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);

    const eraseStep = Effect.fn("Erasure.erase")(function* (step: WorkspaceStep, workspaceId: WorkspaceId) {
      const id = `erase:${workspaceId}`;
      switch (step) {
        case "publishing": {
          yield* publishing.EraseWorkspace({ workspaceId }, { commandId: id }).pipe(Effect.orDie);
          const status = yield* publishing.ErasureStatus.get(workspaceId, { atLeast: [] }).pipe(Effect.orDie);
          return status?.status === "erased" ? done : wait;
        }
        case "blogs":
          return (yield* eraseArticles(workspaceId)).length === 0 ? done : wait;
        case "ads":
          return yield* eraseAds(workspaceId).pipe(
            Effect.as(done),
            Effect.catchIf((error): error is BoostsMayRun => error instanceof BoostsMayRun, () => Effect.succeed(wait)),
          );
        case "inbox":
          yield* inbox.EraseWorkspace({ workspaceId }, { commandId: id }).pipe(Effect.orDie);
          return done;
        case "webhooks":
          yield* webhooks.EraseWebhooks({ workspaceId }, { commandId: id }).pipe(Effect.orDie);
          return done;
        case "socialAccounts": {
          const held = yield* socialAccounts.Holdings.get(workspaceId, { atLeast: [] }).pipe(Effect.orDie);
          for (const accountId of held?.accounts ?? []) {
            yield* socialAccounts
              .RemoveAccount({ accountId, cause: "workspaceErased" }, { commandId: `erase:${accountId}` })
              .pipe(Effect.orDie);
          }
          return done;
        }
        case "media":
          yield* media.EraseFolder({ workspaceId }, { commandId: id }).pipe(Effect.orDie);
          return done;
        case "analytics":
          yield* eraseAnalytics(workspaceId);
          return done;
        case "notifications":
          yield* notifications.EraseWorkspace({ workspaceId }, { commandId: id }).pipe(Effect.orDie);
          return done;
        case "assistant":
          yield* Effect.forEach(ProviderId.literals, (provider) => keyRows.remove(workspaceId, provider), { discard: true });
          return done;
        case "auditLogs":
          yield* entries.removeWorkspace(workspaceId);
          return done;
        case "billing": {
          const tied = yield* billing.TiedSenders.get(workspaceId, { atLeast: [] }).pipe(Effect.orDie);
          for (const requestId of tied?.requestIds ?? []) {
            yield* billing
              .ReleaseSender({ requestId: ContractRequestId.make(requestId), customerId: workspaceId }, { commandId: `release:${requestId}` })
              .pipe(Effect.orDie);
          }
          return done;
        }
        case "agent":
        case "shortLinks":
          return done;
      }
    });

    const forgetStep = Effect.fn("Erasure.forget")(function* (step: PersonStep, userId: UserId) {
      switch (step) {
        case "notifications":
          yield* notifications.ForgetPerson({ userId }, { commandId: `forget:${userId}` }).pipe(Effect.orDie);
          return done;
        case "publishing":
        case "blogs":
        case "ads":
        case "inbox":
        case "agent":
        case "auditLogs":
          return done;
      }
    });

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
        .pipe(Effect.orDie);
    });

    const close = Effect.fn("Erasure.close")(function* (userId: UserId) {
      const internal = yield* adapter;
      yield* Effect.promise(() => internal.deleteUserSessions(userId));
      yield* Effect.promise(() => internal.deleteAccounts(userId));
      yield* Effect.promise(() => internal.deleteUser(userId));
    });

    return {
      erase: (args: { readonly step: WorkspaceStep; readonly workspaceId: WorkspaceId }) =>
        eraseStep(args.step, args.workspaceId).pipe(Effect.provide(context)),
      forget: (args: { readonly step: PersonStep; readonly userId: UserId; readonly workspaceIds: ReadonlyArray<WorkspaceId> }) =>
        forgetStep(args.step, args.userId).pipe(Effect.provide(context)),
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
  const Slot = Context.Service<{ readonly impl: Deferred.Deferred<Calls> }>("Peal/Access/ErasureSlot");
  const slot = Layer.effect(Slot, Effect.map(Deferred.make<Calls>(), (impl) => ({ impl })));
  const layer = Erasure.toLayer(
    Effect.map(Slot, ({ impl }) => ({
      erase: (args: Parameters<Calls["erase"]>[0]) => Deferred.await(impl).pipe(Effect.flatMap((calls) => calls.erase(args))),
      forget: (args: Parameters<Calls["forget"]>[0]) => Deferred.await(impl).pipe(Effect.flatMap((calls) => calls.forget(args))),
      hold: (args: Parameters<Calls["hold"]>[0]) => Deferred.await(impl).pipe(Effect.flatMap((calls) => calls.hold(args))),
      close: (args: Parameters<Calls["close"]>[0]) => Deferred.await(impl).pipe(Effect.flatMap((calls) => calls.close(args))),
    })),
  ).pipe(Layer.provide(slot));
  /** Hands the slot the calls, built over what `erasureCalls` reads (every model's clients). */
  const fill = Layer.effectDiscard(
    Effect.gen(function* () {
      const { impl } = yield* Slot;
      yield* Deferred.succeed(impl, yield* erasureCalls);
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
