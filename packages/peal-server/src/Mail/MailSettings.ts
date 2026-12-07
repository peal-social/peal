import * as Config from "effect/Config";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

/** How email leaves Peal: Resend's API, or an SMTP server. */
type MailTransport =
  | {
      readonly _tag: "Resend";
      readonly apiKey: Redacted.Redacted<string>;
      readonly apiBaseUrl: Option.Option<string>;
    }
  | { readonly _tag: "Smtp"; readonly url: Redacted.Redacted<string> };

/** Mailpit of the development stack. */
const developmentSmtpUrl = "smtp://127.0.0.1:11025";

/** The sender outside production, at a domain that never resolves. */
const developmentFrom = "Peal <noreply@peal.localhost>";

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

/** A string setting trimmed of whitespace; unset and blank both read as none. */
export const optionalTrimmedConfig = (name: string) =>
  Config.option(Config.String(name)).pipe(
    Config.map(
      Option.flatMap((value) => {
        const trimmed = value.trim();
        return trimmed === "" ? Option.none<string>() : Option.some(trimmed);
      }),
    ),
  );

/** Localized sender identity overrides (`PEAL_MAIL_IDENTITY`, `PEAL_MAIL_IDENTITY_FR`). */
export const mailIdentityConfig = Config.all({
  en: optionalTrimmedConfig("PEAL_MAIL_IDENTITY"),
  fr: optionalTrimmedConfig("PEAL_MAIL_IDENTITY_FR"),
});

const transport: Config.Config<MailTransport> = optionalTrimmedConfig("RESEND_API_KEY").pipe(
  Config.flatMap(
    Option.match({
      onNone: () =>
        requiredInProduction(Config.Redacted("SMTP_URL"), Redacted.make(developmentSmtpUrl)).pipe(
          Config.map((url): MailTransport => ({ _tag: "Smtp", url })),
        ),
      onSome: (apiKey) =>
        optionalTrimmedConfig("RESEND_API_BASE_URL").pipe(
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

type MailSettings = Config.Success<typeof MailSettings>;
