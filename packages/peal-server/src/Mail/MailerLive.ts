import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { MailSettings } from "./MailSettings.ts";
import { ResendMailer } from "./ResendMailer.ts";
import { SmtpMailer } from "./SmtpMailer.ts";

/**
 * The {@link Mailer} the settings name: Resend when `RESEND_API_KEY` is
 * set, an SMTP server otherwise (`MailSettings`).
 */
export const MailerLive = Layer.unwrap(
  Effect.gen(function* () {
    const { from, transport } = yield* MailSettings;

    return transport._tag === "Resend"
      ? ResendMailer({
          apiKey: transport.apiKey,
          from,
          ...Option.match(transport.apiBaseUrl, {
            onNone: () => ({}),
            onSome: (apiBaseUrl) => ({ apiBaseUrl }),
          }),
        }).pipe(Layer.provide(FetchHttpClient.layer))
      : SmtpMailer({ url: transport.url, from });
  }),
);
