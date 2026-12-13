import type * as Domain from "@alchemy.run/domain";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Week } from "peal-domain-notifications/Digest/Week";
import type { Kind } from "peal-domain-notifications/Notice/Kind";
import type { NoticeId } from "peal-domain-notifications/Notice/Notice.id";
import { Deferred } from "peal-domain-notifications/Systems/Deferred.rejection";
import { Mailer as NotificationsMailer } from "peal-domain-notifications/Systems/Mailer.external";
import { PartlySent } from "peal-domain-notifications/Systems/PartlySent.rejection";
import { Refused } from "peal-domain-notifications/Systems/Refused.rejection";
import { WelcomeOff } from "peal-domain-notifications/Systems/WelcomeOff.rejection";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { UserId } from "peal-domain-shared/User.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import {
  type Letterhead,
  type NoticeChannel,
  type RenderedEmail,
  renderNoticeEmail,
  renderWeeklyDigest,
  renderWelcomeEmail,
  type WeeklyDigestEmail,
} from "peal-emails";
import type { MailDeliveryFailed } from "../Mail/MailDeliveryFailed.ts";
import { Mailer } from "../Mail/Mailer.ts";
import { AppLinks } from "./AppLinks.ts";
import { DigestLinks } from "./DigestLinks.ts";
import { DigestSources, type Range } from "./DigestSources.ts";
import { Workforce } from "./MembersLive.ts";
import { eventOf, type NameOf, pageOf } from "./NoticeEvents.ts";
import { People, type Person } from "./People.ts";

const optional = (name: string) =>
  Config.option(Config.String(name)).pipe(
    Config.map(Option.map((value) => value.trim())),
    Config.map(Option.filter((value) => value !== "")),
  );

/**
 * What the notifications' emails carry besides the transport: who sends,
 * in each language (`PEAL_MAIL_IDENTITY`, `PEAL_MAIL_IDENTITY_FR`, as
 * sign-in's emails), and who signs the welcome (`PEAL_MAIL_WELCOME_SIGNER`,
 * unset: no welcome is sent).
 */
export const NoticeMailSettings = Config.all({
  en: optional("PEAL_MAIL_IDENTITY"),
  fr: optional("PEAL_MAIL_IDENTITY_FR"),
  signer: optional("PEAL_MAIL_WELCOME_SIGNER"),
  welcomeFrom: optional("PEAL_MAIL_WELCOME_FROM"),
});

/**
 * What an email names of a social account: its platform from the social
 * accounts model's `Access`, read now. Its handle is that model's personal
 * data, which its internal Api does not serve yet: until it does, the
 * email names the platform where the handle would be.
 */
export class AccountNames extends Context.Service<
  AccountNames,
  { readonly names: (ids: ReadonlyArray<SocialAccountId>) => Effect.Effect<NameOf> }
>()("Peal/Notifications/AccountNames") {}

export const AccountNamesLive = Layer.effect(
  AccountNames,
  Effect.gen(function* () {
    const socialAccounts = yield* SocialAccountsInternalApi.Client;
    const context = yield* Effect.context<Domain.Api.ClientKey<"social-accounts-internal">>();

    return AccountNames.of({
      names: (ids) =>
        Effect.gen(function* () {
          const found = new Map<string, NoticeChannel>();
          for (const id of new Set(ids)) {
            const access = yield* socialAccounts.Access.get(id, { atLeast: [] }).pipe(Effect.orDie);
            if (access !== null && access._tag !== "Unknown")
              found.set(id, { platform: access.platform, handle: access.platform });
          }

          const nameOf: NameOf = (id) => Option.fromUndefinedOr(found.get(id));
          return nameOf;
        }).pipe(Effect.provide(context)),
    });
  }),
);

const decodeNamed = Schema.decodeUnknownOption(Schema.Struct({ socialAccountId: SocialAccountId }));

/** The social account a notice names, if any. */
const accountsOf = (kind: Kind): ReadonlyArray<SocialAccountId> =>
  Option.toArray(Option.map(decodeNamed(kind), (named) => named.socialAccountId));

/** A transport's failure, as the model's mailer answers it. */
const answerOf = (failure: MailDeliveryFailed) =>
  failure.retryable ? Deferred.make() : Refused.make({ refusedFor: null });

/** The week `week` names, and the one after, in UTC. */
export const rangeOf = (week: Week): Range => {
  const from = DateTime.makeUnsafe(`${week}T00:00:00Z`);
  return { from, to: DateTime.add(from, { days: 7 }), until: DateTime.add(from, { days: 14 }) };
};

/** Where the digest's one-click unsubscribe is served, its token after. */
export const unsubscribePath = "/api/notifications/weekly-digest/unsubscribe/";

/**
 * The notifications model's `Mailer`: each email written with `peal-emails`
 * in the reader's language, from what the other models hold now, and sent
 * through the server's {@link Mailer} to the address the account system
 * holds now. Nothing it reads goes back to the model.
 *
 * - `notices`: one email per notice, each with the email's key and its
 *   place in it, as `peal-emails` writes one notice per email. A notice
 *   its templates have no words for is left out. A transport that refuses
 *   one after the first went answers `PartlySent` with those dealt with,
 *   so the saga's next try tells only the rest, whatever the transport
 *   keeps of its keys.
 * - `digest`: the person's workspaces where they may read posts now, each
 *   with its week; `Empty` when none has news. It carries the one-click
 *   unsubscribe headers (RFC 8058) with a token for the digest's
 *   generation.
 * - `welcome`: signed by `PEAL_MAIL_WELCOME_SIGNER`; `WelcomeOff` without.
 *
 * A person gone or banned is refused for the recipient; a transport's
 * failure that may pass later is `Deferred`, any other `Refused`.
 */
export const NotificationsMailerLive = NotificationsMailer.toLayer(
  Effect.gen(function* () {
    const mailer = yield* Mailer;
    const people = yield* People;
    const workforce = yield* Workforce;
    const links = yield* AppLinks;
    const digestLinks = yield* DigestLinks;
    const sources = yield* DigestSources;
    const names = yield* AccountNames;
    const settings = yield* NoticeMailSettings;
    const letterheadIn = (locale: "en" | "fr"): Letterhead => ({
      assetsUrl: links.assets,
      identity: Option.getOrNull(settings[locale]),
    });
    const render = (rendering: () => Promise<RenderedEmail>) => Effect.promise(rendering);
    const reader = (userId: UserId) =>
      Effect.flatMap(people.find(userId), (found) =>
        Option.match(
          Option.filter(found, (person) => !person.banned),
          {
            onNone: () => Effect.fail(Refused.make({ refusedFor: "recipient" })),
            onSome: (person) => Effect.succeed<Person>(person),
          },
        ),
      );
    const send = (
      to: string,
      rendered: RenderedEmail,
      idempotencyKey: string,
      options?: { readonly headers?: Record<string, string>; readonly from?: string },
    ) =>
      mailer
        .send({
          to,
          ...rendered,
          idempotencyKey,
          ...(options?.from === undefined ? {} : { from: options.from }),
          ...(options?.headers === undefined ? {} : { headers: options.headers }),
        })
        .pipe(Effect.mapError(answerOf));

    return {
      notices: ({ userId, locale, notices, idempotencyKey }) =>
        Effect.gen(function* () {
          const person = yield* reader(userId);
          const nameOf = yield* names.names(notices.flatMap((told) => accountsOf(told.kind)));
          // The notices dealt with so far: a refusal after the first tells the saga which went, so no try repeats them.
          const sent: Array<NoticeId> = [];
          for (const [place, told] of notices.entries()) {
            const event = eventOf(told.kind, nameOf);
            if (Option.isSome(event)) {
              const foundName = yield* workforce.name(told.workspaceId);
              const workspaceName = Option.getOrElse(foundName, () => "");
              const rendered = yield* render(() =>
                renderNoticeEmail(
                  {
                    event: event.value,
                    locale,
                    url: links.page(pageOf(told.kind, told.workspaceId), locale),
                    workspaceName,
                  },
                  letterheadIn(locale),
                ),
              );
              yield* send(person.email, rendered, `${idempotencyKey}#${place}`).pipe(
                Effect.mapError((answer) =>
                  sent.length === 0 ? answer : PartlySent.make({ sent: [...sent] }),
                ),
              );
            }
            sent.push(told.noticeId);
          }

          return {};
        }).pipe(
          Effect.withSpan("NotificationsMailer.notices", {
            attributes: { "peal.notices": notices.length },
          }),
        ),

      digest: Effect.fn("NotificationsMailer.digest")(function* ({
        userId,
        locale,
        week,
        generation,
        idempotencyKey,
      }) {
        const person = yield* reader(userId);
        const range = rangeOf(week);
        const workspaces = [];
        for (const workspaceId of yield* sources.workspacesOf(userId)) {
          const acting = yield* workforce.one(workspaceId, userId);
          if (Option.isNone(acting) || !acting.value.permissions.includes("post:read")) continue;
          const figures = yield* sources.weekOf(workspaceId, range);
          const { counts } = figures;
          if (
            counts.wentOut +
              counts.failed +
              counts.unconfirmed +
              counts.scheduled +
              counts.awaitingApproval ===
            0
          )
            continue;
          const engagement = acting.value.permissions.includes("analytics:read")
            ? yield* sources.engagementOf(workspaceId, range)
            : Option.none();
          const foundName = yield* workforce.name(workspaceId);
          workspaces.push({
            workspaceId,
            name: Option.getOrElse(foundName, () => ""),
            counts,
            engagement,
            wentOut: figures.wentOut,
            planned: figures.planned,
            calendarUrl: links.page(`/${workspaceId}/calendar`, locale),
          });
        }
        const firstWithNews = workspaces[0];
        if (firstWithNews === undefined) return "Empty" as const;
        const email: WeeklyDigestEmail = {
          calendarUrl: firstWithNews.calendarUrl,
          preferencesUrl: links.page(
            `/${firstWithNews.workspaceId}/settings/notifications`,
            locale,
          ),
          locale,
          week: range,
          workspaces,
        };
        const rendered = yield* render(() => renderWeeklyDigest(email, letterheadIn(locale)));
        const token = yield* digestLinks.tokenOf(userId, generation);
        yield* send(person.email, rendered, idempotencyKey, {
          headers: {
            "List-Unsubscribe": `<${links.api(`${unsubscribePath}${token}`)}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
        });

        return "Sent" as const;
      }),

      welcome: Effect.fn("NotificationsMailer.welcome")(function* ({
        userId,
        locale,
        idempotencyKey,
      }) {
        if (Option.isNone(settings.signer)) return yield* WelcomeOff.make();
        const signer = settings.signer.value;
        const person = yield* reader(userId);
        const rendered = yield* render(() =>
          renderWelcomeEmail(
            { locale, signer, url: links.page("/", locale) },
            letterheadIn(locale),
          ),
        );
        const welcomeFrom = Option.getOrUndefined(settings.welcomeFrom);
        yield* send(
          person.email,
          rendered,
          idempotencyKey,
          welcomeFrom === undefined ? undefined : { from: welcomeFrom },
        );

        return {};
      }),
    };
  }),
);
