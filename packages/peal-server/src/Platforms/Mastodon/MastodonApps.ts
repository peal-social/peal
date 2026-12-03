import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

/** The app Peal registered on one Mastodon instance, for one redirect address. */
export interface MastodonApp {
  readonly instance: string;
  readonly redirectUri: string;
  readonly clientId: string;
  /** The app's secret, in clear only inside the process: the store seals it. */
  readonly clientSecret: string;
  readonly scopes: string;
}

/**
 * The apps Peal registered on Mastodon instances (`POST /api/v1/apps`), one
 * per instance and redirect address, reused by every sign-in there. Server
 * storage, not the model's: the old server's `mastodon_apps`. Postgres in
 * the server (`social_accounts.mastodon_apps`, the secret sealed), memory in
 * tests and the local entry.
 */
export class MastodonApps extends Context.Service<
  MastodonApps,
  {
    readonly find: (
      instance: string,
      redirectUri: string,
    ) => Effect.Effect<Option.Option<MastodonApp>>;
    /** Keeps an app, replacing one registered before for the same instance and address. */
    readonly save: (app: MastodonApp) => Effect.Effect<void>;
  }
>()("Peal/Platforms/MastodonApps") {}

export const MemoryMastodonApps = Layer.sync(MastodonApps, () => {
  const apps = new Map<string, MastodonApp>();
  const keyOf = (instance: string, redirectUri: string) => `${instance}\n${redirectUri}`;
  return MastodonApps.of({
    find: (instance, redirectUri) =>
      Effect.sync(() => Option.fromUndefinedOr(apps.get(keyOf(instance, redirectUri)))),
    save: (app) => Effect.sync(() => void apps.set(keyOf(app.instance, app.redirectUri), app)),
  });
});
