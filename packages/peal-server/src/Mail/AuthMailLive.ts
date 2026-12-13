import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import {
  type AccountEmail,
  type Letterhead,
  type RenderedEmail,
  renderAccountEmail,
} from "peal-emails";
import { AuthMail, type AuthMessage, type Locale } from "../Auth/AuthMail.ts";
import { MailNotSent } from "../Auth/MailNotSent.ts";
import { publicUrlConfig } from "../PublicUrl.ts";
import { Mailer } from "./Mailer.ts";

const optional = (name: string) =>
  Config.option(Config.String(name)).pipe(
    Config.map(Option.map((value) => value.trim())),
    Config.map(Option.filter((value) => value !== "")),
  );

/**
 * What every email of this server carries: where it serves the emails'
 * pictures (`/api/email-assets` under `PUBLIC_URL`), and who sends, in each
 * language, where `PEAL_MAIL_IDENTITY` and `PEAL_MAIL_IDENTITY_FR` state it.
 */
const LetterheadSettings = Config.all({
  publicUrl: publicUrlConfig,
  en: optional("PEAL_MAIL_IDENTITY"),
  fr: optional("PEAL_MAIL_IDENTITY_FR"),
});

/** Sign-in's message as peal-emails names it. */
const accountEmailOf = (message: AuthMessage): AccountEmail =>
  Match.value(message).pipe(
    Match.withReturnType<AccountEmail>(),
    Match.tagsExhaustive({
      ConfirmEmail: (m) => ({ _tag: "VerifyEmail", to: m.to, locale: m.locale, url: m.url }),
      ResetPassword: (m) => ({ _tag: "ResetPassword", to: m.to, locale: m.locale, url: m.url }),
      Invitation: (m) => ({
        _tag: "Invitation",
        to: m.to,
        locale: m.locale,
        url: m.url,
        inviterName: m.inviterName,
        role: m.role,
        workspaceName: m.workspaceName,
      }),
      DataExported: (m) => ({
        _tag: "DataExported",
        to: m.to,
        locale: m.locale,
        url: m.url,
        via: m.via,
      }),
    }),
  );

/**
 * Sign-in's {@link AuthMail}, written in the reader's language with
 * peal-emails and sent through the server's {@link Mailer}. A failure
 * keeps its cause and says nothing of the address or the link.
 */
export const AuthMailLive = Layer.effect(
  AuthMail,
  Effect.gen(function* () {
    const mailer = yield* Mailer;
    const settings = yield* LetterheadSettings;

    const letterheadIn = (locale: Locale): Letterhead => ({
      assetsUrl: `${settings.publicUrl.replace(/\/+$/u, "")}/api/email-assets`,
      identity: Option.getOrNull(settings[locale]),
    });
    return AuthMail.of({
      send: (message) =>
        Effect.tryPromise({
          try: (): Promise<RenderedEmail> =>
            renderAccountEmail(accountEmailOf(message), letterheadIn(message.locale)),
          catch: (cause) => MailNotSent.make({ cause }),
        }).pipe(
          Effect.flatMap((rendered) =>
            mailer.send({
              to: message.to,
              subject: rendered.subject,
              text: rendered.text,
              html: rendered.html,
            }),
          ),
          Effect.mapError((cause) =>
            cause._tag === "MailNotSent" ? cause : MailNotSent.make({ cause }),
          ),
          Effect.withSpan("AuthMail.send", { attributes: { "peal.mail.kind": message._tag } }),
        ),
    });
  }),
);
