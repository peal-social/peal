import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type Email, Mailer } from "./Mailer.ts";

/** What the in-memory mailer was handed, in order: for the tests and the local entry's test routes. */
export class SentMail extends Context.Service<
  SentMail,
  { readonly sent: Effect.Effect<ReadonlyArray<Email>> }
>()("Peal/Mail/SentMail") {}

/**
 * A mailer that sends nothing and keeps every email it is handed, with
 * {@link SentMail} to read them: the outside in memory's, where no mail
 * server is set.
 */
export const MemoryMailer = Layer.effectContext(
  Effect.sync(() => {
    const sent: Array<Email> = [];
    return Context.make(
      Mailer,
      Mailer.of({ send: (email) => Effect.sync(() => void sent.push(email)) }),
    ).pipe(Context.add(SentMail, SentMail.of({ sent: Effect.sync(() => [...sent]) })));
  }),
);
