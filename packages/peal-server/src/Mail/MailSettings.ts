import * as Config from "effect/Config";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

/** How email leaves Peal: Resend's API, or an SMTP server. */
export type MailTransport =
  | {
      readonly _tag: "Resend";
      readonly apiKey: Redacted.Redacted<string>;
      readonly apiBaseUrl: Option.Option<string>;
    }
  | { readonly _tag: "Smtp"; readonly url: Redacted.Redacted<string> };

/** Mailpit of the development stack. */
export const developmentSmtpUrl = "smtp://127.0.0.1:11025";

/** The sender outside production, at a domain that never resolves. */
export const developmentFrom = "Peal <noreply@peal.localhost>";

const production = Config.String("NODE_ENV").pipe(
  Config.withDefault("development"),
  Config.map((environment) => environment === "production"),
);

/** Required in production, `fallback` elsewhere: without it nobody could confirm an address. */
const requiredInProduction = <A>(config: Config.Config<A>, fallback: A) =>
  production.pipe(
    Config.flatMap((isProduction) =>
      isProduction ? config : config.pipe(Config.withDefault(fallback)),
    ),
  );

const optional = (name: string) =>
  Config.option(Config.String(name)).pipe(
    Config.map(Option.map((value) => value.trim())),
    Config.map(Option.filter((value) => value !== "")),
  );

const transport: Config.Config<MailTransport> = optional("RESEND_API_KEY").pipe(
  Config.flatMap(
    Option.match({
      onNone: () =>
        requiredInProduction(Config.Redacted("SMTP_URL"), Redacted.make(developmentSmtpUrl)).pipe(
          Config.map((url): MailTransport => ({ _tag: "Smtp", url })),
        ),
      onSome: (apiKey) =>
        optional("RESEND_API_BASE_URL").pipe(
          Config.map((apiBaseUrl): MailTransport => ({
            _tag: "Resend",
            apiKey: Redacted.make(apiKey),
            apiBaseUrl,
          })),
        ),
    }),
  ),
);

/**
 * The mail settings, read from the environment:
 *
 * | Name | What | Default |
 * | --- | --- | --- |
 * | `RESEND_API_KEY` | sends through Resend's API with this key (sending only) | unset: SMTP |
 * | `SMTP_URL` | otherwise, sends through this SMTP server (`smtp://` or `smtps://`, may hold a password) | Mailpit, `smtp://127.0.0.1:11025`, outside production |
 * | `MAIL_FROM` | the sender, `Name <address>` | `Peal <noreply@peal.localhost>` outside production |
 *
 * Production needs `MAIL_FROM` and a transport.
 */
export const MailSettings = Config.all({
  from: requiredInProduction(Config.NonEmptyString("MAIL_FROM"), developmentFrom),
  transport,
});

export type MailSettings = Config.Success<typeof MailSettings>;
