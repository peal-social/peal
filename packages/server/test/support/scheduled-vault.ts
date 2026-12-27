import type { EffectHostScheduler } from "@anomaly/tear/host/effect";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import { TokenVault } from "../../src/auth/TokenVault.ts";

const makeVaultRunner = (scheduler: EffectHostScheduler) => {
  const runExit = Effect.runPromiseExitWith(Context.make(Clock.Clock, scheduler.runtime.clock));

  return <A, E>(eff: Effect.Effect<A, E>): Effect.Effect<A, E> =>
    scheduler
      .localIo(() => runExit(eff), "vault")
      .pipe(
        Effect.flatMap((exit) =>
          Exit.isSuccess(exit) ? Effect.succeed(exit.value) : Effect.failCause(exit.cause),
        ),
      );
};

/** Makes every vault call a step the model's scheduler can interleave. */
export const wrapLocalIoVault = (
  scheduler: EffectHostScheduler,
): Layer.Layer<TokenVault, never, TokenVault> => {
  const runVault = makeVaultRunner(scheduler);

  return Layer.effect(
    TokenVault,
    Effect.gen(function* () {
      const inner = yield* TokenVault;

      return {
        connectAdCredential: (input) => runVault(inner.connectAdCredential(input)),
        connectSocialCredential: (input, max) =>
          runVault(inner.connectSocialCredential(input, max)),
        deleteByoXAppCredentials: (workspace) =>
          runVault(inner.deleteByoXAppCredentials(workspace)),
        deleteCredential: (workspace, id) => runVault(inner.deleteCredential(workspace, id)),
        getAdCredential: (id, exp) => runVault(inner.getAdCredential(id, exp)),
        getByoXAppCredentials: (workspace) => runVault(inner.getByoXAppCredentials(workspace)),
        getSocialCredential: (id, exp) => runVault(inner.getSocialCredential(id, exp)),
        listWorkspaceAdCredentials: (workspace) =>
          runVault(inner.listWorkspaceAdCredentials(workspace)),
        listWorkspaceSocialCredentials: (workspace, scope) =>
          runVault(inner.listWorkspaceSocialCredentials(workspace, scope)),
        replaceAdCredential: (input) => runVault(inner.replaceAdCredential(input)),
        storeAdCredential: (input) => runVault(inner.storeAdCredential(input)),
        storeByoXAppCredentials: (input) => runVault(inner.storeByoXAppCredentials(input)),
        storeSocialCredential: (input) => runVault(inner.storeSocialCredential(input)),
        updateAdAccountCurrency: ({ workspaceId: workspace, adAccountId: id, currency }) =>
          runVault(
            inner.updateAdAccountCurrency({ workspaceId: workspace, adAccountId: id, currency }),
          ),
        updateSocialAccountHandle: ({ workspaceId: workspace, socialAccountId: id, handle }) =>
          runVault(
            inner.updateSocialAccountHandle({
              workspaceId: workspace,
              socialAccountId: id,
              handle,
            }),
          ),
        updateXAnalyticsOptIn: ({ workspaceId: workspace, socialAccountId: id, enabled }) =>
          runVault(
            inner.updateXAnalyticsOptIn({ workspaceId: workspace, socialAccountId: id, enabled }),
          ),
      };
    }),
  );
};
