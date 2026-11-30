import { Config, Effect, Option } from "effect";

import { SignUpModeSchema } from "#auth/sign-in-settings.ts";
import type { SignInProvider, SignUpMode } from "#auth/sign-in-settings.ts";

/** What the sign-up page reads of the server's settings. */
export interface SignUpSettings {
  /** Who may sign up: anyone, unless the server says otherwise. */
  readonly mode: SignUpMode;
  /** The identity providers people may sign in with, in order. */
  readonly providers: readonly SignInProvider[];
  readonly siteKey: Option.Option<string>;
}

// A setting that is set and not empty, or none.
const optional = (name: string) =>
  Config.option(Config.String(name)).pipe(
    Config.map(Option.filter((value) => value.trim() !== ""))
  );

/**
 * The sign-in settings, from the web app's environment, under the names
 * the server reads them: `PEAL_SIGN_UP`, Google's `GOOGLE_SIGN_IN_CLIENT_ID`
 * and the OpenID Connect provider's `PEAL_OIDC_CLIENT_ID` and
 * `PEAL_OIDC_NAME` (only whether they are set, and the name), and
 * `TURNSTILE_SITE_KEY`, the widget's public key. Read per request, never
 * at build.
 */
const readSettings = Effect.gen(function* readSettings() {
  const mode = yield* Config.schema(SignUpModeSchema, "PEAL_SIGN_UP").pipe(
    Config.withDefault<SignUpMode>("open")
  );

  const google = yield* optional("GOOGLE_SIGN_IN_CLIENT_ID");
  const oidc = yield* optional("PEAL_OIDC_CLIENT_ID");
  const oidcName = yield* optional("PEAL_OIDC_NAME");
  const siteKey = yield* optional("TURNSTILE_SITE_KEY");

  const googleProvider: SignInProvider = { id: "google", name: "Google" };

  const oidcProvider: SignInProvider = {
    id: "oidc",
    name: Option.getOrElse(oidcName, () => "OpenID Connect"),
  };

  const providers: readonly SignInProvider[] = [
    ...(Option.isSome(google) ? [googleProvider] : []),
    ...(Option.isSome(oidc) ? [oidcProvider] : []),
  ];

  const settings: SignUpSettings = { mode, providers, siteKey };

  return settings;
});

/**
 * For Server Components: the Turnstile site key, who may sign up and the
 * providers to sign in with. Settings that do not read show no widget and
 * no provider, and let anyone try: the server refuses what it would not
 * take.
 */
export const signUpSettings = async (): Promise<SignUpSettings> =>
  await Effect.runPromise(
    readSettings.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("The sign-in settings could not be read", cause).pipe(
          Effect.as<SignUpSettings>({
            mode: "open",
            providers: [],
            siteKey: Option.none(),
          })
        )
      )
    )
  );

/**
 * For Server Components: the Turnstile site key the sign-up, sign-in and
 * password reset forms show the widget with, or none when the server asks
 * for no captcha.
 */
export const captchaSiteKey = async (): Promise<Option.Option<string>> => {
  const { siteKey } = await signUpSettings();

  return siteKey;
};
