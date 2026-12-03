import type * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import type { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { MemoryNoticeIndex, type NoticeIndex } from "peal-domain-notifications/Inbox/NoticeIndex";
import { InternalApi as NotificationsInternalApi } from "peal-domain-notifications/InternalApi.api";
import { MemberApi as NotificationsApi } from "peal-domain-notifications/MemberApi.api";
import {
  Notifications,
  NotificationsHandlers,
} from "peal-domain-notifications/Notifications.model";
import type { Audited } from "peal-domain-shared/Audit.middleware";
import type { Grants } from "peal-domain-shared/Grants";
import type { Session } from "peal-domain-shared/Session.middleware";
import type { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import type { Mailer } from "../Mail/Mailer.ts";
import { AppLinksLive } from "./AppLinks.ts";
import { DigestLinksLive } from "./DigestLinks.ts";
import { type DigestSources, DigestSourcesLive } from "./DigestSources.ts";
import { AccountNamesLive, NotificationsMailerLive } from "./MailerLive.ts";
import { MembersLive, WorkforceLive } from "./MembersLive.ts";
import { fillNewAccounts, type NewAccounts } from "./NewAccounts.ts";
import type { People } from "./People.ts";
import { ReadersLive } from "./ReadersLive.ts";

/**
 * The notifications model grants nothing: a person's notices and choices
 * are theirs, not a workspace's, and no role reaches them (`Owner.ts`).
 */
export const grants: Grants = {};

/** The store the model's projections write and its queries read. */
export type NotificationsStores = NoticeIndex;

/** Its store in memory, fresh each time it is built. */
export const MemoryNotificationsStores = MemoryNoticeIndex;

/**
 * The Apis the routes serve: the person's own, behind the session. The
 * internal Api is served in process only, never over the network.
 */
export const notificationsApis = [NotificationsApi] as const;

const notificationsModel = Notifications.layer(NotificationsHandlers);

/**
 * The notifications model, hosted, with every system it declares:
 *
 * - `Members` over the access model's `Standing`, through its in-process
 *   internal client (`access`), with the server's role table, a ban and the
 *   second step a workspace requires (`Workforce`);
 * - `Readers` over the account system (`people`: `PeopleLive` over Better
 *   Auth on the server);
 * - `Mailer` over the server's mail transport (`mail`), written with
 *   `peal-emails`, naming social accounts through the social accounts'
 *   internal client (`socialAccounts`), the digest from `DigestSourcesLive`
 *   (publishing's `PostIndex`, from `shared`) unless `digest` is given, its
 *   unsubscribe links signed with the server's secret (`secret` where
 *   `BETTER_AUTH_SECRET` is unset);
 * - `NoticeIndex` from `shared` (`DrizzleNoticeIndex` or
 *   `MemoryNoticeIndex`, with the platform).
 *
 * `member` gives the `Session` and `Audited` middlewares. `newAccounts` is
 * sign-in's hook (`NewAccountsSlot`), handed the internal client once the
 * model is up. It answers the model's Layer (`notifications`), the
 * long-lived clients (`clients`) and what the unsubscribe routes run with
 * (`routes`: the internal client, the links and their signer).
 */
export const hostNotifications = <
  SH,
  ES,
  RS,
  EM,
  RM,
  EA,
  RA,
  ESA,
  RSA,
  EP,
  RP,
  EL,
  RL,
  EN,
  RN,
  ED = never,
  RD = never,
>(options: {
  // The platform, the NoticeIndex and publishing's PostIndex, and whatever else the platform gives.
  readonly shared: Layer.Layer<SH, ES, RS>;
  readonly member: Layer.Layer<Session | Audited, EM, RM>;
  readonly access: Layer.Layer<
    typeof AccessInternalApi.Client.Identifier | Domain.Api.ClientKey<"access-internal">,
    EA,
    RA
  >;
  readonly socialAccounts: Layer.Layer<
    | typeof SocialAccountsInternalApi.Client.Identifier
    | Domain.Api.ClientKey<"social-accounts-internal">,
    ESA,
    RSA
  >;
  readonly people: Layer.Layer<People, EP, RP>;
  readonly mail: Layer.Layer<Mailer, EL, RL>;
  readonly newAccounts: Layer.Layer<NewAccounts, EN, RN>;
  readonly secret: Redacted.Redacted<string>;
  readonly digest?: Layer.Layer<DigestSources, ED, RD>;
}) => {
  const { shared, member, access, socialAccounts, people, mail, newAccounts, secret } = options;
  const links = Layer.mergeAll(AppLinksLive, DigestLinksLive(secret));
  const workforce = WorkforceLive.pipe(Layer.provide(Layer.mergeAll(access, people)));
  const digest =
    options.digest ?? DigestSourcesLive.pipe(Layer.provide(shared), Layer.provide(access));
  const systems = Layer.mergeAll(
    MembersLive,
    ReadersLive,
    NotificationsMailerLive.pipe(
      Layer.provide(
        Layer.mergeAll(mail, links, digest, AccountNamesLive.pipe(Layer.provide(socialAccounts))),
      ),
    ),
  ).pipe(Layer.provide(Layer.mergeAll(workforce, people)));
  const core = member.pipe(
    Layer.provideMerge(notificationsModel),
    Layer.provide(systems),
    Layer.provide(shared),
  );
  const internal = NotificationsInternalApi.layerClientInProcess.pipe(Layer.provide(core));
  // Sign-in's hook waits for the internal client: handed it once the model is up.
  const notifications = Layer.mergeAll(
    core,
    fillNewAccounts.pipe(Layer.provide(Layer.mergeAll(internal, newAccounts))),
  );
  const clients = Layer.mergeAll(
    internal,
    NotificationsApi.layerClientInProcess.pipe(Layer.provide(core)),
  );
  const routes = Layer.mergeAll(internal, links);
  return { notifications, clients, routes };
};
