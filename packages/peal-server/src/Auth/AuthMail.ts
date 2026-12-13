import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { MailNotSent } from "./MailNotSent.ts";

/** The languages Peal writes its emails in. */
export const Locale = Schema.Literals(["en", "fr"]);
export type Locale = typeof Locale.Type;

/**
 * What sign-in mails, and to whom. Each link opens a page of the web app,
 * which asks before it changes anything: a link is never acted on by being
 * opened (a mail scanner opens every link it sees).
 *
 * - `ConfirmEmail`: confirm the address a new account signed up with.
 * - `ResetPassword`: choose a new password.
 * - `Invitation`: join a workspace, in a role, at someone's invitation.
 */
export const AuthMessage = Schema.Union([
  Schema.TaggedStruct("ConfirmEmail", { to: Schema.String, locale: Locale, url: Schema.String }),
  Schema.TaggedStruct("ResetPassword", { to: Schema.String, locale: Locale, url: Schema.String }),
  Schema.TaggedStruct("Invitation", {
    to: Schema.String,
    locale: Locale,
    url: Schema.String,
    inviterName: Schema.String,
    workspaceName: Schema.String,
    role: Schema.String,
  }),
  // A copy of the account's data was taken: told at each copy, so a copy
  // someone else took with a stolen session is noticed.
  Schema.TaggedStruct("DataExported", {
    to: Schema.String,
    locale: Locale,
    url: Schema.String,
    via: Schema.Literals(["web", "commandLine"]),
  }),
]);
export type AuthMessage = typeof AuthMessage.Type;

/**
 * Where sign-in's emails go out. The server's email service implements it;
 * sign-in never waits on it while answering (a known address would answer
 * slower than an unknown one), so a failure is logged, never shown.
 */
export class AuthMail extends Context.Service<
  AuthMail,
  { readonly send: (message: AuthMessage) => Effect.Effect<void, MailNotSent> }
>()("Peal/AuthMail") {}

/** The messages an in-memory {@link AuthMail} kept, oldest first: what tests read. */
export class Outbox extends Context.Service<
  Outbox,
  { readonly messages: Effect.Effect<ReadonlyArray<AuthMessage>> }
>()("Peal/AuthMail/Outbox") {}

/** An {@link AuthMail} that keeps every message in memory, with the {@link Outbox} to read them. */
export const MemoryAuthMail = Layer.effectContext(
  Effect.gen(function* () {
    const sent = yield* Ref.make<ReadonlyArray<AuthMessage>>([]);

    return Context.make(AuthMail, {
      send: (message) => Ref.update(sent, (all) => [...all, message]),
    }).pipe(Context.add(Outbox, { messages: Ref.get(sent) }));
  }),
);

/**
 * An {@link AuthMail} for a server with no email service yet: it logs that
 * a message was not sent, with its kind only, never its address or its link.
 */
export const UnsentAuthMail = Layer.succeed(AuthMail, {
  send: (message) =>
    Effect.logWarning(`Sign-in has no email service: a ${message._tag} message was not sent.`),
});
