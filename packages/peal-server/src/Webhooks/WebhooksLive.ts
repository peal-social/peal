import * as Layer from "effect/Layer";
import { grants as webhooksGrants } from "peal-domain-webhooks/Grants";
import { InternalApi } from "peal-domain-webhooks/InternalApi.api";
import { MemberApi } from "peal-domain-webhooks/MemberApi.api";
import { StaffApi } from "peal-domain-webhooks/StaffApi.api";
import { Webhooks, WebhooksHandlers } from "peal-domain-webhooks/Webhooks.model";
import { ReachableLive } from "./ReachableLive.ts";
import { ReceiversLive } from "./ReceiversLive.ts";
import { SecretsLive } from "./SecretsLive.ts";
import { SendBudgetLive } from "./SendBudgetLive.ts";
import { WebhookVaultLive } from "./WebhookVault.ts";

/** The webhooks model, with its handlers. */
export const webhooksModel = Webhooks.layer(WebhooksHandlers);

/**
 * The webhooks model's Apis: `webhooks` (members, their keys and agents:
 * served with the member Apis, its commands audited), `webhooks-staff`
 * (served with the staff routes) and `webhooks-internal` (in process only:
 * every model's webhook policy sends `PublishEvent`, the workspace's
 * erasure `EraseWebhooks`, and the vault's settling `ReadHoldings`,
 * `Issue.ts`).
 */
export const webhooksApis = { member: MemberApi, staff: StaffApi, internal: InternalApi } as const;

/** What each role holds of `webhooks:read` and `webhooks:manage`, for the server's role table. */
export const grants = webhooksGrants;

/**
 * The webhooks model, hosted: over `member` (the `Session` and `Audited`
 * middlewares, as every member-facing model has them), `shared` (the
 * platform, the webhooks stores (`WebhooksStores`) and the social
 * accounts' `TokenCipher`, whose keyring seals the endpoints' secrets),
 * and `outbound`, the guarded public HTTP client and its guard
 * (`PublicHttpLive`, which the feed reader shares). The host gives the
 * model its `Reachable` and `SendBudget` middlewares, its `Receivers` and
 * `Secrets`, and gives out the `WebhookVault`, which the routes that
 * create an endpoint or rotate its secret need (`Issue.ts`).
 */
export const hostWebhooks = <M, EM, RM, H, EH, RH, O, EO, RO>(
  member: Layer.Layer<M, EM, RM>,
  shared: Layer.Layer<H, EH, RH>,
  outbound: Layer.Layer<O, EO, RO>,
) =>
  Layer.mergeAll(member, ReachableLive, SendBudgetLive).pipe(
    Layer.provideMerge(webhooksModel),
    Layer.provideMerge(
      Layer.mergeAll(ReceiversLive, SecretsLive).pipe(Layer.provideMerge(WebhookVaultLive)),
    ),
    Layer.provide(outbound),
    Layer.provide(shared),
  );
