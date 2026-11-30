import * as Domain from "@alchemy.run/domain";
import { Access, AccessHandlers } from "peal-domain-access/Access.model";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { type AccountIndex as SocialAccountIndex, MemoryAccountIndex as MemorySocialAccountIndex } from "peal-domain-social-accounts/Account/AccountIndex";
import { SocialAccounts, SocialAccountsHandlers } from "peal-domain-social-accounts/SocialAccounts.model";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { type EntryIndex, MemoryEntryIndex } from "peal-domain-audit-logs/EntryIndex";
import { AuditLogs, AuditLogsHandlers } from "peal-domain-audit-logs/AuditLogs.model";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { InternalApi as AuditLogsInternalApi } from "peal-domain-audit-logs/InternalApi.api";
import { Billing, BillingHandlers } from "peal-domain-billing/Billing.model";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { MemberApi as BillingApi } from "peal-domain-billing/MemberApi.api";
import { type AssetIndex, MemoryAssetIndex } from "peal-domain-media/Asset/AssetIndex";
import { InternalApi as MediaInternalApi } from "peal-domain-media/InternalApi.api";
import { Media, MediaHandlers } from "peal-domain-media/Media.model";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { InternalApi as PublishingInternalApi } from "peal-domain-publishing/InternalApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { MemoryPostIndex, type PostIndex } from "peal-domain-publishing/Post/PostIndex";
import { Publishing, PublishingHandlers } from "peal-domain-publishing/Publishing.model";
import { type LinkIndex, MemoryLinkIndex } from "peal-domain-short-links/Clicks/LinkIndex";
import { ShortLinks, ShortLinksHandlers } from "peal-domain-short-links/ShortLinks.model";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import { InternalApi as ShortLinksInternalApi } from "peal-domain-short-links/InternalApi.api";
import { StaffApi as ShortLinksStaffApi } from "peal-domain-short-links/StaffApi.api";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { type AuthMail, MemoryAuthMail } from "./Auth/AuthMail.ts";
import { AuthMailLive } from "./Mail/AuthMailLive.ts";
import { MailerLive } from "./Mail/MailerLive.ts";
import { SocialAccountsAllowanceLive } from "./SocialAccounts/AllowanceLive.ts";
import { MemoryTokenRows, type TokenRows } from "./SocialAccounts/TokenRows.ts";
import { TokensLive } from "./SocialAccounts/TokensLive.ts";
import { TokenVaultLive } from "./SocialAccounts/TokenVault.ts";
import { AuditedLive } from "./AuditLogs/AuditedLive.ts";
import { type Auth, AuthLive, inMemorySecret } from "./Auth/Auth.ts";
import { AuthenticatorLive } from "./Auth/Authenticator.ts";
import { AuthHandleLive } from "./Auth/AuthHandle.ts";
import { MemoryAuthDatabase } from "./Auth/AuthDatabase.ts";
import { InvitationMailLive } from "./Auth/InvitationMailLive.ts";
import { type Memberships, MembershipsLive } from "./Auth/Memberships.ts";
import { BillingForRoomSlot, fillBillingForRoom, RoomLive } from "./Auth/RoomLive.ts";
import { SessionLive } from "./Auth/SessionLive.ts";
import { PricingLive } from "./Billing/PricingLive.ts";
import { MediaAllowanceLive } from "./Media/AllowanceLive.ts";
import { AttachmentsLive } from "./Media/AttachmentsLive.ts";
import { OutsideFromConfig, outsideInMemory, type OutsideServices } from "./Outside.ts";
import { MonthlyAllowanceLive, PostClaimsLive, PublishingAllowanceLive } from "./Publishing/AllowanceLive.ts";
import { type ClaimLedger, MemoryClaimLedger } from "./Publishing/ClaimLedger.ts";
import { DirectoryLive, LookUpLive, PostFactsLive } from "./Publishing/DirectoryLive.ts";
import { FilesLive } from "./Publishing/FilesLive.ts";
import { fillOutgoing, OutgoingReaderSlot } from "./Publishing/OutgoingReader.ts";
import { PlatformGateLive, PlatformLive, ResponderLive } from "./Publishing/PlatformLive.ts";
import { MembersLive, NoLikes, RefusingReader } from "./Publishing/RulePorts.ts";
import { VisitorCheckLive } from "./Publishing/VisitorCheckLive.ts";

const shortLinksModel = ShortLinks.layer(ShortLinksHandlers);
const auditLogsModel = AuditLogs.layer(AuditLogsHandlers);
const accessModel = Access.layer(AccessHandlers);
const billingModel = Billing.layer(BillingHandlers);
const socialAccountsModel = SocialAccounts.layer(SocialAccountsHandlers);
const mediaModel = Media.layer(MediaHandlers);
const publishingModel = Publishing.layer(PublishingHandlers);

/**
 * Every Api the session judges: their views and queries are reads, anything
 * else a change. A new model's Apis join it.
 */
export const servedApis = [
  ShortLinksApi,
  ShortLinksStaffApi,
  AuditLogsApi,
  AccessApi,
  BillingApi,
  SocialAccountsApi,
  SocialAccountsInternalApi,
  MediaApi,
  PublishingApi,
] as const;

/** Every store the models' projections write and the server's adapters keep. */
export type Stores = LinkIndex | EntryIndex | SocialAccountIndex | AssetIndex | PostIndex | TokenRows | ClaimLedger;

/**
 * Every model on one platform, kept apart. A model's Layer provides
 * `Model.Internals`, one service for whichever model is in scope: two
 * models merged into one context would leave every Api reading the last
 * one's. So each model is its own Layer, over the one platform and the
 * stores they share, and whatever serves an Api (its in-process client, its
 * Domain protocol, its staff routes, its MCP tools) is given only its own
 * model. Every model's member-facing Apis get the `Session` middleware,
 * over Better Auth and the access model's own internal client, and the
 * `Audited` middleware, which records through the audit logs' own internal
 * client. `clients` are the long-lived in-process clients the server's own
 * code calls.
 *
 * What one model asks of another is a port the server implements with the
 * other model's in-process internal client, so the hosts are built in the
 * order they need each other: billing, then social accounts and media (over
 * billing), then publishing (over billing, social accounts and media). Billing's
 * internal commands carry no session: the ports act as the system.
 *
 * `auth` is Better Auth over where it keeps accounts and sessions:
 * `AuthLive(PostgresAuthDatabase(url))` on the cluster, memory otherwise.
 * `outside` is what the models reach beyond the server (`Outside.ts`).
 */
export const hostPeal = <P, EP, RP, ES, RS, EA>(
  platform: Layer.Layer<P, EP, RP>,
  stores: Layer.Layer<Stores, ES, RS>,
  auth: Layer.Layer<Auth, EA, Memberships>,
  outside: Layer.Layer<OutsideServices> = OutsideFromConfig,
) => {
  // One Layer value for every model: built once, so they share one platform.
  const shared = Layer.mergeAll(platform, stores, outside);
  // The access model alone, for the session's own reads of it.
  // Its invitations are emailed through sign-in's mail, which is built
  // after it (AuthHandle), and it asks billing for the plan's room (Room).
  const accessHost = accessModel.pipe(
    Layer.provide(Layer.mergeAll(shared, InvitationMailLive.pipe(Layer.provide(AuthHandleLive)))),
    Layer.provideMerge(RoomLive.pipe(Layer.provide(BillingForRoomSlot))),
  );
  const accessReads = AccessInternalApi.layerClientInProcess.pipe(Layer.provide(accessHost));
  // Better Auth asks the access model who is a member and who was invited.
  const signIn = auth.pipe(Layer.provide(MembershipsLive.pipe(Layer.provide(accessReads))), Layer.provide(AuthHandleLive));
  const authenticator = AuthenticatorLive.pipe(Layer.provide(accessReads), Layer.provideMerge(signIn));
  const session = SessionLive(servedApis).pipe(Layer.provideMerge(authenticator));
  const auditLogs = session.pipe(Layer.provideMerge(auditLogsModel), Layer.provide(shared));
  const recording = AuditedLive.pipe(
    Layer.provide(AuditLogsInternalApi.layerClientInProcess.pipe(Layer.provide(auditLogs))),
  );
  const member = Layer.mergeAll(session, recording);
  const shortLinks = member.pipe(Layer.provideMerge(shortLinksModel), Layer.provide(shared));
  const access = member.pipe(Layer.provideMerge(accessHost));

  const billing = Layer.mergeAll(member, PricingLive).pipe(Layer.provideMerge(billingModel), Layer.provide(shared));
  const billingClient = BillingInternalApi.layerClientInProcess.pipe(Layer.provide(billing));
  // The access model's room asks billing, which is hosted after it: handed its client once billing is up.
  const roomFill = fillBillingForRoom.pipe(Layer.provide(billingClient), Layer.provide(BillingForRoomSlot));

  // The social accounts' tokens, one vault for their renewals and publishing's gate.
  const vault = TokenVaultLive.pipe(Layer.provide(shared));
  const socialAccounts = member.pipe(
    Layer.provideMerge(socialAccountsModel),
    Layer.provide(Layer.mergeAll(SocialAccountsAllowanceLive.pipe(Layer.provide(billingClient)), TokensLive.pipe(Layer.provide(vault)))),
    Layer.provide(shared),
  );
  const socialAccountsClient = SocialAccountsInternalApi.layerClientInProcess.pipe(Layer.provide(socialAccounts));

  const media = Layer.mergeAll(member, MediaAllowanceLive.pipe(Layer.provide(billingClient))).pipe(
    Layer.provideMerge(mediaModel),
    Layer.provide(AttachmentsLive),
    Layer.provide(shared),
  );
  const mediaClient = MediaInternalApi.layerClientInProcess.pipe(Layer.provide(media));

  const claims = PostClaimsLive.pipe(Layer.provide(billingClient), Layer.provide(shared));
  const allowance = PublishingAllowanceLive.pipe(Layer.provide(claims));
  // What the social accounts and media models know of what a post names, for the platforms' rules.
  const facts = PostFactsLive.pipe(Layer.provide(Layer.mergeAll(socialAccountsClient, mediaClient)));
  // The platforms, through the social accounts' gate, for posts, their changes and their follow-ups.
  const platformGate = PlatformGateLive.pipe(Layer.provide(Layer.mergeAll(socialAccountsClient, vault)), Layer.provide(shared));
  const publishingCore = Layer.mergeAll(
    member,
    MonthlyAllowanceLive.pipe(Layer.provide(claims)),
    LookUpLive.pipe(Layer.provide(facts)),
    VisitorCheckLive,
  ).pipe(
    Layer.provideMerge(publishingModel),
    Layer.provide(
      Layer.mergeAll(
        allowance,
        PlatformLive.pipe(Layer.provide(platformGate)),
        ResponderLive.pipe(Layer.provide(platformGate)),
        FilesLive.pipe(Layer.provide(mediaClient)),
        DirectoryLive.pipe(Layer.provide(facts)),
        MembersLive.pipe(Layer.provide(accessReads)),
        NoLikes,
        RefusingReader,
      ),
    ),
    Layer.provide(OutgoingReaderSlot),
    Layer.provide(shared),
  );
  // The ports read the model they serve: handed its clients once the model is up.
  const publishing = Layer.mergeAll(
    publishingCore,
    fillOutgoing.pipe(
      Layer.provide(
        Layer.mergeAll(PublishingInternalApi.layerClientInProcess, PublishingApi.layerClientInProcess).pipe(
          Layer.provide(publishingCore),
        ),
      ),
      Layer.provide(OutgoingReaderSlot),
    ),
  );

  const clients = Layer.mergeAll(
    Layer.mergeAll(ShortLinksInternalApi.layerClientInProcess, ShortLinksApi.layerClientInProcess).pipe(
      Layer.provide(shortLinks),
    ),
    Layer.mergeAll(AuditLogsInternalApi.layerClientInProcess, AuditLogsApi.layerClientInProcess).pipe(
      Layer.provide(auditLogs),
    ),
    Layer.mergeAll(AccessInternalApi.layerClientInProcess, AccessApi.layerClientInProcess).pipe(Layer.provide(access)),
    Layer.mergeAll(billingClient, BillingApi.layerClientInProcess.pipe(Layer.provide(billing))),
    Layer.mergeAll(socialAccountsClient, SocialAccountsApi.layerClientInProcess.pipe(Layer.provide(socialAccounts))),
    Layer.mergeAll(mediaClient, MediaApi.layerClientInProcess.pipe(Layer.provide(media))),
    Layer.mergeAll(PublishingInternalApi.layerClientInProcess, PublishingApi.layerClientInProcess).pipe(
      Layer.provide(publishing),
    ),
    session,
    vault,
    outside,
    roomFill,
  );
  /** The access model's host, with billing's client handed to its room. */
  const accessWithRoom = Layer.merge(access, roomFill);
  /** Every model, hosted: what a runner of the pool loads. */
  const models = Layer.mergeAll(shortLinks, auditLogs, accessWithRoom, billing, socialAccounts, media, publishing);
  return { shortLinks, auditLogs, access: accessWithRoom, billing, socialAccounts, media, publishing, clients, models };
};

/** Every store in memory. */
export const MemoryStores = Layer.mergeAll(
  MemoryLinkIndex,
  MemoryEntryIndex,
  MemorySocialAccountIndex,
  MemoryAssetIndex,
  MemoryPostIndex,
  MemoryTokenRows,
  MemoryClaimLedger,
);

/**
 * Everything in memory: what the tests and `bun run dev` run. A fresh set of
 * models, and a fresh Better Auth store, each time it is called.
 */
export const pealInMemory = (options: { readonly mail?: Layer.Layer<AuthMail> } = {}) =>
  hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(MemoryAuthDatabase, {
      secret: inMemorySecret,
      requireEmailVerification: false,
      rateLimit: false,
      mail: options.mail ?? MemoryAuthMail,
    }),
    outsideInMemory(),
  );

/**
 * The local entry's mail: through the mailer the settings name (Resend
 * with `RESEND_API_KEY`, else the SMTP server `SMTP_URL` names, such as the
 * development stack's Mailpit) when either is set, and kept in memory
 * otherwise, so `bun run dev` runs with nothing else started.
 */
export const LocalMail = Layer.unwrap(
  Effect.gen(function* () {
    const resend = yield* Config.option(Config.String("RESEND_API_KEY"));
    const smtp = yield* Config.option(Config.String("SMTP_URL"));
    return Option.isSome(resend) || Option.isSome(smtp)
      ? AuthMailLive.pipe(Layer.provide(MailerLive), Layer.orDie)
      : MemoryAuthMail;
  }),
).pipe(Layer.orDie);
