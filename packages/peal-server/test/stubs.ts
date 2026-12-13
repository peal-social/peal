import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import { Rpc, RpcMessage } from "effect/rpc";
import * as Stream from "effect/Stream";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { InternalApi as MediaInternalApi } from "peal-domain-media/InternalApi.api";
import type { AccessState } from "peal-domain-social-accounts/Account/Access.view";
import { ClaimKey } from "peal-domain-social-accounts/Account/Claim.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";

const unused = (name: string) => () => Effect.die(new Error(`${name} is unused in this test`));
const unusedStream = (name: string) => () =>
  Stream.die(new Error(`${name} is unused in this test`));

/** A Domain ViewClient stub whose methods die unless `get` is supplied. */
export const stubView = <
  Get extends (...args: ReadonlyArray<any>) => Effect.Effect<any, any, never> = () => Effect.Effect<
    never,
    never,
    never
  >,
>(
  get?: Get,
) => ({
  get: get ?? unused("ViewClient.get"),
  watch: unusedStream("ViewClient.watch"),
  events: unusedStream("ViewClient.events"),
  list: unused("ViewClient.list"),
  snapshot: unused("ViewClient.snapshot"),
});

/** Builds a valid Domain command receipt for client stubs. */
export const stubReceipt = <Reply = void>(stream: string, reply: Reply, version = 1) => ({
  stream,
  version,
  commits: [{ stream, version }],
  reply,
});

const stubRpc = Rpc.make("Stub");

/** Builds a valid Effect RpcMiddleware options argument for middleware unit tests. */
export const rpcMiddlewareOptions = <T = undefined>(
  payload: T,
  headers: Headers.Headers = Headers.empty,
) => ({
  client: new Rpc.ServerClient(0),
  requestId: RpcMessage.RequestId(0),
  remoteParentSpan: undefined,
  rpc: stubRpc,
  payload,
  headers,
});

/** Default synthetic claim key for test `AccessState` stubs. */
export const syntheticClaim = ClaimKey.make("0".repeat(64));

type BillingService = typeof BillingInternalApi.Client.Service;
type MediaService = typeof MediaInternalApi.Client.Service;
type SocialAccountsService = typeof SocialAccountsInternalApi.Client.Service;

/** Typed partial mock layer for `BillingInternalApi.Client`. */
export const mockBillingClient = (
  overrides: Partial<Layer.PartialEffectful<BillingService>> = {},
) =>
  Layer.mock(BillingInternalApi.Client, {
    Payer: stubView(),
    Pool: stubView(),
    TiedSenders: stubView(),
    ...overrides,
  });

/** Typed partial mock layer for `MediaInternalApi.Client`. */
export const mockMediaClient = (overrides: Partial<Layer.PartialEffectful<MediaService>> = {}) =>
  Layer.mock(MediaInternalApi.Client, {
    Usage: stubView(),
    ...overrides,
  });

/** Typed partial mock layer for `SocialAccountsInternalApi.Client`. */
export const mockSocialAccountsClient = (
  overrides: Partial<Layer.PartialEffectful<SocialAccountsService>> = {},
) =>
  Layer.mock(SocialAccountsInternalApi.Client, {
    Access: stubView(),
    Hosted: stubView(),
    Holdings: stubView(),
    Shown: stubView(),
    Reconnecting: stubView(),
    ...overrides,
  });

/** Helper returning a valid `Connected` `AccessState` for inbox/platform tests. */
export const connectedAccess = (
  fields: Pick<Extract<AccessState, { readonly _tag: "Connected" }>, "workspaceId" | "platform"> &
    Partial<
      Omit<
        Extract<AccessState, { readonly _tag: "Connected" }>,
        "_tag" | "workspaceId" | "platform"
      >
    >,
): Extract<AccessState, { readonly _tag: "Connected" }> => ({
  _tag: "Connected",
  login: null,
  claim: syntheticClaim,
  generation: 1,
  scopes: [],
  disabled: false,
  reconnectNeeded: false,
  ...fields,
});
