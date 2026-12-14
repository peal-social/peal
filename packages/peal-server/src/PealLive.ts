import * as Domain from "@alchemy.run/domain";
import * as InMemory from "@alchemy.run/domain/InMemory";
import * as Config from "effect/Config";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Access, AccessHandlers } from "peal-domain-access/Access.model";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { StaffApi as AccessStaffApi } from "peal-domain-access/StaffApi.api";
import { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";
import { Gate as AdsGate } from "peal-domain-ads/Placement/Gate";
import { Insights as AdsInsights } from "peal-domain-ads/Reads/Insights";
import { MemberApi as AnalyticsApi } from "peal-domain-analytics/MemberApi.api";
import type { Snapshots } from "peal-domain-analytics/Snapshots";
import { AuditLogs, AuditLogsHandlers } from "peal-domain-audit-logs/AuditLogs.model";
import { type EntryIndex, MemoryEntryIndex } from "peal-domain-audit-logs/EntryIndex";
import { InternalApi as AuditLogsInternalApi } from "peal-domain-audit-logs/InternalApi.api";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { MemoryStaffIndex, type StaffIndex } from "peal-domain-audit-logs/Staff/StaffIndex";
import { StaffApi as AuditLogsStaffApi } from "peal-domain-audit-logs/StaffApi.api";
import { MemberApi as AutomationsApi } from "peal-domain-automations/MemberApi.api";
import { Announcements as BillingAnnouncements } from "peal-domain-billing/Announcements";
import { Billing, BillingHandlers } from "peal-domain-billing/Billing.model";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { MemberApi as BillingApi } from "peal-domain-billing/MemberApi.api";
import { StaffApi as BillingStaffApi } from "peal-domain-billing/StaffApi.api";
import { type ArticleIndex, MemoryArticleIndex } from "peal-domain-blogs/Article/ArticleIndex";
import { MemberApi as BlogsApi } from "peal-domain-blogs/MemberApi.api";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import { InternalApi as LegalInternalApi } from "peal-domain-legal/InternalApi.api";
import { MemberApi as LegalApi } from "peal-domain-legal/MemberApi.api";
import { StaffApi as LegalStaffApi } from "peal-domain-legal/StaffApi.api";
import { Announcements as MediaAnnouncements } from "peal-domain-media/Announcements";
import { type AssetIndex, MemoryAssetIndex } from "peal-domain-media/Asset/AssetIndex";
import { InternalApi as MediaInternalApi } from "peal-domain-media/InternalApi.api";
import { Media, MediaHandlers } from "peal-domain-media/Media.model";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemoryNoticeIndex, type NoticeIndex } from "peal-domain-notifications/Inbox/NoticeIndex";
import { InternalApi as NotificationsInternalApi } from "peal-domain-notifications/InternalApi.api";
import { MemberApi as NotificationsApi } from "peal-domain-notifications/MemberApi.api";
import { InternalApi as PublishingInternalApi } from "peal-domain-publishing/InternalApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { MemoryPostIndex, PostIndex } from "peal-domain-publishing/Post/PostIndex";
import { Publishing, PublishingHandlers } from "peal-domain-publishing/Publishing.model";
import { StaffApi as PublishingStaffApi } from "peal-domain-publishing/StaffApi.api";
import { type LinkIndex, MemoryLinkIndex } from "peal-domain-short-links/Clicks/LinkIndex";
import { InternalApi as ShortLinksInternalApi } from "peal-domain-short-links/InternalApi.api";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import { ShortLinks, ShortLinksHandlers } from "peal-domain-short-links/ShortLinks.model";
import { StaffApi as ShortLinksStaffApi } from "peal-domain-short-links/StaffApi.api";
import {
  type AccountIndex as SocialAccountIndex,
  MemoryAccountIndex as MemorySocialAccountIndex,
} from "peal-domain-social-accounts/Account/AccountIndex";
import { Announcements as SocialAccountsAnnouncements } from "peal-domain-social-accounts/Announcements";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import {
  SocialAccounts,
  SocialAccountsHandlers,
} from "peal-domain-social-accounts/SocialAccounts.model";
import { Announcements as WebhooksAnnouncements } from "peal-domain-webhooks/Announcements";
import { AccessVault } from "./Access/AccessVault.ts";
import { AddressingLive } from "./Access/AddressingLive.ts";
import { erasureSlot } from "./Access/ErasureLive.ts";
import { InviteeAddressesLive } from "./Access/InviteeAddresses.ts";
import { PartneringLive } from "./Access/PartneringLive.ts";
import { type AdsStores, hostAds, MemoryAdsStores } from "./Ads/AdsHost.ts";
import { AlertDismissals } from "./Ads/AlertDismissals.ts";
import { AnnouncementsLive as AdsAnnouncementsLive } from "./Ads/Announcements.ts";
import { ConversionDedup } from "./Ads/ConversionDedup.ts";
import { LeadMetadata } from "./Ads/LeadMetadata.ts";
import { ManagedAds, ManagedAdsLive } from "./Ads/ManagedAds.ts";
import { Reaching as AdsReaching } from "./Ads/NetworkLive.ts";
import { PostsLive as AdsPostsLive } from "./Ads/PostsLive.ts";
import { PromotedPostsLive as AdsPromotedPostsLive } from "./Ads/PromotedPostsLive.ts";
import { AdsSignInLive } from "./Ads/SignIn.ts";
import { StagedChanges } from "./Ads/StagedChanges.ts";
import { agentApis, hostAgent, ServerHarness } from "./Agent/Host.ts";
import { hostAnalytics, MemoryAnalyticsStores } from "./Analytics/AnalyticsHost.ts";
import { AnalyticsAnnouncementsLive } from "./Analytics/Announcements.ts";
import { ExternalSyncLive } from "./Analytics/ExternalSync.ts";
import { GoogleInsightsLive } from "./Analytics/GoogleInsights.ts";
import { MetaInsightsLive } from "./Analytics/MetaInsights.ts";
import type { ReadClaims } from "./Analytics/ReadClaims.ts";
import { SocialPlatformInsightsLive } from "./Analytics/SocialPlatformInsights.ts";
import { announcingSlot } from "./Announcing.ts";
import { assistantApis, hostAssistant } from "./Assistant/Host.ts";
import { NoticesLive as AssistantNoticesLive } from "./Assistant/NoticesLive.ts";
import { type KeyRows, MemoryKeyRows } from "./Assistant/ProviderKeys.ts";
import { OwnersLive } from "./Assistant/Rounds.ts";
import { AuditedLive } from "./AuditLogs/AuditedLive.ts";
import { type Auth, AuthLive, inMemorySecret } from "./Auth/Auth.ts";
import { MemoryAuthDatabase } from "./Auth/AuthDatabase.ts";
import { AuthenticatorLive } from "./Auth/Authenticator.ts";
import { AuthHandleLive } from "./Auth/AuthHandle.ts";
import { type AuthMail, MemoryAuthMail } from "./Auth/AuthMail.ts";
import { InvitationMailLive } from "./Auth/InvitationMailLive.ts";
import {
  type ApiKeySecretRows,
  ApiKeySecretsLive,
  MemoryApiKeySecretRows,
} from "./Auth/KeySecrets.ts";
import { type Memberships, MembershipsLive } from "./Auth/Memberships.ts";
import { BillingForRoomSlot, fillBillingForRoom, RoomLive } from "./Auth/RoomLive.ts";
import { SessionLive } from "./Auth/SessionLive.ts";
import { automationsEventSlot } from "./Automations/EventBridge.ts";
import {
  type AutomationsStores,
  hostAutomations,
  MemoryAutomationsStores,
} from "./Automations/Host.ts";
import {
  AutomationsActionsLive,
  AutomationsAdsActionsLive,
  AutomationsAnnouncementsLive,
  AutomationsApprovalsLive,
  AutomationsMeteringLive,
  AutomationsTriggersLive,
} from "./Automations/PortsLive.ts";
import { AnnouncementsLive as BillingAnnouncementsLive } from "./Billing/Announcements.ts";
import { BillingVault } from "./Billing/BillingVault.ts";
import { contractPorts } from "./Billing/ContractPorts.ts";
import { PartnersLive } from "./Billing/Partners.ts";
import { PricingLive } from "./Billing/PricingLive.ts";
import { RequestLinksLive } from "./Billing/RequestLinks.ts";
import { AnnouncementsLive as BlogsAnnouncementsLive } from "./Blogs/Announcements.ts";
import { hostBlogs } from "./Blogs/Host.ts";
import { MemorySiteFiles, type SiteFiles } from "./Blogs/SiteFiles.ts";
import { AnnouncementsLive as InboxAnnouncementsLive } from "./Inbox/Announcements.ts";
import { InboxGate } from "./Inbox/GateLive.ts";
import { hostInbox, inboxClients, MemoryInboxStores } from "./Inbox/Host.ts";
import { InboxMeter } from "./Inbox/InboxMeter.ts";
import { JournalDaysLive } from "./Legal/JournalDays.ts";
import { journaling, publishingContent, publishingServerContent } from "./Legal/Journaling.ts";
import { hostLegal } from "./Legal/LegalLive.ts";
import { LegalMemoryStores, type LegalStores } from "./Legal/Stores.ts";
import { AuthMailLive } from "./Mail/AuthMailLive.ts";
import type { Mailer } from "./Mail/Mailer.ts";
import { MailerLive } from "./Mail/MailerLive.ts";
import { MemoryMailer } from "./Mail/MemoryMailer.ts";
import { MediaAllowanceLive } from "./Media/AllowanceLive.ts";
import { AnnouncementsLive as MediaAnnouncementsLive } from "./Media/Announcements.ts";
import { attachmentsSlot } from "./Media/AttachmentsLive.ts";
import { NewAccountsSlot } from "./Notifications/NewAccounts.ts";
import { hostNotifications } from "./Notifications/NotificationsHost.ts";
import { PeopleLive } from "./Notifications/People.ts";
import { OutsideFromConfig, outsideInMemory, type OutsideServices } from "./Outside.ts";
import { PlatformCallsLive } from "./Platforms/Calls.ts";
import { ConnectFlowLive } from "./Platforms/Connect/ConnectFlow.ts";
import { LinkClientsLive } from "./Platforms/Connect/LinkClients.ts";
import {
  MemoryOAuthAppsRows,
  type OAuthAppsRows,
  OAuthAppsStoreLive,
} from "./Platforms/Connect/OAuthAppsStore.ts";
import { MemorySignInStore, type SignInStore } from "./Platforms/Connect/SignInStore.ts";
import { QuotaLedger } from "./Platforms/Google/Quota.ts";
import { fillMediaFiles } from "./Platforms/MediaFiles.ts";
import { PlatformHttpLive } from "./Platforms/PlatformHttp.ts";
import { ProductAnalytics } from "./ProductAnalytics/ProductAnalytics.ts";
import { adsAnswers, mediaAnswers, postAnswers, socialAccountAnswers } from "./Public/Answering.ts";
import { IdempotencyKeys, MemoryIdempotencyKeys } from "./Public/Idempotency.ts";
import { MemoryRateWindows, RateWindows } from "./Public/RateLimit.ts";
import { MemoryWorkspaceLimits, WorkspaceLimits } from "./Public/WorkspaceLimits.ts";
import {
  MonthlyAllowanceLive,
  PostClaimsLive,
  PublishingAllowanceLive,
} from "./Publishing/AllowanceLive.ts";
import { AnnouncementsLive as PublishingAnnouncementsLive } from "./Publishing/Announcements.ts";
import { type ClaimLedger, MemoryClaimLedger } from "./Publishing/ClaimLedger.ts";
import { DirectoryLive, LookUpLive, PostFactsLive } from "./Publishing/DirectoryLive.ts";
import { FeedReaderLive } from "./Publishing/Feeds/FeedReaderLive.ts";
import { FilesLive } from "./Publishing/FilesLive.ts";
import { LookupsLive } from "./Publishing/LookupsLive.ts";
import { fillOutgoing, OutgoingReaderSlot } from "./Publishing/OutgoingReader.ts";
import { PlatformLive, ResponderLive } from "./Publishing/PlatformLive.ts";
import { ReachLive } from "./Publishing/ReachLive.ts";
import { NoticesLive, WatchingLive, WebhooksLive } from "./Publishing/Reactions.ts";
import { MembersLive } from "./Publishing/RulePorts.ts";
import { ShortenerFromConfig } from "./Publishing/ShortenedText.ts";
import { VisitorCheckLive } from "./Publishing/VisitorCheckLive.ts";
import { SocialAccountsAllowanceLive } from "./SocialAccounts/AllowanceLive.ts";
import { AnnouncementsLive as SocialAccountsAnnouncementsLive } from "./SocialAccounts/Announcements.ts";
import { MemoryDataDeletions, type DataDeletions } from "./SocialAccounts/DataDeletions.ts";
import { SocialAccountsReturnOriginsLive } from "./SocialAccounts/ReturnOriginsLive.ts";
import { MemoryTokenRows, type TokenRows } from "./SocialAccounts/TokenRows.ts";
import { TokensLive } from "./SocialAccounts/TokensLive.ts";
import { TokenVaultLive } from "./SocialAccounts/TokenVault.ts";
import { AnnouncementsLive as WebhooksAnnouncementsLive } from "./Webhooks/Announcements.ts";
import { WebhooksMemoryStores, type WebhooksStores } from "./Webhooks/Stores.ts";
import { hostWebhooks, webhooksApis } from "./Webhooks/WebhooksLive.ts";
import { WebhookVault } from "./Webhooks/WebhookVault.ts";

const shortLinksModel = ShortLinks.layer(ShortLinksHandlers);
const auditLogsModel = AuditLogs.layer(AuditLogsHandlers);
const accessModel = Access.layer(AccessHandlers);
const billingModel = Billing.layer(BillingHandlers);
const socialAccountsModel = SocialAccounts.layer(SocialAccountsHandlers);
const mediaModel = Media.layer(MediaHandlers);
const publishingModel = Publishing.layer(PublishingHandlers);

/** Every staff Api the session judges as a staff surface. */
export const staffApis = [
  ShortLinksStaffApi,
  AuditLogsStaffApi,
  AccessStaffApi,
  BillingStaffApi,
  PublishingStaffApi,
  webhooksApis.staff,
  LegalStaffApi,
] as const;

/**
 * Every Api the session judges: their views and queries are reads, anything
 * else a change. A new model's Apis join it. No `-internal` Api is served,
 * but the social accounts' own, which the sign-in routes call with a
 * member's headers.
 */
export const servedApis = [
  ShortLinksApi,
  AuditLogsApi,
  AccessApi,
  BillingApi,
  SocialAccountsApi,
  SocialAccountsInternalApi,
  MediaApi,
  PublishingApi,
  InboxApi,
  AnalyticsApi,
  AdsApi,
  AutomationsApi,
  BlogsApi,
  webhooksApis.member,
  NotificationsApi,
  LegalApi,
  assistantApis.member,
  agentApis.member,
  ...staffApis,
] as const;

/**
 * One service out of a Layer that gives more, a model's host among them:
 * merged whole, a host's `Model.Internals` would be every other model's too.
 */
const onlyThe = <I, S, E, R>(tag: Context.Key<I, S>, layer: Layer.Layer<I, E, R>) =>
  Layer.effect(tag, tag).pipe(Layer.provide(layer));

/** What a platform gives every model: `Domain.InMemory`'s, or the cluster's. */
export type PlatformServices = Layer.Success<typeof Domain.InMemory>;

/** What every model's host is built over: the platform, the stores and what the models reach outside. */
type Shared = PlatformServices | Stores | OutsideServices;

/** Every store the models' projections write and the server's adapters keep. */
export type Stores =
  | LinkIndex
  | EntryIndex
  | StaffIndex
  | SocialAccountIndex
  | AssetIndex
  | PostIndex
  | TokenRows
  | OAuthAppsRows
  | ClaimLedger
  | SignInStore
  | DataDeletions
  | Layer.Success<typeof MemoryInboxStores>
  | Snapshots
  | ReadClaims
  | AdsStores
  | AutomationsStores
  | ArticleIndex
  | SiteFiles
  | WebhooksStores
  | NoticeIndex
  | LegalStores
  | KeyRows
  | ApiKeySecretRows
  | RateWindows
  | IdempotencyKeys
  | WorkspaceLimits;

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
 * client (and, with `PEAL_LEGAL_RETENTION`, keeps the legal journal's line
 * of a content command). `clients` are the long-lived in-process clients
 * the server's own code calls.
 *
 * What one model asks of another is a port the server implements with the
 * other model's in-process internal client, so the hosts are built in the
 * order they need each other:
 *
 * 1. access (over billing's room, handed later), then the session, then
 *    legal (its journal is under `Audited`), then the audit logs;
 * 2. billing; social accounts and media over billing;
 * 3. webhooks and notifications, which ask nothing of the rest; analytics
 *    over billing and the social accounts; the inbox over billing, access
 *    and the social accounts;
 * 4. publishing over all of them: its policies tell webhooks,
 *    notifications, the inbox and analytics what became of a post, and
 *    analytics counts the likes its follow-ups read;
 * 5. what reads publishing: blogs, ads, the assistant and the agent.
 *
 * Internal commands carry no session: the ports act as the system.
 *
 * `auth` is Better Auth over where it keeps accounts and sessions:
 * `AuthLive(PostgresAuthDatabase(url))` on the cluster, memory otherwise.
 * `outside` is what the models reach beyond the server (`Outside.ts`).
 */
export const hostPeal = <RP = never, RS = never>(
  platform: Layer.Layer<PlatformServices, unknown, RP>,
  stores: Layer.Layer<Stores, unknown, RS>,
  authLayer: Layer.Layer<Auth, unknown, Memberships>,
  outside: Layer.Layer<OutsideServices> = OutsideFromConfig,
  /**
   * The harness the AI processes' sessions run on: Pi on the server's
   * models (`ServerHarness`), unless a test gives one on a scripted model.
   */
  harness: typeof ServerHarness = ServerHarness,
) => {
  // One Layer value for every model: built once, so they share one platform.
  // What the platform and the stores require (the cluster's pool, its
  // providers) is the caller's: inside, `shared` needs nothing, so every
  // host's requirements are worked out on concrete services, and what is
  // returned asks the caller for it again (`outward`), checking that each
  // host was given everything else.
  const shared = Layer.mergeAll(platform, stores, outside) as unknown as Layer.Layer<
    Shared,
    unknown
  >;
  const automationsEvents = automationsEventSlot();
  const sharedWithEvents = Layer.merge(shared, automationsEvents.layer);
  const auth = authLayer;
  const outward = <A>(layer: Layer.Layer<A, unknown>): Layer.Layer<A, unknown, RP | RS> => layer;
  const productAnalyticsLayer = Layer.effect(ProductAnalytics, ProductAnalytics).pipe(
    Layer.provide(shared),
  );
  // Sign-in's hook for a new account, handed the notifications model's client once it is up.
  const newAccounts = NewAccountsSlot.pipe(Layer.provide(productAnalyticsLayer));
  // The access model alone, for the session's own reads of it.
  // Its invitations are emailed through sign-in's mail, which is built
  // after it (AuthHandle), and it asks billing for the plan's room (Room).
  // Its erasures reach every model hosted after it: handed their implementation once those are up (`fills`).
  const erasure = erasureSlot();
  // The keyed digests of invitees' addresses, which the access model compares (Access/InviteeAddresses.ts).
  const inviteeAddresses = InviteeAddressesLive(inMemorySecret);
  // Its own Vault seals each invitee's address under the invitation's key (Access/AccessVault.ts).
  const accessVault = AccessVault.pipe(Layer.provide(shared));
  const accessHost = accessModel.pipe(
    Layer.provide(accessVault),
    Layer.provide(
      Layer.mergeAll(shared, InvitationMailLive.pipe(Layer.provide(AuthHandleLive)), erasure.layer),
    ),
    Layer.provideMerge(RoomLive.pipe(Layer.provide(BillingForRoomSlot))),
    Layer.provideMerge(
      AddressingLive.pipe(Layer.provide(Layer.mergeAll(inviteeAddresses, accessVault))),
    ),
    // Whether its people open a partner account themselves (`PEAL_PARTNER_SELF_SERVICE`).
    Layer.provideMerge(PartneringLive),
  );
  const accessReads = AccessInternalApi.layerClientInProcess.pipe(Layer.provide(accessHost));
  // Better Auth asks the access model who is a member and who was invited.
  const signIn = auth.pipe(
    Layer.provide(
      MembershipsLive.pipe(Layer.provide(Layer.mergeAll(accessReads, inviteeAddresses))),
    ),
    Layer.provide(AuthHandleLive),
    Layer.provide(newAccounts),
  );
  const authenticator = AuthenticatorLive.pipe(
    Layer.provide(accessReads),
    Layer.provideMerge(signIn),
  );
  const session = SessionLive(servedApis, staffApis).pipe(Layer.provideMerge(authenticator));

  // The legal model: before `Audited`, whose journal lines it keeps.
  const legal = hostLegal(session, shared);
  const legalClient = LegalInternalApi.layerClientInProcess.pipe(Layer.provide(legal));

  const auditLogs = session.pipe(Layer.provideMerge(auditLogsModel), Layer.provide(shared));
  const recording = journaling([
    [PublishingApi, publishingContent],
    [PublishingInternalApi, publishingServerContent],
    MediaApi,
    InboxApi,
  ])(
    AuditedLive.pipe(
      Layer.provide(AuditLogsInternalApi.layerClientInProcess.pipe(Layer.provide(auditLogs))),
    ),
  ).pipe(
    Layer.provide(
      Layer.mergeAll(shared, session, JournalDaysLive.pipe(Layer.provide(legalClient))),
    ),
  );
  const member = Layer.mergeAll(session, recording);
  const shortLinks = member.pipe(Layer.provideMerge(shortLinksModel), Layer.provide(shared));
  const access = member.pipe(Layer.provideMerge(accessHost));

  // Billing tells the notifications (hosted after it) of a month's thresholds (`fills` below).
  const billingTelling = announcingSlot(BillingAnnouncements, "Billing");
  const billing = Layer.mergeAll(member, PricingLive).pipe(
    Layer.provideMerge(billingModel),
    Layer.provide(billingTelling.port),
    // The contract functions' provider, holders and acknowledgements (Billing/ContractPorts.ts).
    Layer.provide(
      contractPorts(inMemorySecret).pipe(
        Layer.provide(Layer.mergeAll(accessReads, AuthHandleLive)),
      ),
    ),
    // Billing's own Vault, for what a form's sender writes (Billing/BillingVault.ts).
    Layer.provide(BillingVault),
    Layer.provide(shared),
  );
  // Billing's client, with whose customer a workspace is beside it (`payerOf` bills a partner's customer with the partner).
  const billingClient = Layer.mergeAll(
    BillingInternalApi.layerClientInProcess.pipe(Layer.provide(billing)),
    PartnersLive.pipe(Layer.provide(accessReads)),
  );
  // The access model's room asks billing, which is hosted after it: handed its client once billing is up.
  const roomFill = fillBillingForRoom.pipe(
    Layer.provide(billingClient),
    Layer.provide(BillingForRoomSlot),
  );

  // The social accounts' tokens, one vault for their renewals, the gate's calls and the ads' connections.
  const vault = TokenVaultLive.pipe(Layer.provide(shared));
  const oauthApps = OAuthAppsStoreLive.pipe(Layer.provide(shared));
  // What the social accounts tell the models hosted after them (webhooks, notifications, the inbox,
  // analytics): handed its implementation once those are up (`fills` below).
  const socialAccountsTelling = announcingSlot(SocialAccountsAnnouncements, "SocialAccounts");
  // A connect link's return address is checked against its workspace's partner's origins (access).
  const socialAccounts = Layer.mergeAll(
    member,
    SocialAccountsReturnOriginsLive.pipe(Layer.provide(accessReads)),
  ).pipe(
    Layer.provideMerge(socialAccountsModel),
    Layer.provide(
      Layer.mergeAll(
        SocialAccountsAllowanceLive.pipe(Layer.provide(billingClient)),
        TokensLive.pipe(Layer.provide(Layer.mergeAll(vault, oauthApps))),
        socialAccountsTelling.port,
      ),
    ),
    Layer.provide(shared),
  );
  const socialAccountsClient = SocialAccountsInternalApi.layerClientInProcess.pipe(
    Layer.provide(socialAccounts),
  );

  // Media tells the webhooks (hosted after it) of its uploads, and the articles (hosted after it) of
  // its deletions: both handed their implementations once those are up (`fills` below).
  const mediaTelling = announcingSlot(MediaAnnouncements, "Media");
  const attachments = attachmentsSlot();
  const media = Layer.mergeAll(member, MediaAllowanceLive.pipe(Layer.provide(billingClient))).pipe(
    Layer.provideMerge(mediaModel),
    Layer.provide(Layer.mergeAll(attachments.layer, mediaTelling.port)),
    Layer.provide(shared),
  );
  const mediaClient = MediaInternalApi.layerClientInProcess.pipe(Layer.provide(media));

  // Webhooks: their endpoints, secrets and deliveries, over the guarded public client in `outside`.
  // The webhooks tell the notifications (hosted after them) of an endpoint's trouble (`fills` below).
  const webhooksTelling = announcingSlot(WebhooksAnnouncements, "Webhooks");
  const webhooks = hostWebhooks(
    member,
    sharedWithEvents,
    Layer.mergeAll(sharedWithEvents, webhooksTelling.port),
  );
  const webhooksClient = Layer.mergeAll(
    webhooksApis.internal.layerClientInProcess.pipe(Layer.provide(webhooks)),
    accessReads,
    productAnalyticsLayer,
  );

  // Notifications: told by the other models; reads people from Better Auth, mails through the outside's mailer.
  const notificationsHost = hostNotifications({
    shared,
    member,
    access: accessReads,
    socialAccounts: socialAccountsClient,
    people: PeopleLive.pipe(Layer.provide(AuthHandleLive)),
    mail: shared,
    newAccounts,
    secret: inMemorySecret,
  });
  const notificationsClient = Layer.merge(
    NotificationsInternalApi.layerClientInProcess.pipe(
      Layer.provide(notificationsHost.notifications),
    ),
    productAnalyticsLayer,
  );

  // Analytics: members only read it; it reads platforms through the social accounts' gate, X's reads metered by billing.
  const analyticsAnnouncements = AnalyticsAnnouncementsLive.pipe(Layer.provide(webhooksClient));
  const analyticsHost = hostAnalytics(
    shared,
    session,
    Layer.mergeAll(
      billingClient,
      socialAccountsClient,
      vault,
      oauthApps,
      analyticsAnnouncements,
      shared,
    ),
  );

  // The inbox: comments, reviews, mentions and messages, through the social accounts' gate.
  const inboxAnnouncements = InboxAnnouncementsLive.pipe(
    Layer.provide(Layer.mergeAll(webhooksClient, notificationsClient, automationsEvents.layer)),
  );
  const inbox = hostInbox(member).pipe(
    Layer.provide(
      Layer.mergeAll(
        sharedWithEvents,
        billingClient,
        socialAccountsClient,
        accessReads,
        vault,
        oauthApps,
        inboxAnnouncements,
      ),
    ),
  );
  const inboxClient = inboxClients(inbox);

  const claims = PostClaimsLive.pipe(
    Layer.provide(billingClient),
    Layer.provide(OutgoingReaderSlot),
    Layer.provide(shared),
  );
  const allowance = PublishingAllowanceLive.pipe(Layer.provide(claims));
  // What the social accounts and media models know of what a post names, for the platforms' rules.
  const shortLinksClient = ShortLinksInternalApi.layerClientInProcess.pipe(
    Layer.provide(shortLinks),
  );
  const facts = PostFactsLive.pipe(
    Layer.provide(Layer.mergeAll(socialAccountsClient, mediaClient, shortLinksClient)),
  );
  // The platforms, through the social accounts' gate, for posts, their changes and their follow-ups.
  const platformCalls = PlatformCallsLive.pipe(
    Layer.provide(Layer.mergeAll(socialAccountsClient, vault, oauthApps)),
    Layer.provide(shared),
  );
  // What publishing tells the other models of a post's rounds.
  const told = Layer.mergeAll(
    WebhooksLive.pipe(
      Layer.provide(Layer.mergeAll(webhooksClient, socialAccountsClient, automationsEvents.layer)),
    ),
    NoticesLive.pipe(Layer.provide(notificationsClient)),
    WatchingLive.pipe(
      Layer.provide(Layer.mergeAll(inboxClient, analyticsHost.clients, socialAccountsClient)),
    ),
    PublishingAnnouncementsLive.pipe(
      Layer.provide(
        Layer.mergeAll(
          webhooksClient,
          notificationsClient,
          inboxClient,
          analyticsHost.clients,
          socialAccountsClient,
          automationsEvents.layer,
        ),
      ),
    ),
  );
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
        PlatformLive.pipe(
          Layer.provide(
            Layer.mergeAll(
              platformCalls,
              ShortenerFromConfig.pipe(Layer.provide(shortLinksClient)),
            ),
          ),
        ),
        ResponderLive.pipe(Layer.provide(platformCalls)),
        FilesLive.pipe(Layer.provide(mediaClient)),
        DirectoryLive.pipe(Layer.provide(facts)),
        // What the composer asks a social account's platform, through its gate.
        LookupsLive.pipe(Layer.provide(platformCalls)),
        // What this server can do on each platform: later parts, edits, deletions.
        ReachLive.pipe(Layer.provide(platformCalls)),
        MembersLive.pipe(Layer.provide(accessReads)),
        analyticsHost.likes,
        FeedReaderLive,
        told,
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
        Layer.mergeAll(
          PublishingInternalApi.layerClientInProcess,
          PublishingApi.layerClientInProcess,
        ).pipe(Layer.provide(publishingCore)),
      ),
      Layer.provide(OutgoingReaderSlot),
    ),
  );
  const publishingInternal = PublishingInternalApi.layerClientInProcess.pipe(
    Layer.provide(publishing),
  );

  // Blogs: articles on the workspace's sites, through the same gate, read as publishing reads approvals.
  const blogsHost = hostBlogs({
    platform: shared,
    services: Layer.mergeAll(
      billingClient,
      socialAccountsClient,
      mediaClient,
      accessReads,
      vault,
      oauthApps,
      BlogsAnnouncementsLive.pipe(Layer.provide(webhooksClient)),
    ),
    member,
    publishing,
  });

  // Ads: a post boosted through publishing's hold, at the operator's networks.
  const adsHost = hostAds({
    shared,
    member,
    // Its posts through publishing; what became of a boost told to the webhooks and notifications.
    posts: Layer.mergeAll(
      AdsPostsLive.pipe(Layer.provide(Layer.mergeAll(publishingInternal, socialAccountsClient))),
      AdsAnnouncementsLive.pipe(
        Layer.provide(Layer.mergeAll(webhooksClient, notificationsClient, automationsEvents.layer)),
      ),
    ),
    vault,
    adapters: shared,
    modes: shared,
    // The ads' gate is the outside's: the cluster's `AdGate` on the server.
    gate: shared,
    // The post a boost's ad shows, as publishing and the social accounts have it.
    promoted: AdsPromotedPostsLive.pipe(
      Layer.provide(Layer.mergeAll(publishingInternal, socialAccountsClient, vault)),
    ),
    // Billing's managed ads: a boost refused while the meter is paused, each running ad counted once a month by the sweep.
    managed: ManagedAdsLive.pipe(Layer.provide(billingClient)),
  });

  // Automations: event/scheduled automations, sequences, workflows, ad rules, controls & approvals.
  const automationsPorts = Layer.mergeAll(
    AutomationsActionsLive.pipe(Layer.provide(shared)),
    AutomationsTriggersLive.pipe(Layer.provide(shared)),
    AutomationsAdsActionsLive.pipe(Layer.provide(shared)),
    AutomationsMeteringLive.pipe(Layer.provide(billingClient)),
    AutomationsAnnouncementsLive.pipe(Layer.provide(webhooksClient)),
    AutomationsApprovalsLive,
  );
  const automationsHost = hostAutomations({
    shared,
    member,
    ports: automationsPorts,
  });

  // The writing assistant, metered by billing, telling a generation's end through notifications.
  // What it makes kept in media as the member who asked, read through access as they are now.
  const assistant = hostAssistant(
    member,
    shared,
    billingClient,
    Layer.mergeAll(media, accessReads),
    {
      notices: AssistantNoticesLive.pipe(Layer.provide(notificationsClient)),
    },
  );
  const aiNeeds = <A, E, R>(layer: Layer.Layer<A, E, R>) =>
    layer.pipe(
      Layer.provide(assistant.keys),
      Layer.provide(assistant.host),
      Layer.provide(OwnersLive),
      Layer.provide(accessReads),
    );
  // The agent: its sessions draft and ask, and a person approves, through publishing as them.
  const agentHost = hostAgent(member, shared, accessReads, publishing, aiNeeds(harness));
  const agent = aiNeeds(agentHost.agent);

  /**
   * The ports of models hosted before the models they tell, handed their
   * implementations now that every model is up. Built with the models and
   * with the clients: a policy that tells waits until then.
   */
  const fills = Layer.mergeAll(
    erasure.fill.pipe(
      Layer.provide(
        Layer.mergeAll(
          shared,
          publishingInternal,
          inboxClient,
          webhooksClient,
          mediaClient,
          notificationsClient,
          socialAccountsClient,
          legalClient,
          billingClient,
          analyticsHost.clients,
          blogsHost.clients,
          adsHost.tokens,
          automationsHost.internal,
          aiNeeds(agentHost.internal),
          AuthHandleLive,
        ),
      ),
    ),
    webhooksTelling.fill(WebhooksAnnouncementsLive.pipe(Layer.provide(notificationsClient))),
    billingTelling.fill(BillingAnnouncementsLive.pipe(Layer.provide(notificationsClient))),
    mediaTelling.fill(MediaAnnouncementsLive.pipe(Layer.provide(webhooksClient))),
    attachments.fill.pipe(Layer.provide(Layer.mergeAll(shared, blogsHost.clients))),
    socialAccountsTelling.fill(
      SocialAccountsAnnouncementsLive.pipe(
        Layer.provide(
          Layer.mergeAll(
            shared,
            webhooksClient,
            notificationsClient,
            inboxClient,
            analyticsHost.clients,
            automationsEvents.layer,
          ),
        ),
      ),
    ),
    automationsEvents.fill(automationsHost.bridge),
    // The social accounts' adapters read files through media's client, handed it once media is up.
    fillMediaFiles.pipe(Layer.provide(Layer.mergeAll(mediaClient, shared))),
  );

  const connectFlow = ConnectFlowLive.pipe(
    Layer.provide(Layer.mergeAll(shared, vault, oauthApps, accessReads)),
  );
  const externalSync = ExternalSyncLive.pipe(
    Layer.provide(
      Layer.mergeAll(
        analyticsHost.clients,
        platformCalls,
        billingClient,
        analyticsAnnouncements,
        shared,
      ),
    ),
  );
  const platformHttp = PlatformHttpLive.pipe(Layer.provide(shared));
  const metaInsights = MetaInsightsLive.pipe(
    Layer.provide(Layer.mergeAll(platformCalls, platformHttp, shared)),
  );
  const googleInsights = GoogleInsightsLive.pipe(
    Layer.provide(Layer.mergeAll(platformCalls, platformHttp, shared)),
  );
  const socialPlatformInsights = SocialPlatformInsightsLive.pipe(
    Layer.provide(Layer.mergeAll(platformCalls, platformHttp, shared)),
  );
  const clients = Layer.mergeAll(
    Layer.mergeAll(
      ShortLinksInternalApi.layerClientInProcess,
      ShortLinksApi.layerClientInProcess,
    ).pipe(Layer.provide(shortLinks)),
    Layer.mergeAll(
      AuditLogsInternalApi.layerClientInProcess,
      AuditLogsApi.layerClientInProcess,
    ).pipe(Layer.provide(auditLogs)),
    Layer.mergeAll(AccessInternalApi.layerClientInProcess, AccessApi.layerClientInProcess).pipe(
      Layer.provide(access),
    ),
    Layer.mergeAll(billingClient, BillingApi.layerClientInProcess.pipe(Layer.provide(billing))),
    Layer.mergeAll(
      socialAccountsClient,
      SocialAccountsApi.layerClientInProcess.pipe(Layer.provide(socialAccounts)),
    ),
    Layer.mergeAll(mediaClient, MediaApi.layerClientInProcess.pipe(Layer.provide(media))),
    Layer.mergeAll(
      PublishingInternalApi.layerClientInProcess,
      PublishingApi.layerClientInProcess,
    ).pipe(Layer.provide(publishing)),
    // What the public API's commands answer with: what the caller just changed (`Public/Answering.ts`).
    postAnswers(publishing),
    mediaAnswers(media),
    socialAccountAnswers(socialAccounts),
    adsAnswers(adsHost.ads),
    Layer.mergeAll(
      webhooksClient,
      webhooksApis.member.layerClientInProcess,
      webhooksApis.staff.layerClientInProcess,
    ).pipe(Layer.provide(webhooks)),
    // The webhooks' vault, which the routes that issue an endpoint's secret use (the vault alone: a
    // model's host merged here would leave every client reading its model).
    onlyThe(WebhookVault, webhooks),
    notificationsHost.clients,
    analyticsHost.clients,
    externalSync,
    metaInsights,
    googleInsights,
    socialPlatformInsights,
    inboxClient,
    blogsHost.clients,
    adsHost.clients,
    automationsHost.clients,
    automationsEvents.layer,
    // Managed ads billing room, network reaching, serial gate, insights, and alert dismissals for Public Ads API.
    onlyThe(ManagedAds, adsHost.sweeping),
    onlyThe(AdsReaching, adsHost.sweeping),
    onlyThe(AdsGate, adsHost.sweeping),
    onlyThe(AdsInsights, adsHost.sweeping),
    onlyThe(AlertDismissals, adsHost.sweeping),
    onlyThe(StagedChanges, adsHost.sweeping),
    onlyThe(LeadMetadata, adsHost.sweeping),
    onlyThe(ConversionDedup, adsHost.sweeping),
    legalClient,
    LegalApi.layerClientInProcess.pipe(Layer.provide(legal)),
    LegalStaffApi.layerClientInProcess.pipe(Layer.provide(legal)),
    aiNeeds(assistant.clients),
    // The provider keys the assistant's provider route seals with.
    assistant.keys,
    // Sealed workspace API key secrets for Quickstart copy (`GET /api/keys/:keyId/secret`).
    ApiKeySecretsLive.pipe(Layer.provide(shared)),
    // The images, voice-overs and transcripts the assistant's routes make.
    assistant.making,
    // The public API's rate limit counts in the stores' windows.
    onlyThe(RateWindows, shared),
    // The public API's idempotency key payload fingerprints.
    onlyThe(IdempotencyKeys, shared),
    // The limits staff set for one workspace, which the rate limit and the staff's page read.
    onlyThe(WorkspaceLimits, shared),
    // Publishing's post index, so analytics' public routes can filter posts by tags without needing post:read.
    onlyThe(PostIndex, shared),
    aiNeeds(agentHost.clients),
    OwnersLive,
    session,
    vault,
    oauthApps,
    connectFlow,
    platformCalls,
    outside,
    roomFill,
    // The signer of the contract requests' links, which their routes read.
    RequestLinksLive(inMemorySecret),
    // The keyed digests the invitation routes find and accept invitations by.
    inviteeAddresses,
    fills,
  );
  /**
   * What the routes beside the Domain protocol run with: the platforms'
   * sign-in (its sealed state, the vault, the adapters), a connect link's
   * client acting as the link, the inbox's events (its stores and
   * settings), the unsubscribe link's signer.
   */
  /**
   * What the scheduled jobs (`Jobs.ts`) run with: the stores, the inbox's
   * client and the gate its sweeps read through, the ads' sweep's reach,
   * the webhooks' vault and the client its settling asks the model with,
   * publishing's internal client the posts index's first lines are read with.
   */
  const jobs = Layer.mergeAll(
    shared,
    publishingInternal,
    billingClient,
    inboxClient,
    inboxAnnouncements,
    onlyThe(InboxGate, inbox),
    onlyThe(InboxMeter, inbox),
    onlyThe(QuotaLedger, inbox),
    adsHost.sweeping,
    automationsHost.execution,
    externalSync,
    webhooksClient,
    onlyThe(WebhookVault, webhooks),
  );
  const serving = Layer.mergeAll(
    connectFlow,
    AdsSignInLive.pipe(
      Layer.provide(Layer.mergeAll(shared, vault, adsHost.sweeping, adsHost.clients)),
    ),
    LinkClientsLive.pipe(Layer.provide(socialAccounts)),
    // The gate, for a platform's read a route makes (TikTok's creator).
    platformCalls,
    notificationsHost.routes,
    jobs,
  );
  /** The access model's host, with billing's client handed to its room. */
  const accessWithRoom = Layer.merge(access, roomFill);
  /** Every model, hosted: what a runner of the pool loads. */
  const models = Layer.mergeAll(
    shortLinks,
    auditLogs,
    accessWithRoom,
    billing,
    socialAccounts,
    media,
    publishing,
    webhooks,
    notificationsHost.notifications,
    analyticsHost.analytics,
    inbox,
    blogsHost.blogs,
    adsHost.ads,
    automationsHost.automations,
    legal,
    assistant.assistant,
    agent,
    fills,
  );
  return {
    shortLinks: outward(shortLinks),
    auditLogs: outward(auditLogs),
    access: outward(accessWithRoom),
    billing: outward(billing),
    socialAccounts: outward(socialAccounts),
    media: outward(media),
    publishing: outward(publishing),
    webhooks: outward(webhooks),
    notifications: outward(notificationsHost.notifications),
    analytics: outward(analyticsHost.analytics),
    inbox: outward(inbox),
    blogs: outward(blogsHost.blogs),
    ads: outward(adsHost.ads),
    automations: outward(automationsHost.automations),
    legal: outward(legal),
    assistant: outward(assistant.assistant),
    agent: outward(agent),
    clients: outward(clients),
    models: outward(models),
    serving: outward(serving),
    jobs: outward(jobs),
  };
};

/** Every store in memory. */
export const MemoryStores = Layer.mergeAll(
  MemoryLinkIndex,
  MemoryEntryIndex,
  MemoryStaffIndex,
  MemorySocialAccountIndex,
  MemoryAssetIndex,
  MemoryPostIndex,
  MemoryTokenRows,
  MemoryOAuthAppsRows,
  MemoryClaimLedger,
  MemorySignInStore,
  MemoryDataDeletions,
  MemoryInboxStores,
  MemoryAnalyticsStores,
  MemoryAdsStores,
  MemoryAutomationsStores,
  MemoryArticleIndex,
  MemorySiteFiles,
  WebhooksMemoryStores,
  MemoryNoticeIndex,
  LegalMemoryStores,
  MemoryKeyRows,
  MemoryApiKeySecretRows,
  MemoryRateWindows,
  MemoryIdempotencyKeys,
  MemoryWorkspaceLimits,
);

/**
 * Everything in memory: what the tests and `bun run dev` run. A fresh set of
 * models, and a fresh Better Auth store, each time it is called. `mail` is
 * sign-in's mail, `mailer` the notifications' (both kept in memory unless
 * given).
 */
export const pealInMemory = <E = never>(
  options: {
    readonly mail?: Layer.Layer<AuthMail>;
    readonly mailer?: Layer.Layer<Mailer>;
    readonly productAnalytics?: Layer.Layer<ProductAnalytics, E>;
  } = {},
) => {
  const memory = InMemory.make();
  const host = hostPeal(
    memory.layer,
    MemoryStores,
    AuthLive(MemoryAuthDatabase, {
      secret: inMemorySecret,
      requireEmailVerification: false,
      rateLimit: false,
      mail: options.mail ?? MemoryAuthMail,
    }),
    outsideInMemory({
      ...(options.mailer === undefined ? {} : { mailer: options.mailer }),
      ...(options.productAnalytics === undefined
        ? {}
        : { productAnalytics: options.productAnalytics }),
    }),
  );
  // Drain every model's initial empty backfill before callers run commands with
  // `consistency: "strong"`, so views are already marked complete on first write.
  const waitIdle: Effect.Effect<void> = Effect.flatMap(memory.control.idle, (isIdle) =>
    isIdle ? Effect.void : Effect.yieldNow.pipe(Effect.andThen(waitIdle)),
  );
  const settled = Layer.effectDiscard(memory.control.drain.pipe(Effect.andThen(waitIdle)));
  const ready = <A, E, R>(layer: Layer.Layer<A, E, R>): Layer.Layer<A, E, R> =>
    settled.pipe(Layer.provideMerge(layer));
  return {
    ...host,
    clients: ready(host.clients),
    models: ready(host.models),
    serving: ready(host.serving),
  };
};

/** Whether the local entry has a mail server to send through: `RESEND_API_KEY` or `SMTP_URL`. */
const mailConfigured = Effect.gen(function* () {
  const resend = yield* Config.option(Config.String("RESEND_API_KEY"));
  const smtp = yield* Config.option(Config.String("SMTP_URL"));

  return Option.isSome(resend) || Option.isSome(smtp);
});

/**
 * The local entry's sign-in mail: through the mailer the settings name
 * (Resend with `RESEND_API_KEY`, else the SMTP server `SMTP_URL` names,
 * such as the development stack's Mailpit) when either is set, and kept in
 * memory otherwise, so `bun run dev` runs with nothing else started.
 */
export const LocalMail = Layer.unwrap(
  Effect.map(mailConfigured, (configured) =>
    configured ? AuthMailLive.pipe(Layer.provide(MailerLive), Layer.orDie) : MemoryAuthMail,
  ),
).pipe(Layer.orDie);

/** The local entry's notifications mail: the same choice as {@link LocalMail}, the in-memory one otherwise. */
export const LocalMailer: Layer.Layer<Mailer> = Layer.unwrap(
  Effect.map(mailConfigured, (configured) =>
    configured ? MailerLive.pipe(Layer.orDie) : MemoryMailer,
  ),
).pipe(Layer.orDie);
