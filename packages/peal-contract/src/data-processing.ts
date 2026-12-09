// What Peal does with personal data, in one place: each category it
// processes, why, on which legal basis, for how long and where it came
// from; who receives it; and the rights over it. The export's `about` block
// (GET /api/me/export), the privacy policy's retention table (peal-site)
// and the docs' retention figures (peal-docs) are all written from it, and
// tests compare each period with the rule that enforces it
// (packages/peal-server/test/BackupRetention.test.ts), or the rule reads it from here
// (the Telemetry stack's datasets, packages/peal-stacks/stages/telemetry/src/Settings.ts),
// so none can drift.
//
// It describes the software. What depends on who runs it (the controller,
// its sub-processors, its supervisory authority) is the operator's to
// declare: see `PEAL_PRIVACY_DECLARATION_FILE`.

/** The languages the registry is written in: the app's. */
export const processingLocales = ["en", "fr"] as const;

export type ProcessingLocale = (typeof processingLocales)[number];

/** A sentence in each language. */
export type ProcessingText = Readonly<Record<ProcessingLocale, string>>;

/**
 * How long each kind of record is kept. Each is the figure a rule or a
 * setting enforces, which a test compares it with:
 *
 * - `activityLog`: a workspace's log of who changed what
 *   (`activity/domain/activity-retention.ts`);
 * - `agentChats`: a person's chat with the agent, from its last message
 *   (`agent/domain/run-limits.ts`, `chatRetentionDays`);
 * - `analytics` and the platforms' own caps (`analyticsLinkedIn`,
 *   `analyticsPinterest`, `analyticsGoogleBusiness`), and
 *   `analyticsDisconnected`: the figures the platforms report
 *   (`analytics/domain/analytics-retention.ts`);
 * - `adInsights`, `adAuditTrail`: each day of an ad's numbers, and each
 *   line of the ads audit trail (`ads/domain/insight-retention.ts`);
 * - `auditLog`, `banRecords`, `banPastEnd`: the staff audit log
 *   (`staff/domain/audit-retention.ts`);
 * - `legalIdentity`, `legalAccount`, `legalConnections`,
 *   `legalDisclosures`: what French law has a host keep
 *   (`legal/domain/legal-retention.ts`);
 * - `requirementMemory`, `transferOffers`: a payment method staff
 *   required of a person, and an offer to hand a workspace over
 *   (`billing/domain/requirement-memory.ts`, `account-transfer.ts`). The
 *   requirement is kept by the same keyed pseudonym of the address as a
 *   trial and a ban are (`Pseudonyms.ofEmail`): one purpose, keeping one
 *   person from coming back as another to abuse the service;
 * - `contracts`, `trialMemory`: orders, withdrawals, requests to cancel
 *   or withdraw, and trials (`billing/domain/contract-retention.ts`,
 *   `trial-memory.ts`);
 * - `inboxMessages`: each direct message from when it was sent, and a
 *   conversation from its last message (`engagement/domain/conversation.ts`,
 *   `conversationsKeptFor`);
 * - `inboxReviews`: a review of a location, from when it was written or
 *   last changed (`engagement/domain/review.ts`, `reviewsKeptFor`: Google
 *   lets what its API gives be stored 30 days at most);
 * - `webhookDeliveries`: a webhook endpoint's delivery log
 *   (`webhooks/domain/delivery-policy.ts`);
 * - `usageDays`: each workspace's usage counts, day by day
 *   (`billing/domain/usage-meter.ts`);
 * - `partnerUsageDays`: a partner account's daily counts of its workspaces
 *   and their channels (`workspace/domain/partner-usage-retention.ts`);
 * - `shortLinkClicks`: each short link's clicks, day by day
 *   (`shortlinks/domain/click-retention.ts`);
 * - `reviewVisitorNames`: what people without an
 *   account leave on a review link, and the link's own record, which goes
 *   with the names (`review/domain/review-retention.ts`);
 * - `idempotencyKeys`: the keys of the requests that make a post in one
 *   call (`publishing/domain/idempotency.ts`), and of those that make a
 *   partner's workspace (`workspace/domain/idempotency.ts`);
 * - `apiIdempotency`: the answer a public API request's idempotency record
 *   keeps to give back to the same request sent again
 *   (`peal-server/src/Public/Idempotency.ts`, whose hourly purge removes it);
 * - `apiIdempotencyRecord`: that record itself, digests only, kept as long
 *   as the domain's receipts so another payload under the key stays
 *   refused (the same purge deletes it);
 * - `connectLinks`: a connect link, once it is over
 *   (`channels/domain/connect-link.ts`);
 * - `quotaLedger`: each day of the server's counts of a platform's daily
 *   quota, LinkedIn's calls by member among them
 *   (`publishing/domain/quota-retention.ts`);
 * - `erasureLedger`: the record of deletions kept outside the database
 *   (`workspace/domain/erasure-ledger.ts`), a little longer than `backups`;
 * - `exportLinks`: the links an export gives to media files;
 * - `productAnalytics`: each product analytics event, at the provider: the
 *   period of the plan Peal uses (PostHog keeps an event a year on it);
 *   nothing in the server enforces it;
 * - `sessionRecordings`: each recording of a web app session, at the
 *   provider: the longest its free plan keeps one; nothing in the server
 *   enforces it;
 * - `siteConsent`: the answer to the consent notice of the site, the docs
 *   and the blog, and the cookie that follows a visitor who allowed it,
 *   both enforced by the cookies' own lifetime (peal-ui's
 *   `lib/site/consent`);
 * - `supportConversations`: a conversation in the support chat, at its
 *   provider (Crisp), from its last message: three years, the period the
 *   CNIL gives for contacts with customers and prospects; the operator's
 *   staff delete older ones, as nothing in the server can; and
 *   `supportCookie`, the cookie that names a visitor's conversation, which
 *   peal-ui's launcher sets Crisp to keep that long (`lib/support/crisp`);
 * - `serverLogs`, `traces`, `metrics`: Axiom's datasets, one per signal
 *   and stage (`packages/peal-stacks/stages/telemetry`, whose test fails when a
 *   dataset keeps anything longer than these);
 * - `backups`: the App stack's pgBackRest
 *   (`peal-server/src/Docker/Postgres.ts`, its scheduler in `Backups.ts`):
 *   four weekly full backups, which hold deleted data 5 weeks at most.
 */
export const retentionPeriods = {
  activityLog: { days: 90 },
  adAuditTrail: { days: 396 },
  adInsights: { days: 396 },
  agentChats: { days: 90 },
  analytics: { days: 730 },
  analyticsDisconnected: { days: 7 },
  analyticsGoogleBusiness: { days: 30 },
  analyticsLinkedIn: { days: 365 },
  analyticsPinterest: { days: 90 },
  apiIdempotency: { hours: 24 },
  apiIdempotencyRecord: { days: 30 },
  auditLog: { months: 12 },
  backups: { weeks: 5 },
  banPastEnd: { months: 12 },
  banRecords: { years: 5 },
  connectLinks: { days: 30 },
  contracts: { years: 5 },
  erasureLedger: { days: 42 },
  exportLinks: { days: 7 },
  idempotencyKeys: { hours: 24 },
  inboxAfterCollection: { days: 30 },
  inboxMessages: { days: 30 },
  inboxReviews: { days: 29 },
  inboxWindow: { days: 30 },
  invoices: { years: 10 },
  legalAccount: { years: 1 },
  legalConnections: { years: 1 },
  legalDisclosures: { years: 5 },
  legalIdentity: { years: 5 },
  metrics: { days: 30 },
  partnerUsageDays: { days: 400 },
  productAnalytics: { years: 1 },
  quotaLedger: { days: 7 },
  requirementMemory: { years: 2 },
  reviewVisitorNames: { months: 24 },
  serverLogs: { days: 30 },
  sessionRecordings: { days: 30 },
  shortLinkClicks: { days: 400 },
  siteConsent: { days: 183 },
  supportConversations: { years: 3 },
  supportCookie: { days: 183 },
  traces: { days: 14 },
  transferOffers: { days: 7 },
  trialMemory: { years: 2 },
  usageDays: { days: 400 },
  webhookDeliveries: { days: 30 },
} as const;

const p = retentionPeriods;

// "1 year", "5 years"; "1 an", "5 ans".
const years = (count: number): ProcessingText => ({
  en: count === 1 ? "1 year" : `${count} years`,
  fr: count === 1 ? "1 an" : `${count} ans`,
});

/**
 * When a category applies: on every server, on one that bills (Stripe is
 * set), or on one that keeps what French law has a host keep
 * (`PEAL_LEGAL_RETENTION`).
 */
export type ProcessingCondition = "always" | "billing" | "legalRetention";

/** A category of personal data, and what GDPR Article 15(1) says of it. */
export interface ProcessingCategory {
  /** When the server processes it at all. */
  readonly applies: ProcessingCondition;
  /** What it holds. */
  readonly data: ProcessingText;
  readonly id: string;
  /** The legal basis of the processing (GDPR Article 6(1)). */
  readonly legalBasis: ProcessingText;
  /** What the category is called, as the policy's tables head it. */
  readonly name: ProcessingText;
  /**
   * Whether its period is the production stack's rather than the server's
   * own: an operator who runs another stack states its own instead.
   */
  readonly operatorSet: boolean;
  /** What it is processed for. */
  readonly purposes: ProcessingText;
  /** How long it is kept, or what decides it. */
  readonly retention: ProcessingText;
  /** Where it came from. */
  readonly source: ProcessingText;
}

const contract: ProcessingText = {
  en: "Performance of a contract (GDPR Article 6(1)(b))",
  fr: "Exécution d’un contrat (RGPD, article 6, paragraphe 1, point b)",
};

/**
 * Every category of personal data the software processes. The privacy
 * policy's retention table has one row for each, `name` then `retention`,
 * in this order.
 */
export const processingRegister: readonly ProcessingCategory[] = [
  {
    applies: "always",
    data: {
      en: "Your name, email address, language, sign-in methods (your password, stored hashed, and, with two-step verification, your authenticator app’s key and your recovery codes, stored encrypted; or your identifier at a sign-in provider, Google or the provider your server’s operator set, never a token of it) and sessions; the workspaces you belong to, your role in each, and the invitations you send or receive; whether you allow the web app to link what you do in it to your account and to record your sessions, and when you chose",
      fr: "Vos nom, adresse e-mail, langue, moyens de connexion (votre mot de passe, conservé haché, et, avec la validation en deux étapes, la clé de votre application d’authentification et vos codes de secours, conservés chiffrés ; ou votre identifiant auprès d’un fournisseur de connexion, Google ou celui que l’exploitant de votre serveur a choisi, jamais un de ses jetons) et sessions ; les espaces de travail dont vous êtes membre, votre rôle dans chacun et les invitations envoyées ou reçues ; si vous autorisez l’application web à relier ce que vous y faites à votre compte et à enregistrer vos sessions, et la date de votre choix",
    },
    id: "account",
    legalBasis: contract,
    name: {
      en: "Account and workspace data",
      fr: "Données de compte et d’espace de travail",
    },
    operatorSet: false,
    purposes: {
      en: "Provide the service: your account, your workspaces and their members",
      fr: "Fournir le service : votre compte, vos espaces de travail et leurs membres",
    },
    retention: {
      en: "As long as your account exists: closing it erases them at once. Your authenticator app’s key and your recovery codes are deleted as soon as two-step verification is turned off. A workspace’s own data is erased when the workspace is deleted",
      fr: "Tant que votre compte existe : sa fermeture les efface aussitôt. La clé de votre application d’authentification et vos codes de secours sont supprimés dès que la validation en deux étapes est désactivée. Les données propres à un espace de travail sont effacées à sa suppression",
    },
    source: {
      en: "You, when you sign up and use the service; for an invitation, the member who invited you, who gave your email address; when you sign in with a sign-in provider, that provider, which gives your name, your email address and whether it confirmed it",
      fr: "Vous, à l’inscription et en utilisant le service ; pour une invitation, le membre qui vous a invité, qui a donné votre adresse e-mail ; quand vous vous connectez avec un fournisseur de connexion, ce fournisseur, qui donne votre nom, votre adresse e-mail et s’il l’a confirmée",
    },
  },
  {
    applies: "always",
    data: {
      en: "The posts, media and schedules of your workspaces, the tags, signatures, channel sets, queues and default options they save to write and file posts, the rules that repeat a post, with their text variants and who started each, the rules that comment under or repost a post once it has enough likes, with their comment, who started and approved each and what each did, and the web feeds they follow (each feed’s address, title, channels, queue and template, and who added it, with a digest of each item it read, never what the item said), the articles they write for their websites (each one's title, body, excerpt, tags, categories and featured image, what the site made of it and its address there, and who wrote it), the names they give their channels, the name each media file had where it came from (on the device it was uploaded from, or at the end of the address it was imported from), what was read of each file (its type, size, dimensions, duration, or a document’s number of pages), the comments members write on posts and the approvals they ask for and decide, the history of each publication, how each post was created and scheduled (in the app, with an API key or through an application you connected, with its name, and by which member), and the figures the platforms report for your posts and for the accounts you connected (their followers, and their views where the platform counts them, day by day); for a post made in one call with an idempotency key, a digest of that key and of its request, never either; and, for each channel a post goes to, a fingerprint of what each channel receives (a digest of its text and media), which keeps the same post from going out twice by mistake",
      fr: "Les publications, médias et planifications de vos espaces de travail, les étiquettes, signatures, groupes de canaux, files d’attente et options par défaut qu’ils enregistrent pour écrire et classer les publications, les règles qui répètent une publication, avec leurs variantes de texte et qui a lancé chacune, les règles qui commentent ou repartagent une publication une fois qu’elle a assez de mentions J’aime, avec leur commentaire, qui a lancé et approuvé chacune et ce que chacune a fait, et les flux web qu’ils suivent (l’adresse, le titre, les canaux, la file d’attente et le modèle de chaque flux, et qui l’a ajouté, avec une empreinte de chaque élément lu, jamais ce que l’élément disait), les articles qu’ils écrivent pour leurs sites web (le titre, le corps, l’extrait, les étiquettes, les catégories et l’image mise en avant de chacun, ce qu’en a fait le site et son adresse là-bas, et qui l’a écrit), les noms qu’ils donnent à leurs canaux, le nom que chaque fichier média avait là d’où il vient (sur l’appareil d’où il a été envoyé, ou à la fin de l’adresse d’où il a été importé), ce qui a été lu de chaque fichier (son type, sa taille, ses dimensions, sa durée, ou le nombre de pages d’un document), les commentaires que les membres écrivent sur les publications et les approbations qu’ils demandent et décident, l’historique de chaque mise en ligne, la façon dont chaque publication a été créée et programmée (dans l’application, avec une clé d’API ou par une application que vous avez connectée, avec son nom, et par quel membre), et les chiffres que les plateformes communiquent pour vos publications et pour les comptes que vous avez connectés (leurs abonnés, et leurs vues quand la plateforme les compte, jour par jour) ; pour une publication créée en un appel avec une clé d’idempotence, une empreinte de cette clé et de sa requête, jamais l’une ni l’autre ; et, pour chaque canal où part une publication, une empreinte de ce que le canal reçoit (un condensé de son texte et de ses médias), qui évite qu’une même publication parte deux fois par erreur",
    },
    id: "content",
    legalBasis: contract,
    name: {
      en: "Content and performance data",
      fr: "Contenus et données de performance",
    },
    operatorSet: false,
    purposes: {
      en: "Schedule and publish your posts, and show how they perform",
      fr: "Planifier et mettre en ligne vos publications, et montrer leurs résultats",
    },
    retention: {
      en: `Drafts, media files, tags, signatures, channel sets, queues, default options and feeds: until a member deletes them, or the workspace is deleted; a feed keeps the digests of the 500 items it read last. Posts that were scheduled, published or cancelled, their publication history and the rules that repeat posts or follow them up: until the workspace is deleted. Articles and the history of their sending: until a member deletes them, or the workspace is deleted; deleting an article in the service leaves its copy on the website. The figures the platforms report for posts and accounts: ${p.analytics.days / 365} years, or less where a platform’s terms allow less (LinkedIn ${p.analyticsLinkedIn.days / 365} year, Pinterest ${p.analyticsPinterest.days} days, Google Business Profile ${p.analyticsGoogleBusiness.days} days); the figures of a disconnected account and of its posts: ${p.analyticsDisconnected.days} days after it is disconnected, unless the workspace connects the same account again before; all of them earlier with the workspace. The posts you wrote or scheduled, the articles you wrote, and the rules you started and the feeds you added, in a workspace you share stay with it when you close your account, without your name. Idempotency key digests: ${p.idempotencyKeys.hours} hours, then deleted within a day`,
      fr: `Brouillons, fichiers média, étiquettes, signatures, groupes de canaux, files d’attente, options par défaut et flux : jusqu’à leur suppression par un membre, ou celle de l’espace de travail ; un flux garde les empreintes des 500 derniers éléments lus. Publications programmées, mises en ligne ou annulées, leur historique de mise en ligne et les règles qui répètent des publications ou leur donnent suite : jusqu’à la suppression de l’espace de travail. Articles et l’historique de leur envoi : jusqu’à leur suppression par un membre, ou celle de l’espace de travail ; supprimer un article dans le service laisse sa copie sur le site web. Les chiffres que les plateformes communiquent pour les publications et les comptes : ${p.analytics.days / 365} ans, ou moins quand les conditions d’une plateforme l’imposent (LinkedIn ${p.analyticsLinkedIn.days / 365} an, Pinterest ${p.analyticsPinterest.days} jours, Google Business Profile ${p.analyticsGoogleBusiness.days} jours) ; les chiffres d’un compte déconnecté et de ses publications : ${p.analyticsDisconnected.days} jours après sa déconnexion, sauf si l’espace de travail reconnecte le même compte entre-temps ; tous plus tôt avec l’espace de travail. Les publications que vous avez écrites ou programmées, les articles que vous avez écrits, et les règles que vous avez lancées et les flux que vous avez ajoutés, dans un espace de travail partagé y restent à la fermeture de votre compte, sans votre nom. Empreintes des clés d’idempotence : ${p.idempotencyKeys.hours} heures, puis supprimées dans la journée`,
    },
    source: {
      en: "You and the other members of your workspaces; the platforms you connected, for the figures of your posts and accounts; the sites whose feeds you follow, for what their items say",
      fr: "Vous et les autres membres de vos espaces de travail ; les plateformes que vous avez connectées, pour les chiffres de vos publications et de vos comptes ; les sites dont vous suivez les flux, pour ce que disent leurs éléments",
    },
  },
  {
    applies: "always",
    data: {
      en: "The social media accounts you connect, their identifiers on each platform, the way each was connected where a platform has several (a LinkedIn profile or company page, either of Instagram’s logins), and the access tokens the platforms issue, stored encrypted; the websites you connect, their address, name and icon, and what the service publishes with, stored encrypted: a site's user name and application password, the key or token of an account on a publishing platform (DEV, Hashnode), or the token WordPress.com issues; the chats you connect (a Discord channel’s webhook, a Telegram chat and the bot that posts there, a Slack channel and the workspace it is in), their identifiers and names, and the webhook’s address or the bot’s token, stored encrypted; for a LinkedIn company page, on a server whose inbox reads LinkedIn’s comments, the identifier on LinkedIn of the member who connected it, whose calls LinkedIn counts by member each day, and, for each day, how many calls the service made for that member, kept under a keyed digest of the identifier, never the identifier itself; the connect links a workspace hands out so that an account’s owner connects it without an account on the service: who created each, when it expires, whether it was used and what it connected, how its last sign-in failed, and digests of its address and of the browser that started its sign-in, never either",
      fr: "Les comptes de réseaux sociaux que vous connectez, leurs identifiants sur chaque plateforme, la façon dont chacun a été connecté quand une plateforme en a plusieurs (un profil ou une page d’entreprise LinkedIn, l’une ou l’autre des connexions Instagram), et les jetons d’accès que les plateformes délivrent, stockés chiffrés ; les sites web que vous connectez, leur adresse, leur nom et leur icône, et ce avec quoi le service publie, stockés chiffrés : l’identifiant et le mot de passe d’application d’un site, la clé ou le jeton d’un compte sur une plateforme de publication (DEV, Hashnode), ou le jeton que délivre WordPress.com ; les messageries que vous connectez (le webhook d’un salon Discord, une discussion Telegram et le bot qui y publie, un canal Slack et l’espace de travail où il se trouve), leurs identifiants et leurs noms, et l’adresse du webhook ou le jeton du bot, stockés chiffrés ; pour une page d’entreprise LinkedIn, sur un serveur dont la boîte de réception lit les commentaires LinkedIn, l’identifiant sur LinkedIn du membre qui l’a connectée, dont LinkedIn compte les appels par membre chaque jour, et, pour chaque jour, le nombre d’appels que le service a faits pour ce membre, conservé sous une empreinte à clé de l’identifiant, jamais l’identifiant lui-même ; les liens de connexion qu’un espace de travail remet pour que le titulaire d’un compte le connecte sans compte sur le service : qui a créé chacun, quand il expire, s’il a servi et ce qu’il a connecté, comment sa dernière connexion a échoué, et des empreintes de son adresse et du navigateur qui a commencé sa connexion, jamais l’une ni l’autre",
    },
    id: "channels",
    legalBasis: contract,
    name: {
      en: "Connected accounts",
      fr: "Comptes connectés",
    },
    operatorSet: false,
    purposes: {
      en: "Publish to the accounts you connect, and read the figures of your posts there; for LinkedIn pages, stay within the calls LinkedIn allows each member a day",
      fr: "Publier sur les comptes que vous connectez, et y lire les chiffres de vos publications ; pour les pages LinkedIn, rester dans les appels que LinkedIn permet à chaque membre par jour",
    },
    retention: {
      en: `Until the account is disconnected or its workspace is deleted. The member who connected a LinkedIn page: as long as the page stays connected with that member’s token, until another member reconnects it, and no longer than a day once the operator stops reading LinkedIn’s comments; the daily counts of their calls: ${p.quotaLedger.days} days after each day, then deleted within a day. A connect link: ${p.connectLinks.days} days after it was used, revoked or expired, then deleted within a day, or until its workspace is deleted`,
      fr: `Jusqu’à la déconnexion du compte ou la suppression de son espace de travail. Le membre qui a connecté une page LinkedIn : tant que la page reste connectée avec le jeton de ce membre, jusqu’à ce qu’un autre membre la reconnecte, et pas plus d’un jour après que l’exploitant cesse de lire les commentaires LinkedIn ; les décomptes quotidiens de ses appels : ${p.quotaLedger.days} jours après chaque jour, puis supprimés dans la journée. Un lien de connexion : ${p.connectLinks.days} jours après avoir été utilisé, révoqué ou expiré, puis supprimé dans la journée, ou jusqu’à la suppression de son espace de travail`,
    },
    source: {
      en: "The platform, when you connect the account, or when its owner connects it through a connect link; the website and the member who connects it; the members and the keys that create connect links",
      fr: "La plateforme, lorsque vous connectez le compte, ou lorsque son titulaire le connecte par un lien de connexion ; le site web et le membre qui le connecte ; les membres et les clés qui créent les liens de connexion",
    },
  },
  {
    applies: "always",
    data: {
      en: "The notices about your posts and channels, and your notification preferences, with the week of the last weekly digest sent to you",
      fr: "Les avis concernant vos publications et vos canaux, et vos préférences de notification, avec la semaine du dernier récapitulatif hebdomadaire qui vous a été envoyé",
    },
    id: "notifications",
    legalBasis: contract,
    name: {
      en: "Notifications",
      fr: "Notifications",
    },
    operatorSet: false,
    purposes: {
      en: "Tell you how your posts went and when a channel needs you, in the app and by the emails you turn on, and, with the weekly digest on, email you each week how many posts went out and are planned, with the start of the text of the first ones, in the workspaces whose posts you may read",
      fr: "Vous dire ce que sont devenues vos publications et quand un canal a besoin de vous, dans l’application et par les e-mails que vous activez, et, avec le récapitulatif hebdomadaire activé, vous envoyer chaque semaine par e-mail le nombre de publications parties et prévues, avec le début du texte des premières, dans les espaces de travail dont vous pouvez lire les publications",
    },
    retention: {
      en: "Until you close your account, or the workspace they concern is deleted",
      fr: "Jusqu’à la fermeture de votre compte, ou la suppression de l’espace de travail qu’elles concernent",
    },
    source: {
      en: "The service, from what happens to your posts and channels; you, for your preferences",
      fr: "Le service, d’après ce qui arrive à vos publications et à vos canaux ; vous, pour vos préférences",
    },
  },
  {
    applies: "always",
    data: {
      en: "How many requests each of your workspaces made each day, how many images it asked its own image provider for, and how many requests it sent its own text provider. The text you ask it to change, or the subject of a post you ask it to write, is sent to the AI provider, or to the text provider the workspace set, under that provider’s terms, with the workspace’s key, which this server keeps encrypted and deletes with the workspace (the provider’s kind of API, address and model are kept with it), and this server does not keep the text. The description of an image you ask it to make is sent to the image provider, or to the image provider the workspace set, under that provider’s terms, with the workspace’s key, which this server keeps encrypted and deletes with the workspace (the provider’s address and model are kept with it), and this server does not keep the description; the image the provider returns is kept as a file of the workspace’s media, marked as made by AI, as uploaded media is. The description of a video you ask for is sent to the video provider the workspace chose, under that provider’s terms, with the workspace’s key, and this server keeps it only while the video is made, then erases it; for each video asked for, this server keeps who asked, when, its aspect, its length, the image it started from and the file it made or why it failed, and the video is kept as a file of the workspace’s media, marked as made by AI. The text of a voice-over you ask for is sent to the voice provider the workspace chose, and an audio or video file you ask to transcribe to the transcription provider it chose, each under that provider’s terms, with the workspace’s key; this server keeps neither the text nor the transcript, but for the transcript saved as the file’s description when you ask, keeps the voice-over as a file of the workspace’s media, marked as made by AI, and counts how many of each the workspace asked for each day. The images, captions and voice-over of a slide video you ask for are sent to the composition service the workspace chose (Shotstack), under that service’s terms, with the workspace’s key, the files by links that work for an hour; this server keeps the captions only while the video is made, then erases them, and asks the service to keep no copy of the video; for each slide video asked for, this server keeps who asked, when, its aspect, its length, its images, its voice-over, whether the service’s sandbox made it, and the file it made or why it failed, and the video is kept as a file of the workspace’s media",
      fr: "Le nombre de demandes de chacun de vos espaces de travail, par jour, le nombre d’images qu’il a demandées à son propre fournisseur d’images, et le nombre de demandes qu’il a envoyées à son propre fournisseur de texte. Le texte que vous lui demandez de modifier, ou le sujet d’une publication que vous lui demandez de rédiger, est envoyé au fournisseur d’IA, ou au fournisseur de texte que l’espace de travail a réglé, selon les conditions de ce fournisseur, avec la clé de l’espace de travail, que ce serveur garde chiffrée et supprime avec l’espace de travail (le type d’API, l’adresse et le modèle du fournisseur sont gardés avec elle), et ce serveur ne conserve pas le texte. La description d’une image que vous lui demandez de créer est envoyée au fournisseur d’images, ou au fournisseur d’images que l’espace de travail a réglé, selon les conditions de ce fournisseur, avec la clé de l’espace de travail, que ce serveur garde chiffrée et supprime avec l’espace de travail (l’adresse et le modèle du fournisseur sont gardés avec elle), et ce serveur ne conserve pas la description ; l’image que renvoie le fournisseur est conservée comme un fichier des médias de l’espace de travail, marqué comme créé par IA, comme un média envoyé. La description d’une vidéo que vous demandez est envoyée au fournisseur de vidéos que l’espace de travail a choisi, selon les conditions de ce fournisseur, avec la clé de l’espace de travail, et ce serveur ne la garde que le temps de créer la vidéo, puis l’efface ; pour chaque vidéo demandée, ce serveur garde qui l’a demandée, quand, son format, sa durée, l’image dont elle part et le fichier créé ou la raison de son échec, et la vidéo est conservée comme un fichier des médias de l’espace de travail, marqué comme créé par IA. Le texte d’une voix off que vous demandez est envoyé au fournisseur de voix choisi par l’espace de travail, et un fichier audio ou vidéo que vous demandez de transcrire au fournisseur de transcription qu’il a choisi, chacun selon les conditions de ce fournisseur, avec la clé de l’espace de travail ; ce serveur ne garde ni le texte ni la transcription, sauf la transcription enregistrée comme description du fichier quand vous le demandez, conserve la voix off comme un fichier des médias de l’espace de travail, marqué comme créé par IA, et compte combien de chacune l’espace de travail a demandé chaque jour. Les images, les légendes et la voix off d’une vidéo de diapositives que vous demandez sont envoyées au service de composition choisi par l’espace de travail (Shotstack), selon les conditions de ce service, avec la clé de l’espace de travail, les fichiers par des liens valables une heure ; ce serveur ne garde les légendes que le temps de créer la vidéo, puis les efface, et demande au service de ne garder aucune copie de la vidéo ; pour chaque vidéo de diapositives demandée, ce serveur garde qui l’a demandée, quand, son format, sa durée, ses images, sa voix off, si le bac à sable du service l’a créée, et le fichier créé ou la raison de son échec, et la vidéo est conservée comme un fichier des médias de l’espace de travail",
    },
    id: "assistant",
    legalBasis: contract,
    name: {
      en: "Writing assistant usage",
      fr: "Usage de l’assistant de rédaction",
    },
    operatorSet: false,
    purposes: {
      en: "Suggest changes to a post’s text, write a first post from a subject, make images, videos, slide videos and voice-overs, and transcribe audio and videos, when you ask, within a daily limit",
      fr: "Proposer des modifications du texte d’une publication, rédiger une première publication à partir d’un sujet, créer des images, des vidéos, des vidéos de diapositives et des voix off, et transcrire des fichiers audio et vidéo, à votre demande, dans une limite quotidienne",
    },
    retention: {
      en: "Until the workspace is deleted",
      fr: "Jusqu’à la suppression de l’espace de travail",
    },
    source: {
      en: "Your use of the assistant",
      fr: "Votre usage de l’assistant",
    },
  },
  {
    applies: "always",
    data: {
      en: "Your chats with the agent in each workspace, which only you read: their title, whether you starred them, your messages, the agent’s answers with the tools it called (by name), the items it made or changed and the changes it asked you to approve, with your answers and your ratings, and what the agent’s model reads to go on with a chat (your messages, its answers and what its tools answered, cut to a bound). The skills you save for the agent, each a name and instructions: your own, which only you use, or the workspace’s, which every member who may use the agent there uses and those who manage it may change; and, on each of your messages, the skills you picked for it, by the name they had then. To answer, your messages, the skills you picked or the agent read, and what the tools read for you in the workspace (its posts, channels, comments, reviews, analytics) are sent to the AI provider, or to the text provider the workspace set, under that provider’s terms, with the workspace’s key where it set one; the workspace’s direct messages are never read for it",
      fr: "Vos conversations avec l’agent dans chaque espace de travail, que vous seul lisez : leur titre, si vous les avez marquées d’une étoile, vos messages, les réponses de l’agent avec les outils qu’il a appelés (par leur nom), les éléments qu’il a créés ou modifiés et les changements qu’il vous a demandé d’approuver, avec vos réponses et vos évaluations, et ce que le modèle de l’agent lit pour poursuivre une conversation (vos messages, ses réponses et ce qu’ont répondu ses outils, tronqué au-delà d’une limite). Les compétences que vous enregistrez pour l’agent, chacune un nom et des instructions : les vôtres, que vous seul utilisez, ou celles de l’espace de travail, qu’utilise chaque membre qui peut s’y servir de l’agent et que ceux qui le gèrent peuvent modifier ; et, sur chacun de vos messages, les compétences que vous avez choisies pour lui, sous le nom qu’elles avaient alors. Pour répondre, vos messages, les compétences que vous avez choisies ou que l’agent a lues, et ce que les outils lisent pour vous dans l’espace de travail (ses publications, canaux, commentaires, avis, statistiques) sont envoyés au fournisseur d’IA, ou au fournisseur de texte que l’espace de travail a réglé, selon les conditions de ce fournisseur, avec la clé de l’espace de travail s’il en a réglé une ; les messages privés de l’espace de travail ne sont jamais lus pour lui",
    },
    id: "agent",
    legalBasis: contract,
    name: {
      en: "Chats and skills of the agent",
      fr: "Conversations et compétences de l’agent",
    },
    operatorSet: false,
    purposes: {
      en: "Answer you in the agent’s chat and do, in the workspace, what you ask, with your permissions, asking you first before any change others see, that cannot be undone or that costs money; keep your chats so you find them again on any device, and your skills so you or your team pick them again",
      fr: "Vous répondre dans la conversation avec l’agent et faire, dans l’espace de travail, ce que vous demandez, avec vos autorisations, en vous demandant d’abord avant tout changement que d’autres voient, irréversible ou payant ; conserver vos conversations pour que vous les retrouviez sur tout appareil, et vos compétences pour que vous ou votre équipe les choisissiez de nouveau",
    },
    retention: {
      en: `${p.agentChats.days} days after a chat’s last message, then deleted within a day, with its messages; at once when you delete it, leave the workspace, close your account or the workspace is deleted. A skill until it is deleted: your own at once when you leave the workspace or close your account; the workspace’s stay with it, no longer yours, until the workspace is deleted`,
      fr: `${p.agentChats.days} jours après le dernier message d’une conversation, puis supprimée dans la journée, avec ses messages ; aussitôt quand vous la supprimez, quittez l’espace de travail, fermez votre compte ou que l’espace de travail est supprimé. Une compétence jusqu’à sa suppression : les vôtres aussitôt quand vous quittez l’espace de travail ou fermez votre compte ; celles de l’espace de travail y restent, sans plus être les vôtres, jusqu’à la suppression de l’espace de travail`,
    },
    source: {
      en: "You, and what the agent’s tools read in the workspace for you",
      fr: "Vous, et ce que les outils de l’agent lisent pour vous dans l’espace de travail",
    },
  },
  {
    applies: "always",
    data: {
      en: "The addresses a workspace has Peal call when something happens in it, with their description, the events each wants, its signing secret and the values of the headers its owners and admins chose for its deliveries (up to five, such as a token the receiving server asks for), stored encrypted; the events sent (identifiers, states and times, never what a post says) and, for each delivery, its attempts, the receiver’s status code and the start of its answer",
      fr: "Les adresses qu’un espace de travail fait appeler par Peal quand il s’y passe quelque chose, avec leur description, les événements que chacune veut recevoir, son secret de signature et les valeurs des en-têtes que ses propriétaires et administrateurs ont choisis pour ses livraisons (cinq au plus, comme un jeton que demande le serveur destinataire), stockés chiffrés ; les événements envoyés (identifiants, états et dates, jamais le texte d’une publication) et, pour chaque livraison, ses tentatives, le code de réponse du destinataire et le début de sa réponse",
    },
    id: "webhooks",
    legalBasis: contract,
    name: {
      en: "Webhook endpoints and delivery logs",
      fr: "Points de terminaison de webhooks et journaux de livraison",
    },
    operatorSet: false,
    purposes: {
      en: "Tell the systems a workspace names what happens in it, with the headers their servers ask for, and show its owners and admins whether each delivery arrived",
      fr: "Prévenir les systèmes qu’un espace de travail désigne de ce qui s’y passe, avec les en-têtes que leurs serveurs demandent, et montrer à ses propriétaires et administrateurs si chaque livraison est arrivée",
    },
    retention: {
      en: `Endpoints, with their headers’ values: until an owner or admin deletes them (a header goes when it is removed from its endpoint), or the workspace is deleted. Deliveries: ${p.webhookDeliveries.days} days from each, then deleted within a day; an event, as long as one of its deliveries, so one sent again stays that long after it was last sent`,
      fr: `Points de terminaison, avec les valeurs de leurs en-têtes : jusqu’à leur suppression par un propriétaire ou un administrateur (un en-tête part quand il est retiré de son point de terminaison), ou celle de l’espace de travail. Livraisons : ${p.webhookDeliveries.days} jours à compter de chacune, puis supprimées dans la journée ; un événement, aussi longtemps que l’une de ses livraisons, donc autant après son dernier renvoi`,
    },
    source: {
      en: "The owners and admins of your workspaces, for the endpoints; the service, from what happens to posts, channels and media; the receiving server, for its answers",
      fr: "Les propriétaires et administrateurs de vos espaces de travail, pour les points de terminaison ; le service, d’après ce qui arrive aux publications, aux canaux et aux médias ; le serveur destinataire, pour ses réponses",
    },
  },
  {
    applies: "always",
    data: {
      en: "The comments people leave in public under a workspace’s published posts, on the platforms Peal reads them on: for each, its author’s public handle, display name and identifier on the platform, its text, when it was written and what it answers, and nothing else of its author; whether the workspace answered it; and the replies members send from Peal, with who wrote each and how sending ended; and the rules members set to answer comments by keyword, with their keywords, their reply, the private message one may send after it, and who started each, and, for each comment a rule looked at, what came of it, never what the comment said",
      fr: "Les commentaires laissés en public sous les publications mises en ligne d’un espace de travail, sur les plateformes où Peal les lit : pour chacun, l’identifiant public, le nom affiché et l’identifiant sur la plateforme de son auteur, son texte, sa date et ce à quoi il répond, et rien d’autre de son auteur ; si l’espace de travail y a répondu ; et les réponses que les membres envoient depuis Peal, avec leur auteur et l’issue de l’envoi ; et les règles que les membres fixent pour répondre aux commentaires par mot-clé, avec leurs mots-clés, leur réponse, le message privé que l’une peut envoyer après elle, et qui a lancé chacune, et, pour chaque commentaire qu’une règle a examiné, ce qui en est sorti, jamais ce que disait le commentaire",
    },
    id: "inbox",
    legalBasis: {
      en: "For members, performance of a contract (GDPR Article 6(1)(b)). For the people who commented, who are not users of the service, legitimate interests (GDPR Article 6(1)(f)): the workspace’s interest in reading and answering what is said in public under its own posts; the service processes their comments for the workspace, and for nothing else",
      fr: "Pour les membres, exécution d’un contrat (RGPD, article 6, paragraphe 1, point b). Pour les personnes qui ont commenté, qui ne sont pas utilisatrices du service, intérêts légitimes (RGPD, article 6, paragraphe 1, point f) : l’intérêt de l’espace de travail à lire ce qui est dit en public sous ses propres publications et à y répondre ; le service traite leurs commentaires pour l’espace de travail, et pour rien d’autre",
    },
    name: {
      en: "Comments under published posts, and replies to them",
      fr: "Commentaires sous les publications mises en ligne, et réponses",
    },
    operatorSet: false,
    purposes: {
      en: "Show a workspace’s members the comments its posts receive and let them answer in public, as the connected account, by hand or, where a member set a rule, with the rule’s reply to a comment that holds one of its keywords. Comments are used for nothing else: no profile of their authors, no advertising, no automated decision, no training of models",
      fr: "Montrer aux membres d’un espace de travail les commentaires que reçoivent ses publications et leur permettre d’y répondre en public, au nom du compte connecté, à la main ou, quand un membre a fixé une règle, par la réponse de la règle à un commentaire qui contient l’un de ses mots-clés. Les commentaires ne servent à rien d’autre : ni profil de leurs auteurs, ni publicité, ni décision automatisée, ni entraînement de modèles",
    },
    retention: {
      en: `Comments are read for ${p.inboxWindow.days} days after a post went live, unless the operator set another period (90 days at most). A post’s comments and the replies sent to them: ${p.inboxAfterCollection.days} days after that, then deleted within a day; earlier with the workspace. A comment its platform no longer shows loses its text and its author at the next read. On a platform that bounds how long a comment may be kept without being read again, less: on YouTube, a post’s comments lose their text and their author 29 days after the last read that found all of them (on LinkedIn, 24 hours after it), until a read finds them again, and all of a channel’s lose them when it is disconnected. Closing an account removes it as the author of the replies it sent, which stay with their workspace. The rules that answer comments by keyword: until the workspace is deleted; what a rule did with a comment goes with the comment`,
      fr: `Les commentaires sont lus pendant ${p.inboxWindow.days} jours après la mise en ligne d’une publication, sauf autre durée fixée par l’exploitant (90 jours au plus). Les commentaires d’une publication et les réponses envoyées : ${p.inboxAfterCollection.days} jours de plus, puis supprimés dans la journée ; plus tôt avec l’espace de travail. Un commentaire que sa plateforme ne montre plus perd son texte et son auteur à la lecture suivante. Sur une plateforme qui limite la durée de conservation d’un commentaire qui n’est pas relu, moins : sur YouTube, les commentaires d’une publication perdent leur texte et leur auteur 29 jours après la dernière lecture qui les a tous trouvés (sur LinkedIn, 24 heures après celle-ci), jusqu’à ce qu’une lecture les retrouve, et tous ceux d’une chaîne les perdent quand elle est déconnectée. La fermeture d’un compte le retire comme auteur des réponses qu’il a envoyées, qui restent à leur espace de travail. Les règles qui répondent aux commentaires par mot-clé : jusqu’à la suppression de l’espace de travail ; ce qu’une règle a fait d’un commentaire part avec le commentaire`,
    },
    source: {
      en: "The platforms, for the comments, which their authors published there (on Facebook Pages, Instagram, YouTube and LinkedIn company pages, where the operator turned them on, through the permissions the connected account granted); the members of your workspaces, for the replies",
      fr: "Les plateformes, pour les commentaires, que leurs auteurs y ont publiés (sur les Pages Facebook, Instagram, YouTube et les pages d’entreprise LinkedIn, là où l’exploitant les a activés, grâce aux autorisations accordées par le compte connecté) ; les membres de vos espaces de travail, pour les réponses",
    },
  },
  {
    applies: "always",
    data: {
      en: "The reviews people leave on Google about the Google Business Profile locations a workspace connected, on a server whose inbox reads them: for each, its stars, its text, when it was written and last changed, the name its author shows on Google (none when they stay anonymous) and how many photos it holds, never the photos, nor the author’s picture or profile; the location’s reply as Google shows it; whether the workspace marked it answered; and the replies members send from Peal, with who wrote each and how sending ended",
      fr: "Les avis laissés sur Google à propos des établissements Google Business Profile qu’un espace de travail a connectés, sur un serveur dont la boîte de réception les lit : pour chacun, ses étoiles, son texte, quand il a été écrit et modifié pour la dernière fois, le nom qu’affiche son auteur sur Google (aucun quand il reste anonyme) et le nombre de photos qu’il contient, jamais les photos, ni la photo de profil ou le profil de l’auteur ; la réponse de l’établissement telle que Google la montre ; si l’espace de travail l’a marqué comme répondu ; et les réponses que les membres envoient depuis Peal, avec leur auteur et l’issue de l’envoi",
    },
    id: "inboxReviews",
    legalBasis: {
      en: "For members, performance of a contract (GDPR Article 6(1)(b)). For the people who wrote the reviews, who are not users of the service, legitimate interests (GDPR Article 6(1)(f)): the workspace’s interest in reading and answering what is said in public about its own locations; the service processes their reviews for the workspace, and for nothing else",
      fr: "Pour les membres, exécution d’un contrat (RGPD, article 6, paragraphe 1, point b). Pour les personnes qui ont écrit les avis, qui ne sont pas utilisatrices du service, intérêts légitimes (RGPD, article 6, paragraphe 1, point f) : l’intérêt de l’espace de travail à lire ce qui est dit en public de ses propres établissements et à y répondre ; le service traite leurs avis pour l’espace de travail, et pour rien d’autre",
    },
    name: {
      en: "Reviews of locations, and replies to them",
      fr: "Avis sur les établissements, et réponses",
    },
    operatorSet: false,
    purposes: {
      en: "Show a workspace’s members the reviews of its locations and let them answer in public, as the location. Reviews are used for nothing else: no profile of their authors, no advertising, no automated decision, no training of models",
      fr: "Montrer aux membres d’un espace de travail les avis sur ses établissements et leur permettre d’y répondre en public, au nom de l’établissement. Les avis ne servent à rien d’autre : ni profil de leurs auteurs, ni publicité, ni décision automatisée, ni entraînement de modèles",
    },
    retention: {
      en: `${p.inboxReviews.days} days after a review was written or last changed, then deleted within an hour, with the replies sent to it; at once when its channel is disconnected or its workspace deleted. A review Google no longer shows is deleted at the next read that lists all of the location’s, and a location not read for ${p.inboxReviews.days} days is deleted with its reviews. Closing an account removes it as the author of the replies it sent, which stay with their review`,
      fr: `${p.inboxReviews.days} jours après qu’un avis a été écrit ou modifié pour la dernière fois, puis supprimé dans l’heure, avec les réponses qui lui ont été envoyées ; aussitôt quand son canal est déconnecté ou son espace de travail supprimé. Un avis que Google ne montre plus est supprimé à la lecture suivante qui liste tous ceux de l’établissement, et un établissement qui n’a pas été lu pendant ${p.inboxReviews.days} jours est supprimé avec ses avis. La fermeture d’un compte le retire comme auteur des réponses qu’il a envoyées, qui restent à leur avis`,
    },
    source: {
      en: "Google, for the reviews, which their authors published on Google Business Profile, through the permission the connected account granted; the members of your workspaces, for the replies",
      fr: "Google, pour les avis, que leurs auteurs y ont publiés sur Google Business Profile, grâce à l’autorisation accordée par le compte connecté ; les membres de vos espaces de travail, pour les réponses",
    },
  },
  {
    applies: "always",
    data: {
      en: "The direct messages people exchange with the Mastodon and Bluesky accounts, Facebook Pages (Messenger) and Instagram accounts a workspace connected, on a server whose inbox reads them, and only for the channels a member turned them on for: for each conversation, the other accounts in it (their identifier, handle and the name they show on the platform), and for each message, its text, who sent it (by their identifier on the platform), when, and how many files it carries (a story the account is mentioned in counts as one), never the files, a story or a link to them; whether a member read the conversation; and the messages members send from Peal, with who wrote each, whether they wrote it themselves in Peal’s web app (which on Messenger and Instagram, where the operator holds Meta’s review of it, lets a message go out with Meta’s Human Agent tag up to 7 days after the person’s last message) and how sending ended. Which member turned a channel’s messages on, and which applications an owner let read them, by whom and when. Where a platform tells the server that an account’s messages changed (Meta, for Messenger and Instagram), its notification is read for identifiers alone (the account’s, a message’s, and whether its author took it back) and kept nowhere: what is kept is read from the conversation. And the one private message a member, or a rule a member set, sends the author of a comment on Instagram or a Facebook Page, in answer to that comment, with its author, the rule that sent it, the comment it answers (by its identifier) and how sending ended",
      fr: "Les messages privés que des personnes échangent avec les comptes Mastodon et Bluesky, les Pages Facebook (Messenger) et les comptes Instagram qu’un espace de travail a connectés, sur un serveur dont la boîte de réception les lit, et seulement pour les canaux pour lesquels un membre les a activés : pour chaque conversation, les autres comptes qui y participent (leur identifiant, leur identifiant public et le nom qu’ils affichent sur la plateforme), et pour chaque message, son texte, qui l’a envoyé (par son identifiant sur la plateforme), quand, et le nombre de fichiers qu’il contient (une story où le compte est mentionné compte pour un), jamais les fichiers, une story ni un lien vers eux ; si un membre a lu la conversation ; et les messages que les membres envoient depuis Peal, avec leur auteur, le fait qu’il l’a écrit lui-même dans l’application web de Peal (ce qui, sur Messenger et Instagram, là où l’exploitant a obtenu l’examen de Meta, permet à un message de partir avec la balise Human Agent de Meta jusqu’à 7 jours après le dernier message de la personne) et l’issue de l’envoi. Quel membre a activé les messages d’un canal, et quelles applications un propriétaire a autorisées à les lire, par qui et quand. Là où une plateforme signale au serveur que les messages d’un compte ont changé (Meta, pour Messenger et Instagram), sa notification n’est lue que pour des identifiants (celui du compte, celui d’un message, et si son auteur l’a retiré) et n’est conservée nulle part : ce qui est conservé est lu dans la conversation. Et le seul message privé qu’un membre, ou une règle qu’un membre a fixée, envoie à l’auteur d’un commentaire sur Instagram ou une Page Facebook, en réponse à ce commentaire, avec son auteur, la règle qui l’a envoyé, le commentaire auquel il répond (par son identifiant) et l’issue de l’envoi",
    },
    id: "inboxMessages",
    legalBasis: {
      en: "For members, performance of a contract (GDPR Article 6(1)(b)). For the people who write to the workspace’s accounts, who are not users of the service, legitimate interests (GDPR Article 6(1)(f)): the workspace’s interest in reading and answering the messages sent to its own accounts; the service processes their messages for the workspace, and for nothing else",
      fr: "Pour les membres, exécution d’un contrat (RGPD, article 6, paragraphe 1, point b). Pour les personnes qui écrivent aux comptes de l’espace de travail, qui ne sont pas utilisatrices du service, intérêts légitimes (RGPD, article 6, paragraphe 1, point f) : l’intérêt de l’espace de travail à lire les messages envoyés à ses propres comptes et à y répondre ; le service traite leurs messages pour l’espace de travail, et pour rien d’autre",
    },
    name: {
      en: "Direct messages, and answers to them",
      fr: "Messages privés, et réponses",
    },
    operatorSet: false,
    purposes: {
      en: "Show a workspace’s members the direct messages sent to its accounts and let them answer privately, as the account, and send the author of a comment the one private reply the platform allows. Messages are used for nothing else: no profile of their authors, no advertising, no automated decision, no training of models, no writing assistant; Peal’s staff do not read them. Only owners, admins and editors read them; an API key only when an owner of the workspace, in person, gave it that permission, and an application connected through OAuth only once an owner of the workspace allowed it",
      fr: "Montrer aux membres d’un espace de travail les messages privés envoyés à ses comptes et leur permettre d’y répondre en privé, au nom du compte, et d’envoyer à l’auteur d’un commentaire la seule réponse privée que la plateforme permet. Les messages ne servent à rien d’autre : ni profil de leurs auteurs, ni publicité, ni décision automatisée, ni entraînement de modèles, ni assistant de rédaction ; l’équipe de Peal ne les lit pas. Seuls les propriétaires, administrateurs et éditeurs les lisent ; une clé d’API seulement si un propriétaire de l’espace de travail, en personne, lui a donné cette autorisation, et une application connectée par OAuth seulement après qu’un propriétaire de l’espace de travail l’a autorisée",
    },
    retention: {
      en: `Each message ${p.inboxMessages.days} days after it was sent, and each message sent from Peal ${p.inboxMessages.days} days after sending ended or was left unconfirmed, then deleted within an hour; a conversation once its last message is that old and no message to it is on its way. Everything of a channel’s conversations at once when its messages are turned off, the channel is disconnected or its workspace deleted. A message or a conversation the platform no longer shows is deleted within a day where Peal can read the conversation, and the account’s list of conversations, whole; one too long to read whole goes by the 30 days. A list that comes back empty deletes nothing: a conversation deleted on the platform then goes by the 30 days too. On Messenger and Instagram, Peal never reads the account’s list of conversations whole, so a conversation deleted there stays until its 30 days are up, and Meta gives a conversation’s 20 latest messages only, so a longer one goes by the 30 days too; a message its author takes back on Instagram is deleted when Instagram says so, and Messenger says nothing of one taken back, so it stays until its 30 days. A private reply to a comment ${p.inboxMessages.days} days after sending ended or was left unconfirmed, at once with its comment, its channel or its workspace. Closing an account removes it as the author of the messages and private replies it sent, which stay with their conversation or comment`,
      fr: `Chaque message ${p.inboxMessages.days} jours après son envoi, et chaque message envoyé depuis Peal ${p.inboxMessages.days} jours après la fin de l’envoi ou après être resté non confirmé, puis supprimé dans l’heure ; une conversation une fois son dernier message aussi ancien et aucun message vers elle en route. Tout ce qui concerne les conversations d’un canal aussitôt quand ses messages sont désactivés, le canal déconnecté ou son espace de travail supprimé. Un message ou une conversation que la plateforme ne montre plus est supprimé dans la journée là où Peal peut lire en entier la conversation, et la liste des conversations du compte ; une conversation trop longue pour être lue en entier part au bout des 30 jours. Une liste revenue vide ne supprime rien : une conversation supprimée sur la plateforme part alors elle aussi au bout des 30 jours. Sur Messenger et Instagram, Peal ne lit jamais en entier la liste des conversations du compte, si bien qu’une conversation supprimée là-bas reste jusqu’au terme de ses 30 jours, et Meta ne donne que les 20 derniers messages d’une conversation, si bien qu’une conversation plus longue part elle aussi au bout des 30 jours ; un message que son auteur retire sur Instagram est supprimé quand Instagram le signale, et Messenger ne signale aucun message retiré, qui reste donc jusqu’au terme de ses 30 jours. Une réponse privée à un commentaire ${p.inboxMessages.days} jours après la fin de l’envoi ou après être restée non confirmée, aussitôt avec son commentaire, son canal ou son espace de travail. La fermeture d’un compte le retire comme auteur des messages et des réponses privées qu’il a envoyés, qui restent à leur conversation ou à leur commentaire`,
    },
    source: {
      en: "The platforms, for the messages, which their authors sent to the connected account, through the permissions it granted; the members of your workspaces, for the answers",
      fr: "Les plateformes, pour les messages, que leurs auteurs ont envoyés au compte connecté, grâce aux autorisations qu’il a accordées ; les membres de vos espaces de travail, pour les réponses",
    },
  },
  {
    applies: "always",
    data: {
      en: "For each request that asks to change something in a workspace, done, refused or failed: its time, the operation, the identifiers it names, the member or the key that asked (an API key, a partner key, or a connect link, never whoever opened it), how they authenticated, the key or the application it came through and its name then, whether the operator’s staff acted as the member, the status answered and the error’s code; never what the request or its answer carried, an IP address or a browser. For a request sent through the API with an idempotency key: a digest of the key, of the request and of who sent it, and, when it succeeded, its answer, to give back to the same request sent again; never for the operations whose answer holds a secret Peal issues, a value that works once or an address that expires. For the limit on how many requests a key or an application may send: the number each sent in a window of time, kept under a digest of the key’s or the application’s and its user’s identifier, never the identifier itself",
      fr: "Pour chaque requête qui demande une modification dans un espace de travail, faite, refusée ou échouée : sa date, l’opération, les identifiants visés, le membre ou la clé à son origine (une clé d’API, une clé partenaire, ou un lien de connexion, jamais la personne qui l’a ouvert), leur mode d’authentification, la clé ou l’application utilisée et son nom à ce moment-là, si l’équipe de l’exploitant agissait au nom du membre, le code de réponse et le code de l’erreur ; jamais le contenu de la requête ou de sa réponse, une adresse IP ou un navigateur. Pour une requête envoyée par l’API avec une clé d’idempotence : une empreinte de la clé, de la requête et de son auteur, et, si elle a abouti, sa réponse, pour la redonner à la même requête envoyée de nouveau ; jamais pour les opérations dont la réponse contient un secret émis par Peal, une valeur à usage unique ou une adresse qui expire. Pour la limite du nombre de requêtes qu’une clé ou une application peut envoyer : le nombre que chacune a envoyé dans un intervalle de temps, conservé sous une empreinte de l’identifiant de la clé, ou de l’application et de son utilisateur, jamais l’identifiant lui-même",
    },
    id: "activity",
    legalBasis: {
      en: "Legitimate interests (GDPR Article 6(1)(f)): those of a workspace’s owners and of the operator in the security of the workspace and in accounting for the changes made to it",
      fr: "Intérêts légitimes (RGPD, article 6, paragraphe 1, point f) : ceux des propriétaires d’un espace de travail et de l’exploitant à la sécurité de l’espace de travail et à pouvoir répondre des modifications qui y sont faites",
    },
    name: {
      en: "Workspace activity logs",
      fr: "Journaux d’activité des espaces de travail",
    },
    operatorSet: false,
    purposes: {
      en: "Show a workspace’s owners who changed what in it, and through which application; keep any one key or application from sending more requests than the service allows; make a change sent again through the API with the same idempotency key once, and answer it as the first time",
      fr: "Montrer aux propriétaires d’un espace de travail qui y a modifié quoi, et par quelle application ; empêcher une clé ou une application d’envoyer plus de requêtes que le service n’en accepte ; n’appliquer qu’une fois une modification envoyée de nouveau par l’API avec la même clé d’idempotence, et y répondre comme la première fois",
    },
    retention: {
      en: `${p.activityLog.days} days from each request, then deleted within a day, or until the workspace is deleted. Closing an account removes it from the logs of the workspaces that remain at once: what it changed stays there, without who. The counts kept for the request limit are deleted within two hours. An idempotency record: ${p.apiIdempotencyRecord.days} days after the answer, then deleted within an hour, or at once when the workspace is deleted. The answer it keeps: ${p.apiIdempotency.hours} hours, then removed within an hour, or at once when the workspace is deleted; until then it may repeat data deleted since, such as a contact, a message or a review`,
      fr: `${p.activityLog.days} jours à compter de chaque requête, puis suppression dans la journée, ou jusqu’à la suppression de l’espace de travail. La fermeture d’un compte le retire aussitôt des journaux des espaces de travail qui restent : ce qu’il a modifié y demeure, sans son auteur. Les décomptes conservés pour la limite de requêtes sont supprimés dans les deux heures. Un enregistrement d’idempotence : ${p.apiIdempotencyRecord.days} jours après la réponse, puis suppression dans l’heure, ou aussitôt à la suppression de l’espace de travail. La réponse qu’il conserve : ${p.apiIdempotency.hours} heures, puis suppression dans l’heure, ou aussitôt à la suppression de l’espace de travail ; jusque-là, elle peut reprendre des données supprimées depuis, comme un contact, un message ou un avis`,
    },
    source: {
      en: "Your use of the service, and that of the API keys, partner keys and connect links, and of the applications, acting in your workspaces",
      fr: "Votre utilisation du service, et celle des clés d’API, des clés partenaires et des liens de connexion, et des applications, qui agissent dans vos espaces de travail",
    },
  },
  {
    applies: "always",
    data: {
      en: "For a workspace that opened a partner account, to use the service for its own customers: the account’s name, the address of its logo and the origins its pages may return to; its keys, with their names, what each may do and the member who created it, and a digest of each, never the keys themselves; the workspaces it owns for its customers, with the name and the identifier the partner gives each; each day’s count of those workspaces and of their connected accounts; and, for a workspace created with an idempotency key, a digest of that key and of its request, never either",
      fr: "Pour un espace de travail qui a ouvert un compte partenaire, afin d’utiliser le service pour ses propres clients : le nom du compte, l’adresse de son logo et les origines vers lesquelles ses pages peuvent renvoyer ; ses clés, avec leur nom, ce que chacune permet et le membre qui l’a créée, et une empreinte de chacune, jamais les clés elles-mêmes ; les espaces de travail qu’il possède pour ses clients, avec le nom et l’identifiant que le partenaire donne à chacun ; le décompte quotidien de ces espaces de travail et de leurs comptes connectés ; et, pour un espace de travail créé avec une clé d’idempotence, une empreinte de cette clé et de sa requête, jamais l’une ni l’autre",
    },
    id: "partners",
    legalBasis: contract,
    name: {
      en: "Partner accounts",
      fr: "Comptes partenaires",
    },
    operatorSet: false,
    purposes: {
      en: "Let a product use the service for its own customers: a workspace for each, and pages in the product’s name where they connect their accounts",
      fr: "Permettre à un produit d’utiliser le service pour ses propres clients : un espace de travail pour chacun, et des pages au nom du produit où ils connectent leurs comptes",
    },
    retention: {
      en: `The account and its keys: until the account is closed or its workspace is deleted; a key, until it is revoked. Its daily counts: ${p.partnerUsageDays.days} days from each day, then deleted within a day, or earlier with the account. A customer’s workspace and everything it holds: until the partner deletes it. Closing the account of the member who created a key removes them from it at once. Idempotency key digests: ${p.idempotencyKeys.hours} hours, then deleted within a day`,
      fr: `Le compte et ses clés : jusqu’à la fermeture du compte ou la suppression de son espace de travail ; une clé, jusqu’à sa révocation. Ses décomptes quotidiens : ${p.partnerUsageDays.days} jours à compter de chaque jour, puis supprimés dans la journée, ou plus tôt avec le compte. L’espace de travail d’un client et tout ce qu’il contient : jusqu’à sa suppression par le partenaire. La fermeture du compte du membre qui a créé une clé l’en retire aussitôt. Empreintes des clés d’idempotence : ${p.idempotencyKeys.hours} heures, puis supprimées dans la journée`,
    },
    source: {
      en: "The owners and admins of the workspace, for the account and its keys; the partner’s own systems, through those keys, for its customers’ workspaces",
      fr: "Les propriétaires et administrateurs de l’espace de travail, pour le compte et ses clés ; les systèmes du partenaire, au moyen de ces clés, pour les espaces de travail de ses clients",
    },
  },
  {
    // Applies only on a server whose operator turned ads on (`PEAL_ADS`):
    // elsewhere the ads context keeps nothing.
    applies: "always",
    data: {
      en: "On a server where ads are on. Each sign-in a member makes to an ad network to connect ad accounts: the person’s id at the network, the permissions they gave, when the sign-in ends, and its access token, stored encrypted and never shown. The ad accounts connected: the network’s id, name, currency, time zone, status, spend cap and amount spent as the network gives them, the monthly ceiling an owner set, who connected each and who allowed it to spend. Their campaigns, ad sets and ads as read from the network (ids, names, statuses, objectives, budgets, dates, and the id of the post an ad promotes), and each ad’s daily numbers: counts and money, never who saw an ad. On Google Ads, read only: the sign-in holds the person’s Google account id, the scopes they gave and a refresh token, stored encrypted; what is read is each account’s name and the manager account it is read through, its campaigns’ names, types, statuses, budgets and dates, and each campaign’s daily cost, impressions and clicks, none of it about the people who saw an ad. Boosts: the post, the channel, the budget, the dates, the audience asked for (countries and an age range), who benefits from the ad and who pays for it when the audience is in the European Union, who asked for it, where it stands and the ids of what it made at the network; the journal of the requests sent for it (steps, times, outcomes, the network’s ids and codes). The ads audit trail: every decision about spending and every change to a boost, with who made it and the amounts",
      fr: "Sur un serveur où les publicités sont activées. Chaque connexion d’un membre à un réseau publicitaire pour y relier des comptes publicitaires : l’identifiant de la personne sur le réseau, les autorisations qu’elle a données, la date de fin de la connexion, et son jeton d’accès, stocké chiffré et jamais affiché. Les comptes publicitaires connectés : l’identifiant sur le réseau, le nom, la devise, le fuseau horaire, l’état, le plafond de dépenses et le montant dépensé tels que le réseau les donne, le plafond mensuel fixé par un propriétaire, qui a connecté chacun et qui l’a autorisé à dépenser. Leurs campagnes, ensembles de publicités et publicités tels que lus sur le réseau (identifiants, noms, états, objectifs, budgets, dates, et l’identifiant de la publication qu’une publicité met en avant), et les chiffres quotidiens de chaque publicité : des décomptes et des montants, jamais qui a vu une publicité. Sur Google Ads, en lecture seule : la connexion garde l’identifiant du compte Google de la personne, les autorisations qu’elle a données et un jeton d’actualisation, stocké chiffré ; ce qui est lu est le nom de chaque compte et le compte administrateur par lequel il est lu, le nom, le type, l’état, le budget et les dates de ses campagnes, et le coût, les impressions et les clics de chaque campagne par jour, rien de tout cela sur les personnes qui ont vu une annonce. Les mises en avant : la publication, le canal, le budget, les dates, l’audience demandée (des pays et une tranche d’âge), qui bénéficie de la publicité et qui la paie lorsque l’audience se trouve dans l’Union européenne, qui l’a demandée, son état et les identifiants de ce qu’elle a créé sur le réseau ; le journal des requêtes envoyées pour elle (étapes, dates, résultats, identifiants et codes du réseau). Le journal d’audit des publicités : chaque décision sur les dépenses et chaque modification d’une mise en avant, avec son auteur et les montants",
    },
    id: "ads",
    legalBasis: {
      en: "Performance of a contract (GDPR Article 6(1)(b)); for the audit trail, legitimate interests (Article 6(1)(f)): those of a workspace’s owners and of the operator in accounting for every decision that spends money",
      fr: "Exécution d’un contrat (RGPD, article 6, paragraphe 1, point b) ; pour le journal d’audit, intérêts légitimes (point f) : ceux des propriétaires d’un espace de travail et de l’exploitant à pouvoir répondre de chaque décision qui engage une dépense",
    },
    name: {
      en: "Ad accounts, boosts and their figures",
      fr: "Comptes publicitaires, mises en avant et leurs chiffres",
    },
    operatorSet: false,
    purposes: {
      en: "Connect the ad accounts a workspace chooses, show what their ads did beside its posts, boost a published post when a member asks, within the ceiling an owner set, and show the workspace’s owners who decided what was spent",
      fr: "Connecter les comptes publicitaires qu’un espace de travail choisit, montrer ce que leurs publicités ont donné à côté de ses publications, mettre en avant une publication parue à la demande d’un membre, dans la limite du plafond fixé par un propriétaire, et montrer aux propriétaires de l’espace de travail qui a décidé de ce qui a été dépensé",
    },
    retention: {
      en: `Sign-ins, ad accounts, what was read of them and boosts: until the sign-in is removed, the ad account is disconnected or the workspace is deleted; on Meta, the person who signed in can also ask Meta to delete what the service holds about them, which removes their sign-ins and the ad accounts these connect; revoking the service's access at Google stops its reads of Google Ads and deletes nothing. A sign-in left in progress: 15 minutes; one that connected no account: a day. Each day of an ad’s or a campaign’s numbers: ${p.adInsights.days} days (13 months), then deleted within a day. The ads audit trail: ${p.adAuditTrail.days} days (13 months) from each line, then deleted within a day. Closing your account removes your id from what stays with the workspaces you shared: the sign-ins you made stay with their ad accounts, without it`,
      fr: `Connexions, comptes publicitaires, ce qui en a été lu et mises en avant : jusqu’au retrait de la connexion, à la déconnexion du compte publicitaire ou à la suppression de l’espace de travail ; sur Meta, la personne qui s’est connectée peut aussi demander à Meta la suppression de ce que le service détient à son sujet, ce qui retire ses connexions et les comptes publicitaires qu’elles relient ; révoquer l’accès du service chez Google arrête ses lectures de Google Ads et ne supprime rien. Une connexion restée en cours : 15 minutes ; une connexion qui n’a relié aucun compte : un jour. Chaque jour des chiffres d’une publicité ou d’une campagne : ${p.adInsights.days} jours (13 mois), puis supprimés dans la journée. Le journal d’audit des publicités : ${p.adAuditTrail.days} jours (13 mois) à compter de chaque ligne, puis supprimé dans la journée. La fermeture de votre compte retire votre identifiant de ce qui reste dans les espaces de travail que vous partagiez : les connexions que vous avez faites y restent avec leurs comptes publicitaires, sans lui`,
    },
    source: {
      en: "The member who signs in to the ad network, and the network, for the sign-in, the ad accounts and what is read of them; the owners, for what an ad account may spend; the members, the API keys and the applications that ask for boosts",
      fr: "Le membre qui se connecte au réseau publicitaire, et le réseau, pour la connexion, les comptes publicitaires et ce qui en est lu ; les propriétaires, pour ce qu’un compte publicitaire peut dépenser ; les membres, les clés d’API et les applications qui demandent des mises en avant",
    },
  },
  {
    applies: "billing",
    data: {
      en: "Each workspace’s plan and the status of its subscription. Payment details and invoices are held by the payment provider",
      fr: "L’offre de chaque espace de travail et l’état de son abonnement. Les moyens de paiement et les factures sont détenus par le prestataire de paiement",
    },
    id: "billing",
    legalBasis: {
      en: "Performance of a contract (GDPR Article 6(1)(b)); legal obligation (Article 6(1)(c)) for accounting records",
      fr: "Exécution d’un contrat (RGPD, article 6, paragraphe 1, point b) ; obligation légale (point c) pour les pièces comptables",
    },
    name: {
      en: "Billing records",
      fr: "Pièces de facturation",
    },
    operatorSet: false,
    purposes: {
      en: "Bill your subscription and keep accounting records",
      fr: "Facturer votre abonnement et tenir la comptabilité",
    },
    retention: {
      en: `Plan and subscription status: until the workspace is deleted. Invoices are held by the payment provider, not by this service, which deletes none of them: French accounting law has them kept ${years(p.invoices.years).en} (Code de commerce, Article L123-22)`,
      fr: `Offre et état de l’abonnement : jusqu’à la suppression de l’espace de travail. Les factures sont détenues par le prestataire de paiement, non par ce service, qui n’en supprime aucune : le droit comptable français impose de les conserver ${years(p.invoices.years).fr} (Code de commerce, article L123-22)`,
    },
    source: {
      en: "You, when you subscribe; the payment provider, for the status of your subscription",
      fr: "Vous, lorsque vous vous abonnez ; le prestataire de paiement, pour l’état de votre abonnement",
    },
  },
  {
    applies: "always",
    data: {
      en: "Which person pays for each workspace (the member who created it, its oldest owner for one made before, or the owner it was handed to), and so which workspaces share their plan; the offers to hand a workspace to another of its owners (who made each, to whom, and until when); whether staff required a person to add a payment method; and, for staff only, which accounts on a platform are connected in workspaces paid for by different people without a subscription, compared by the platform’s own account identifiers",
      fr: "Quelle personne paie chaque espace de travail (le membre qui l’a créé, son plus ancien propriétaire pour un espace créé avant, ou le propriétaire à qui il a été confié), et donc quels espaces partagent leur abonnement ; les propositions de confier un espace de travail à un autre de ses propriétaires (qui l’a faite, à qui et jusqu’à quand) ; le fait que l’équipe a exigé d’une personne un moyen de paiement ; et, pour l’équipe seulement, quels comptes d’une plateforme sont connectés dans des espaces de travail payés par des personnes différentes sans abonnement, comparés par les identifiants de compte de la plateforme",
    },
    id: "billingAccounts",
    legalBasis: {
      en: "Performance of a contract (GDPR Article 6(1)(b)) for who pays for which workspace and the offers to hand one over; legitimate interests (point (f)) for the staff’s comparison and a required payment method: keeping the free tier to one per person",
      fr: "Exécution d’un contrat (RGPD, article 6, paragraphe 1, point b) pour qui paie quel espace de travail et les propositions de le confier ; intérêts légitimes (point f) pour la comparaison faite par l’équipe et le moyen de paiement exigé : réserver l’offre gratuite à une personne",
    },
    name: {
      en: "Billing accounts",
      fr: "Comptes de facturation",
    },
    operatorSet: false,
    purposes: {
      en: "Count a person’s workspaces together under one plan, hand a workspace to another payer, and keep the free tier to one per person",
      fr: "Compter ensemble les espaces de travail d’une personne sous un même abonnement, confier un espace de travail à un autre payeur, et réserver l’offre gratuite à une personne",
    },
    retention: {
      en: `Who pays for a workspace: until the workspace is deleted or the payer’s account is closed, when another owner pays for it. An offer: until it is taken or withdrawn, or the day after it lapses, ${p.transferOffers.days} days after it was made. A payment method required of you: as long as your account exists, and ${years(p.requirementMemory.years).en} after it closes, by a keyed pseudonym of its email address, so the same address gets no second free tier. The staff’s comparison is read when it is shown, and kept nowhere`,
      fr: `Qui paie un espace de travail : jusqu’à la suppression de l’espace ou la fermeture du compte du payeur, un autre propriétaire le payant alors. Une proposition : jusqu’à ce qu’elle soit acceptée ou retirée, ou le lendemain de son expiration, ${p.transferOffers.days} jours après avoir été faite. Un moyen de paiement exigé de vous : tant que votre compte existe, et ${years(p.requirementMemory.years).fr} après sa fermeture, par un pseudonyme chiffré de son adresse e-mail, pour que la même adresse n’ait pas de seconde offre gratuite. La comparaison de l’équipe est lue quand elle est affichée, et conservée nulle part`,
    },
    source: {
      en: "You, when you create a workspace or hand one over; the service, for a workspace made before; staff, for a required payment method",
      fr: "Vous, lorsque vous créez un espace de travail ou en confiez un ; le service, pour un espace créé avant ; l’équipe, pour un moyen de paiement exigé",
    },
  },
  {
    applies: "always",
    data: {
      en: "For each workspace and each day (UTC): how many posts went out, by platform, and how many requests it made to the writing assistant; and, as the daily count found them shortly after the day ended, how many channels it had connected, how many members it had and how many bytes of media it stored. Where the service bills per connected account: for each billing account and day, the most accounts connected at once across its workspaces, and the counts reported to the payment provider. Counts only, never what a post says or which member did what",
      fr: "Pour chaque espace de travail et chaque jour (UTC) : combien de publications sont parties, par plateforme, et combien de demandes il a faites à l’assistant de rédaction ; et, tels que le relevé quotidien les trouve peu après la fin du jour, combien de canaux il avait connectés, combien de membres il comptait et combien d’octets de médias il stockait. Là où le service facture par compte connecté : pour chaque compte de facturation et chaque jour, le plus grand nombre de comptes connectés en même temps dans ses espaces de travail, et les décomptes transmis au prestataire de paiement. Des décomptes seulement, jamais le texte d’une publication ni ce qu’a fait chaque membre",
    },
    id: "usage",
    legalBasis: contract,
    name: {
      en: "Usage counts",
      fr: "Décomptes d’usage",
    },
    operatorSet: false,
    purposes: {
      en: "Show a workspace’s owners and admins, and the keys and applications given access to its billing, what it used of its plan day by day, so that a month can be compared with the same month a year before; where the service bills per connected account, bill each month the accounts connected each day, which the payment provider is told; nothing else is priced, charged or limited by these counts",
      fr: "Montrer aux propriétaires et administrateurs d’un espace de travail, et aux clés et applications qui ont accès à sa facturation, ce qu’il a utilisé de son offre jour par jour, pour comparer un mois au même mois de l’année précédente ; là où le service facture par compte connecté, facturer chaque mois les comptes connectés chaque jour, ce qui est transmis au prestataire de paiement ; rien d’autre n’est facturé ni limité d’après ces décomptes",
    },
    retention: {
      en: `${p.usageDays.days} days from each day, then deleted within a day, or earlier with the workspace`,
      fr: `${p.usageDays.days} jours à compter de chaque jour, puis supprimés dans la journée, ou plus tôt avec l’espace de travail`,
    },
    source: {
      en: "The service, from what happens in each workspace",
      fr: "Le service, d’après ce qui se passe dans chaque espace de travail",
    },
  },
  {
    applies: "always",
    data: {
      en: "For each link a published post went out with shortened, when its author or the workspace’s default asked for it: the address it leads to, which is the workspace’s own content, its short code, the post, channel and part it is in, and when it was made; and how many times it was followed each day (UTC). Counts only: nothing about the people who follow a link, neither their IP address, their browser, the page they came from nor their country",
      fr: "Pour chaque lien qu’une publication mise en ligne a envoyé raccourci, à la demande de son auteur ou selon le choix par défaut de l’espace de travail : l’adresse vers laquelle il mène, qui est le contenu de l’espace de travail, son code court, la publication, le canal et la partie où il figure, et sa date de création ; et combien de fois il a été suivi chaque jour (UTC). Des décomptes seulement : rien des personnes qui suivent un lien, ni leur adresse IP, ni leur navigateur, ni la page d’où elles viennent, ni leur pays",
    },
    id: "shortLinks",
    legalBasis: contract,
    name: {
      en: "Short links and their click counts",
      fr: "Liens courts et leurs décomptes de clics",
    },
    operatorSet: false,
    purposes: {
      en: "Send a post’s links shortened when its author or the workspace’s default asks, redirect whoever follows one to its address, and show the workspace how many times each was followed, by day, post and channel. Requests from automated readers are not counted, so the figure is approximate; nothing is used to follow or profile anyone",
      fr: "Envoyer raccourcis les liens d’une publication quand son auteur ou le choix par défaut de l’espace de travail le demande, rediriger qui en suit un vers son adresse, et montrer à l’espace de travail combien de fois chacun a été suivi, par jour, publication et canal. Les requêtes des lecteurs automatisés ne sont pas comptées, si bien que le chiffre est approximatif ; rien ne sert à suivre ni à profiler qui que ce soit",
    },
    retention: {
      en: `The clicks: ${p.shortLinkClicks.days} days from each day, then deleted within a day. The links: as long as the workspace, which takes them, and their clicks, with it; its published posts’ short addresses then stop working`,
      fr: `Les clics : ${p.shortLinkClicks.days} jours à compter de chaque jour, puis supprimés dans la journée. Les liens : aussi longtemps que l’espace de travail, qui les emporte avec leurs clics ; les adresses courtes de ses publications cessent alors de fonctionner`,
    },
    source: {
      en: "The service, from the posts the workspace’s members write and from each visit, which is counted and forgotten",
      fr: "Le service, d’après les publications qu’écrivent les membres de l’espace de travail et chaque visite, comptée puis oubliée",
    },
  },
  {
    applies: "billing",
    data: {
      en: "Each order placed before paying, with the consent given and the version of its words; the trial each account and workspace started; each withdrawal and what it refunded; each request to cancel a contract or to withdraw from it, with the date and time it was received, what became of it and its acknowledgement, and, when it came through the form that needs no account, what was written there (the name, the email address for the acknowledgement, the contract, the day wanted)",
      fr: "Chaque commande passée avant de payer, avec le consentement donné et la version de ses termes ; l’essai que chaque compte et chaque espace de travail a commencé ; chaque rétractation et ce qu’elle a remboursé ; chaque demande de résiliation ou de rétractation, avec la date et l’heure de sa réception, la suite qui lui a été donnée et son accusé de réception, et, lorsqu’elle a été envoyée par le formulaire accessible sans compte, ce qui y a été indiqué (le nom, l’adresse e-mail de l’accusé de réception, le contrat, la date souhaitée)",
    },
    id: "contracts",
    legalBasis: {
      en: "Legal obligation (GDPR Article 6(1)(c)): proving the request to start at once and the information on withdrawal (Directive 2011/83/EU, Articles 7(3) and 8(8)), and receiving and acknowledging requests to cancel or withdraw (French Consumer Code, articles L215-1-1 and L221-21); performance of a contract (point (b)); legitimate interests (point (f)): giving each person one trial, keeping strangers from ending a contract, and proving what was asked and when",
      fr: "Obligation légale (RGPD, article 6, paragraphe 1, point c) : prouver la demande de commencer immédiatement et l’information sur la rétractation (directive 2011/83/UE, articles 7, paragraphe 3, et 8, paragraphe 8), et recevoir les demandes de résiliation ou de rétractation et en accuser réception (Code de la consommation, articles L215-1-1 et L221-21) ; exécution d’un contrat (point b) ; intérêts légitimes (point f) : n’accorder qu’un essai par personne, empêcher un tiers de mettre fin à un contrat, et prouver ce qui a été demandé et quand",
    },
    name: {
      en: "Orders, trials, withdrawals and contract requests",
      fr: "Commandes, essais, rétractations et demandes sur les contrats",
    },
    operatorSet: false,
    purposes: {
      en: "Record each order and its consent, handle the trial and withdrawals, and receive, acknowledge and apply requests to cancel a contract or withdraw from it",
      fr: "Consigner chaque commande et son consentement, gérer l’essai et les rétractations, et recevoir les demandes de résiliation ou de rétractation, en accuser réception et les appliquer",
    },
    retention: {
      en: `Orders, withdrawals and requests to cancel or withdraw: while their workspace exists, then ${years(p.contracts.years).en} after it is deleted if it had a subscription, the period in which a claim about the contract can be brought; a request no contract was found for, ${years(p.contracts.years).en} from its receipt; closing your account removes you from them, with the name and the address you wrote in a request. That an account or a workspace had its trial: as long as either exists, and ${years(p.trialMemory.years).en} after the account closes, by a keyed pseudonym of its email address, so the same address gets no second trial`,
      fr: `Commandes, rétractations et demandes de résiliation ou de rétractation : tant que leur espace de travail existe, puis ${years(p.contracts.years).fr} après sa suppression s’il avait un abonnement, le délai pour agir en justice au sujet du contrat ; une demande pour laquelle aucun contrat n’a été trouvé, ${years(p.contracts.years).fr} à compter de sa réception ; la fermeture de votre compte vous en retire, avec le nom et l’adresse indiqués dans une demande. Le fait qu’un compte ou un espace de travail a eu son essai : tant que l’un des deux existe, et ${years(p.trialMemory.years).fr} après la fermeture du compte, par un pseudonyme chiffré de son adresse e-mail, pour que la même adresse n’ait pas de second essai`,
    },
    source: {
      en: "You, when you order, start a trial, withdraw, or ask to cancel or withdraw, signed in or through the form that needs no account",
      fr: "Vous, lorsque vous commandez, commencez un essai, vous rétractez, ou demandez une résiliation ou une rétractation, connecté ou par le formulaire accessible sans compte",
    },
  },
  {
    applies: "always",
    data: {
      en: "What someone a member sends a review link to writes on its page, without an account: the name they choose, their comments, what they decide (an approval, a request for changes) and when. No email address: Peal sends nothing to someone without an account. Members’ comments and decisions are kept with their account",
      fr: "Ce qu’une personne à qui un membre envoie un lien de relecture écrit sur sa page, sans compte : le nom qu’elle choisit, ses commentaires, ce qu’elle décide (une approbation, une demande de modifications) et quand. Aucune adresse e-mail : Peal n’envoie rien à une personne sans compte. Les commentaires et décisions des membres sont conservés avec leur compte",
    },
    id: "review",
    legalBasis: {
      en: "Performance of the contract with the workspace that sends the link (GDPR Article 6(1)(b)), and its legitimate interests (point (f)) in showing who approved a post",
      fr: "Exécution du contrat avec l’espace de travail qui envoie le lien (RGPD, article 6, paragraphe 1, point b), et son intérêt légitime (point f) à montrer qui a approuvé une publication",
    },
    name: {
      en: "Review data from people without an account",
      fr: "Données de relecture des personnes sans compte",
    },
    operatorSet: false,
    purposes: {
      en: "Let people outside a workspace review a post before it is published, and keep who approved it",
      fr: "Permettre à des personnes extérieures à un espace de travail de relire une publication avant sa parution, et garder qui l’a approuvée",
    },
    retention: {
      en: `The name a reviewer gave, with their comments and decisions: ${p.reviewVisitorNames.months} months after each comment or decision, after which these stay without a name. All of it is deleted earlier with the post, or with its workspace. A link’s own record (never the link itself, of which only a hash is kept): ${p.reviewVisitorNames.months} months after it ends`,
      fr: `Le nom qu’une personne invitée a donné, avec ses commentaires et décisions : ${p.reviewVisitorNames.months} mois après chaque commentaire ou décision, après quoi ceux-ci restent sans nom. Le tout est supprimé plus tôt avec la publication, ou avec son espace de travail. La trace d’un lien (jamais le lien lui-même, dont seule une empreinte est conservée) : ${p.reviewVisitorNames.months} mois après sa fin`,
    },
    source: {
      en: "The person who opens a review link a member sent them",
      fr: "La personne qui ouvre un lien de relecture qu’un membre lui a envoyé",
    },
  },
  {
    applies: "always",
    data: {
      en: "IP addresses, browser details and the logs, traces and metrics produced when you use the service",
      fr: "Adresses IP, informations sur le navigateur et les journaux, traces et métriques produits lorsque vous utilisez le service",
    },
    id: "technicalLogs",
    legalBasis: {
      en: "Legitimate interests (GDPR Article 6(1)(f)): keeping the service secure and working",
      fr: "Intérêts légitimes (RGPD, article 6, paragraphe 1, point f) : assurer la sécurité et le fonctionnement du service",
    },
    name: {
      en: "Technical logs",
      fr: "Journaux techniques",
    },
    operatorSet: true,
    purposes: {
      en: "Keep the service secure, prevent abuse and find faults",
      fr: "Assurer la sécurité du service, prévenir les abus et trouver les pannes",
    },
    retention: {
      en: `Server logs ${p.serverLogs.days} days, traces ${p.traces.days} days, metrics ${p.metrics.days} days`,
      fr: `Journaux du serveur ${p.serverLogs.days} jours, traces ${p.traces.days} jours, métriques ${p.metrics.days} jours`,
    },
    source: {
      en: "Your use of the service",
      fr: "Votre utilisation du service",
    },
  },
  {
    // On a server whose operator set PEAL_POSTHOG_KEY, as the ads and
    // sign-in providers' texts say "on a server where…".
    applies: "always",
    data: {
      en: "On a server whose operator turned product analytics on: your account’s identifier, the identifiers of your workspaces and of their billing account, and of the posts and connected accounts an event is about, and what you do in the service, as events: that you signed up, when, with your language and how you signed in; that a workspace was made, and when; the operations you ask of the API and the tools an application you connected calls, by name, with whether each succeeded, the error’s code and how long a tool took; that an account was connected or disconnected, and a post scheduled, published or failed, with the platform and the code of a failure’s reason; the plan and status of a subscription; each day, for a workspace with a connected account, how many accounts it has connected and how many members it has, the size of the media it stores and how many requests it made to the writing assistant that day; and, of a billing account, whether it is on the free tier, whose it is (a person’s, a partner’s or nobody’s) and whether it stands alone. Where you allowed it in the web app, the identifier of your session there joins these events. Never your name, your email address, your IP address, your browser, or what a post, a file or a message holds",
      fr: "Sur un serveur dont l’exploitant a activé la mesure d’usage : l’identifiant de votre compte, ceux de vos espaces de travail et de leur compte de facturation, et ceux des publications et des comptes connectés qu’un événement concerne, et ce que vous faites dans le service, sous forme d’événements : votre inscription, sa date, avec votre langue et votre moyen de connexion ; la création d’un espace de travail, et sa date ; les opérations que vous demandez à l’API et les outils qu’appelle une application que vous avez connectée, par leur nom, avec leur réussite ou leur échec, le code de l’erreur et la durée d’un outil ; la connexion ou la déconnexion d’un compte, et la programmation, la mise en ligne ou l’échec d’une publication, avec la plateforme et le code du motif d’un échec ; l’abonnement et son état ; chaque jour, pour un espace de travail qui a un compte connecté, le nombre de ses comptes connectés et de ses membres, la taille des médias qu’il stocke et le nombre de requêtes qu’il a faites à l’assistant de rédaction ce jour-là ; et, d’un compte de facturation, s’il relève de l’offre gratuite, à qui il est (une personne, un partenaire ou personne) et s’il est autonome. Là où vous l’avez autorisé dans l’application web, l’identifiant de votre session y est joint à ces événements. Jamais votre nom, votre adresse e-mail, votre adresse IP, votre navigateur, ni le contenu d’une publication, d’un fichier ou d’un message",
    },
    id: "productAnalytics",
    legalBasis: {
      en: "Legitimate interests (GDPR Article 6(1)(f)): understanding how the service is used, to improve it",
      fr: "Intérêts légitimes (RGPD, article 6, paragraphe 1, point f) : comprendre comment le service est utilisé, pour l’améliorer",
    },
    name: {
      en: "Product analytics",
      fr: "Mesure d’usage du produit",
    },
    // The provider's plan sets the period, which an operator states for
    // its own.
    operatorSet: true,
    purposes: {
      en: "Measure how the service is used, to decide what to improve",
      fr: "Mesurer l’usage du service, pour décider quoi améliorer",
    },
    retention: {
      en: `Each event ${years(p.productAnalytics.years).en}, at the analytics provider, and the records it keeps of a person and of a workspace until the account or the workspace is deleted. Closing your account deletes your events and your record there; deleting a workspace deletes the events recorded in its own name. The workspace’s group record stays there, naming nobody, and the events other members made in it keep its identifier until their own period ends`,
      fr: `Chaque événement ${years(p.productAnalytics.years).fr}, chez le prestataire de mesure d’usage, et les fiches qu’il tient d’une personne et d’un espace de travail jusqu’à la suppression du compte ou de l’espace de travail. La fermeture de votre compte y supprime vos événements et votre fiche ; la suppression d’un espace de travail supprime les événements enregistrés en son nom. La fiche de groupe de l’espace de travail y reste, sans nommer personne, et les événements qu’y ont faits les autres membres gardent son identifiant jusqu’au terme de leur propre durée`,
    },
    source: {
      en: "Your use of the service",
      fr: "Votre utilisation du service",
    },
  },
  {
    // Where the operator also set PEAL_POSTHOG_WEB, as product analytics
    // says "on a server where…".
    applies: "always",
    data: {
      en: "On a server whose operator turned the web app’s measurement on: the pages of the signed-in app you open, as a pattern without their identifiers (such as /app/:id/posts), when, how long you stayed and how far down you scrolled; a random identifier kept in your browser’s memory until the page is reloaded; your browser’s family and version, your system, the kind of device, and the size of the window and the screen; and the errors the app meets, with their addresses, identifiers and queries removed. Nothing stays in your browser for it: the code only checks that the browser’s storage works, writing a test entry and removing it at once, and reads whether its own debug mode is on. Nothing names you or your workspaces",
      fr: "Sur un serveur dont l’exploitant a activé la mesure d’usage de l’application web : les pages de l’application connectée que vous ouvrez, sous forme de modèle sans leurs identifiants (comme /app/:id/posts), quand, combien de temps vous y restez et jusqu’où vous faites défiler la page ; un identifiant aléatoire gardé dans la mémoire de votre navigateur jusqu’au rechargement de la page ; la famille et la version de votre navigateur, votre système, le type d’appareil et la taille de la fenêtre et de l’écran ; et les erreurs que rencontre l’application, sans leurs adresses, identifiants ni paramètres. Rien ne reste dans votre navigateur pour cela : le code vérifie seulement que le stockage du navigateur fonctionne, en y écrivant une entrée d’essai qu’il supprime aussitôt, et lit si son propre mode de débogage est activé. Rien ne vous nomme, ni vous ni vos espaces de travail",
    },
    id: "browserMeasurement",
    legalBasis: {
      en: "Legitimate interests (GDPR Article 6(1)(f)): counting how the app’s pages are used, for our own statistics alone",
      fr: "Intérêts légitimes (RGPD, article 6, paragraphe 1, point f) : compter l’usage des pages de l’application, pour nos seules statistiques",
    },
    name: {
      en: "Usage measurement in the browser",
      fr: "Mesure d’usage dans le navigateur",
    },
    // The provider's plan sets the period, as for product analytics.
    operatorSet: true,
    purposes: {
      en: "Count which pages of the app are opened, in what order, and the errors met there, to decide what to improve",
      fr: "Compter quelles pages de l’application sont ouvertes, dans quel ordre, et les erreurs qu’on y rencontre, pour décider quoi améliorer",
    },
    retention: {
      en: `Each event ${years(p.productAnalytics.years).en}, at the analytics provider`,
      fr: `Chaque événement ${years(p.productAnalytics.years).fr}, chez le prestataire de mesure d’usage`,
    },
    source: {
      en: "Your use of the web app",
      fr: "Votre utilisation de l’application web",
    },
  },
  {
    applies: "always",
    data: {
      en: "Only once you allow it, on a server that measures the web app: the same events under your account’s identifier, with your workspace’s; a recording of your session in which every text, field and image is masked, so it shows the layout, your clicks and the pages you open, never what you write or read; and your session’s identifier, kept in your browser’s storage and sent with your requests to Peal",
      fr: "Seulement une fois que vous l’autorisez, sur un serveur qui mesure l’application web : les mêmes événements sous l’identifiant de votre compte, avec celui de votre espace de travail ; un enregistrement de votre session où tous les textes, les champs et les images sont masqués, qui montre la mise en page, vos clics et les pages que vous ouvrez, jamais ce que vous écrivez ou lisez ; et l’identifiant de votre session, gardé dans le stockage de votre navigateur et envoyé avec vos requêtes à Peal",
    },
    id: "sessionRecordings",
    legalBasis: {
      en: "Your consent (GDPR Article 6(1)(a)), and, for what is stored in your browser, article 82 of the French data protection act. You can withdraw it on your account page at any time",
      fr: "Votre consentement (RGPD, article 6, paragraphe 1, point a) et, pour ce qui est enregistré dans votre navigateur, l’article 82 de la loi Informatique et Libertés. Vous pouvez le retirer à tout moment sur la page de votre compte",
    },
    name: {
      en: "Session recordings and identified usage",
      fr: "Enregistrements de session et usage identifié",
    },
    operatorSet: true,
    purposes: {
      en: "See where a step of the app fails, and follow how the app is used from one step to the next",
      fr: "Voir où une étape de l’application échoue, et suivre son usage d’une étape à l’autre",
    },
    retention: {
      en: `A recording ${p.sessionRecordings.days} days, each event ${years(p.productAnalytics.years).en}, at the analytics provider. Withdrawing your consent stops both at once, in every tab of Peal you have open, and what was recorded before ends with its period; closing your account deletes your events and your recordings there. Your choice is asked again after six months`,
      fr: `Un enregistrement ${p.sessionRecordings.days} jours, chaque événement ${years(p.productAnalytics.years).fr}, chez le prestataire de mesure d’usage. Retirer votre consentement arrête les deux aussitôt, dans chaque onglet de Peal ouvert, et ce qui a été enregistré avant prend fin au terme de sa durée ; la fermeture de votre compte y supprime vos événements et vos enregistrements. Votre choix vous est redemandé au bout de six mois`,
    },
    source: {
      en: "Your use of the web app, once you allowed it",
      fr: "Votre utilisation de l’application web, une fois que vous l’avez autorisée",
    },
  },
  {
    // Peal's own site, docs and blog, where the operator measures them:
    // the policy says "on a server whose operator…".
    applies: "always",
    data: {
      en: "On a server whose operator measures its website, its documentation and its blog: the pages you open, as their address without its query, when, how long you stayed and how far down you scrolled; the site you came from, as its domain alone; the campaign labels of the link you followed (source, medium and campaign); which of a fixed list of buttons you clicked; how many accounts you tried in the price calculator; that you searched the documentation, with the length of what you typed and the number of results, never the text; how fast the page loaded; your browser’s family and version, your system, the kind of device, and the size of the window and the screen; and an identifier for the day, which the analytics provider works out from your IP address and your browser’s description with a key it deletes each day, keeping neither the address nor that description. Nothing is stored in your browser for it, and it names nobody. A browser that sends Do Not Track or Global Privacy Control isn’t measured at all",
      fr: "Sur un serveur dont l’exploitant mesure son site, sa documentation et son blog : les pages que vous ouvrez, sous forme d’adresse sans ses paramètres, quand, combien de temps vous y restez et jusqu’où vous faites défiler la page ; le site d’où vous venez, par son seul nom de domaine ; les étiquettes de campagne du lien que vous avez suivi (source, support et campagne) ; lequel d’une liste fixe de boutons vous avez cliqué ; combien de comptes vous avez essayés dans le calculateur de prix ; que vous avez cherché dans la documentation, avec la longueur de ce que vous avez tapé et le nombre de résultats, jamais le texte ; la vitesse de chargement de la page ; la famille et la version de votre navigateur, votre système, le type d’appareil et la taille de la fenêtre et de l’écran ; et un identifiant pour la journée, que le prestataire de mesure d’usage calcule à partir de votre adresse IP et de la description de votre navigateur avec une clé qu’il supprime chaque jour, sans garder ni l’adresse ni cette description. Rien n’est enregistré dans votre navigateur pour cela, et rien ne vous nomme. Un navigateur qui envoie Do Not Track ou Global Privacy Control n’est pas mesuré du tout",
    },
    id: "siteMeasurement",
    legalBasis: {
      en: "Legitimate interests (GDPR Article 6(1)(f)): counting visits, for our own statistics alone",
      fr: "Intérêts légitimes (RGPD, article 6, paragraphe 1, point f) : compter les visites, pour nos seules statistiques",
    },
    name: {
      en: "Website measurement",
      fr: "Mesure d’audience du site",
    },
    // The provider's plan sets the period, as for product analytics.
    operatorSet: true,
    purposes: {
      en: "Count which pages are read and where visitors come from, to improve the website",
      fr: "Compter quelles pages sont lues et d’où viennent les visiteurs, pour améliorer le site",
    },
    retention: {
      en: `Each event ${years(p.productAnalytics.years).en}, at the analytics provider`,
      fr: `Chaque événement ${years(p.productAnalytics.years).fr}, chez le prestataire de mesure d’usage`,
    },
    source: {
      en: "Your visits to the website, the documentation and the blog",
      fr: "Vos visites du site, de la documentation et du blog",
    },
  },
  {
    applies: "always",
    data: {
      en: `Only once you allow it: the same events under an identifier kept in a cookie in your browser for ${String(p.siteConsent.days)} days, shared by the website, the documentation and the blog; and, if you create an account in that browser, the link between that identifier and your account, made once when the account is created, after which the cookie is removed`,
      fr: `Seulement une fois que vous l’autorisez : les mêmes événements sous un identifiant gardé dans un cookie de votre navigateur pendant ${String(p.siteConsent.days)} jours, commun au site, à la documentation et au blog ; et, si vous créez un compte dans ce navigateur, le lien entre cet identifiant et votre compte, fait une seule fois à la création du compte, après quoi le cookie est supprimé`,
    },
    id: "siteJourney",
    legalBasis: {
      en: "Your consent (GDPR Article 6(1)(a)), and, for the cookie, article 82 of the French data protection act. You can withdraw it under Cookie settings at any time",
      fr: "Votre consentement (RGPD, article 6, paragraphe 1, point a) et, pour le cookie, l’article 82 de la loi Informatique et Libertés. Vous pouvez le retirer à tout moment dans les Paramètres des cookies",
    },
    name: {
      en: "Website visits linked across visits and to your account",
      fr: "Visites du site reliées entre elles et à votre compte",
    },
    operatorSet: true,
    purposes: {
      en: "See which pages lead to a sign-up",
      fr: "Voir quelles pages mènent à une inscription",
    },
    retention: {
      en: `The cookie ${String(p.siteConsent.days)} days, each event ${years(p.productAnalytics.years).en}, at the analytics provider. Withdrawing your consent removes the cookie at once, and what was measured before ends with its period; closing your account deletes the events linked to it. Your choice is asked again after six months`,
      fr: `Le cookie ${String(p.siteConsent.days)} jours, chaque événement ${years(p.productAnalytics.years).fr}, chez le prestataire de mesure d’usage. Retirer votre consentement supprime aussitôt le cookie, et ce qui a été mesuré avant prend fin au terme de sa durée ; la fermeture de votre compte supprime les événements qui y sont liés. Votre choix vous est redemandé au bout de six mois`,
    },
    source: {
      en: "Your visits, once you allowed it",
      fr: "Vos visites, une fois que vous l’avez autorisé",
    },
  },
  {
    // On a server that bills whose operator also links its Stripe account
    // to its PostHog project (a data warehouse source, set up in PostHog,
    // not by this software), as product analytics says "on a server
    // where…".
    applies: "billing",
    data: {
      en: "On a server whose operator links its payment provider’s account to its analytics provider: a copy of the records the payment provider holds of paying customers, as it holds them: their names, email addresses and billing addresses, and their subscriptions, invoices and payments",
      fr: "Sur un serveur dont l’exploitant relie le compte de son prestataire de paiement à son prestataire de mesure d’usage : une copie des fiches que le prestataire de paiement tient des clients payants, telles qu’il les tient : leurs noms, adresses e-mail et adresses de facturation, et leurs abonnements, factures et paiements",
    },
    id: "billingAnalytics",
    legalBasis: {
      en: "Legitimate interests (GDPR Article 6(1)(f)): understanding revenue, cancellations and the plans customers choose, to run the service",
      fr: "Intérêts légitimes (RGPD, article 6, paragraphe 1, point f) : comprendre le chiffre d’affaires, les résiliations et les offres que choisissent les clients, pour faire fonctionner le service",
    },
    name: {
      en: "Billing data in product analytics",
      fr: "Données de facturation dans la mesure d’usage",
    },
    // The operator links the two providers, and decides how long.
    operatorSet: true,
    purposes: {
      en: "Understand revenue, cancellations and which plans customers choose",
      fr: "Comprendre le chiffre d’affaires, les résiliations et les offres que choisissent les clients",
    },
    retention: {
      en: "As long as the payment provider holds each record and the link stays on, at the analytics provider. The copy follows the payment provider’s notifications: a record it deletes is deleted from the copy at the next sync. Removing the link deletes the copy",
      fr: "Tant que le prestataire de paiement tient chaque fiche et que le lien reste actif, chez le prestataire de mesure d’usage. La copie suit les notifications du prestataire de paiement : une fiche qu’il supprime est supprimée de la copie à la synchronisation suivante. Retirer le lien supprime la copie",
    },
    source: {
      en: "The payment provider",
      fr: "Le prestataire de paiement",
    },
  },
  {
    // Where the operator offers a support chat (PEAL_CRISP_WEBSITE_ID).
    applies: "always",
    data: {
      en: "On a server whose operator offers a support chat, once you open it: the messages and files you and the operator’s staff exchange, when, and the email address you leave there to be answered by email; your IP address, your browser and system, your language, and the page you wrote from; in the app, your name, your email address, your account’s and your workspace’s identifiers; and an identifier of the conversation kept in a cookie of your browser, so that you find it again. Nothing reaches the chat’s provider before you open the chat, unless that cookie remains from a chat you opened before",
      fr: "Sur un serveur dont l’exploitant propose une discussion d’assistance, une fois que vous l’ouvrez : les messages et les fichiers que vous échangez avec l’équipe de l’exploitant, et quand, et l’adresse e-mail que vous y laissez pour qu’on vous réponde par e-mail ; votre adresse IP, votre navigateur et votre système, votre langue, et la page depuis laquelle vous écrivez ; dans l’application, votre nom, votre adresse e-mail, les identifiants de votre compte et de votre espace de travail ; et un identifiant de la discussion gardé dans un cookie de votre navigateur, pour que vous la retrouviez. Rien ne parvient au prestataire de la discussion avant que vous l’ouvriez, sauf si ce cookie reste d’une discussion que vous avez ouverte auparavant",
    },
    id: "supportChat",
    legalBasis: {
      en: "Legitimate interests (GDPR Article 6(1)(f)): answering the questions you ask us; for customers, the performance of the contract. The cookie is needed for the chat you asked for (article 82 of the French data protection act)",
      fr: "Intérêts légitimes (RGPD, article 6, paragraphe 1, point f) : répondre aux questions que vous nous posez ; pour les clients, l’exécution du contrat. Le cookie est nécessaire à la discussion que vous avez demandée (article 82 de la loi Informatique et Libertés)",
    },
    name: {
      en: "Support chat",
      fr: "Discussion d’assistance",
    },
    // The provider keeps it; the operator's staff delete it.
    operatorSet: true,
    purposes: {
      en: "Answer your questions, and help you use the service",
      fr: "Répondre à vos questions, et vous aider à utiliser le service",
    },
    retention: {
      en: `${years(p.supportConversations.years).en} after the conversation’s last message, at the chat’s provider, then deleted; the cookie ${String(p.supportCookie.days)} days. You can ask for a conversation to be deleted sooner at any time`,
      fr: `${years(p.supportConversations.years).fr} après le dernier message de la discussion, chez le prestataire de la discussion, puis supprimée ; le cookie ${String(p.supportCookie.days)} jours. Vous pouvez demander à tout moment qu’une discussion soit supprimée plus tôt`,
    },
    source: {
      en: "You, when you write to us in the chat",
      fr: "Vous, quand vous nous écrivez dans la discussion",
    },
  },
  {
    applies: "always",
    data: {
      en: "The action, its time and reason, and for each change staff make while acting as an account, the operation, workspace and ids it named, never its content",
      fr: "L’action, sa date et son motif, et pour chaque modification faite par l’équipe en agissant au nom d’un compte, l’opération, l’espace de travail et les identifiants visés, jamais le contenu",
    },
    id: "staffActions",
    legalBasis: {
      en: "Legitimate interests (GDPR Article 6(1)(f)): accountability for staff’s access to accounts",
      fr: "Intérêts légitimes (RGPD, article 6, paragraphe 1, point f) : répondre de l’accès de l’équipe aux comptes",
    },
    name: {
      en: "Record of staff actions on accounts",
      fr: "Registre des actions de l’équipe sur les comptes",
    },
    operatorSet: false,
    purposes: {
      en: "Record what the operator’s staff do to accounts, and answer for it",
      fr: "Consigner ce que l’équipe de l’exploitant fait aux comptes, et en répondre",
    },
    retention: {
      en: `${p.auditLog.months} months; a ban and its lifting ${years(p.banRecords.years).en}, the period in which a claim about it can be brought, or ${p.banPastEnd.months} months after a longer ban ends, and a ban until lifted as long as it holds. Closing an account removes it from the record at once, but from a ban or its lifting, which keeps its reason with a keyed pseudonym of the email address for those ${years(p.banRecords.years).en}`,
      fr: `${p.auditLog.months} mois ; un bannissement et sa levée ${years(p.banRecords.years).fr}, le délai pour agir en justice à son sujet, ou ${p.banPastEnd.months} mois après la fin d’un bannissement plus long, et un bannissement jusqu’à la levée tant qu’il s’applique. La fermeture d’un compte l’en retire aussitôt, sauf d’un bannissement ou de sa levée, qui garde son motif avec un pseudonyme chiffré de l’adresse e-mail pendant ces ${years(p.banRecords.years).fr}`,
    },
    source: {
      en: "The operator’s staff, when they act on your account",
      fr: "L’équipe de l’exploitant, lorsqu’elle agit sur votre compte",
    },
  },
  {
    applies: "legalRetention",
    data: {
      en: "Name and email address; sign-in identifiers (never a password); references of payments (the payment provider’s customer ids)",
      fr: "Nom et adresse e-mail ; identifiants de connexion (jamais un mot de passe) ; références des paiements (les identifiants client du prestataire de paiement)",
    },
    id: "legalIdentification",
    legalBasis: {
      en: "Legal obligation (GDPR Article 6(1)(c)): loi n° 2004-575 du 21 juin 2004 (LCEN), Article 6, V, and décret n° 2021-1362 du 20 octobre 2021",
      fr: "Obligation légale (RGPD, article 6, paragraphe 1, point c) : loi n° 2004-575 du 21 juin 2004 (LCEN), article 6, V, et décret n° 2021-1362 du 20 octobre 2021",
    },
    name: {
      en: "Identification data, once an account is closed",
      fr: "Données d’identification, après la fermeture d’un compte",
    },
    operatorSet: false,
    purposes: {
      en: "Keep the data that identifies who contributed content, as French law requires of a host, and answer judicial authorities’ requests",
      fr: "Conserver les données permettant d’identifier quiconque a contribué à la création d’un contenu, comme la loi française l’impose à un hébergeur, et répondre aux réquisitions judiciaires",
    },
    retention: {
      en: `Name and email address: ${years(p.legalIdentity.years).en} after closing. Sign-in identifiers and payment references: ${years(p.legalAccount.years).en} after closing. Kept apart from the service, read only to answer a judicial authority’s request, then deleted`,
      fr: `Nom et adresse e-mail : ${years(p.legalIdentity.years).fr} après la fermeture. Identifiants de connexion et références des paiements : ${years(p.legalAccount.years).fr} après la fermeture. Conservées à l’écart du service, lues uniquement pour répondre à une réquisition judiciaire, puis supprimées`,
    },
    source: {
      en: "Your account, when you close it",
      fr: "Votre compte, lorsque vous le fermez",
    },
  },
  {
    applies: "legalRetention",
    data: {
      en: "For each, its time, IP address and protocol, and how it signed in",
      fr: "Pour chacune, sa date, son adresse IP et son protocole, et son moyen de connexion",
    },
    id: "legalConnections",
    legalBasis: {
      en: "Legal obligation (GDPR Article 6(1)(c)): loi n° 2004-575 du 21 juin 2004 (LCEN), Article 6, V, and décret n° 2021-1362 du 20 octobre 2021",
      fr: "Obligation légale (RGPD, article 6, paragraphe 1, point c) : loi n° 2004-575 du 21 juin 2004 (LCEN), article 6, V, et décret n° 2021-1362 du 20 octobre 2021",
    },
    name: {
      en: "Connections that create, change or delete content",
      fr: "Connexions qui créent, modifient ou suppriment un contenu",
    },
    operatorSet: false,
    purposes: {
      en: "Keep the data that identifies who contributed content, as French law requires of a host, and answer judicial authorities’ requests",
      fr: "Conserver les données permettant d’identifier quiconque a contribué à la création d’un contenu, comme la loi française l’impose à un hébergeur, et répondre aux réquisitions judiciaires",
    },
    retention: {
      en: `${years(p.legalConnections.years).en} from each connection, whether or not the account is closed`,
      fr: `${years(p.legalConnections.years).fr} à compter de chaque connexion, que le compte soit fermé ou non`,
    },
    source: {
      en: "Your requests that create, change or delete content: posts, articles, signatures, comments, messages, approvals, the feeds and rules that publish for you, the times a queue gives its posts, and media files and their descriptions, whether uploaded, made from a prompt or composed from your files",
      fr: "Vos requêtes qui créent, modifient ou suppriment un contenu : publications, articles, signatures, commentaires, messages, approbations, les flux et règles qui publient pour vous, les horaires qu’une file d’attente donne à ses publications, et fichiers de médias et leurs descriptions, qu’ils soient envoyés, créés à partir d’une consigne ou composés à partir de vos fichiers",
    },
  },
  {
    applies: "legalRetention",
    data: {
      // A point for counsel: whether, and when, Article 15 has the person
      // told of a request about them. Until then no export lists one.
      en: "Who answered, which authority asked, on what legal basis, about which account or workspace, and how many records were returned, never the data handed over. A copy of your data does not say whether an authority asked about you: the law can forbid telling you",
      fr: "Qui a répondu, quelle autorité demandait, sur quel fondement juridique, au sujet de quel compte ou espace de travail, et combien de données ont été renvoyées, jamais les données remises. Une copie de vos données ne dit pas si une autorité a fait une demande vous concernant : la loi peut interdire de vous le dire",
    },
    id: "legalDisclosures",
    legalBasis: {
      en: "Legal obligation (GDPR Article 6(1)(c)): accountability (GDPR Article 5(2)) for what is handed to authorities under the LCEN, Article 6, V",
      fr: "Obligation légale (RGPD, article 6, paragraphe 1, point c) : rendre compte (RGPD, article 5, paragraphe 2) de ce qui est remis aux autorités en application de la LCEN, article 6, V",
    },
    name: {
      en: "Record of answers to authorities’ requests",
      fr: "Registre des réponses aux réquisitions",
    },
    operatorSet: false,
    purposes: {
      en: "Show what was handed to which authority, and on what grounds",
      fr: "Établir ce qui a été remis à quelle autorité, et sur quel fondement",
    },
    retention: {
      en: `${years(p.legalDisclosures.years).en} from each answer`,
      fr: `${years(p.legalDisclosures.years).fr} à compter de chaque réponse`,
    },
    source: {
      en: "The operator’s staff, from the authority’s written request",
      fr: "L’équipe de l’exploitant, d’après la demande écrite de l’autorité",
    },
  },
  {
    applies: "always",
    data: {
      en: "Encrypted copies of the database",
      fr: "Des copies chiffrées de la base de données",
    },
    id: "backups",
    legalBasis: {
      en: "Legitimate interests (GDPR Article 6(1)(f)) and security of processing (Article 32): recovering the service after an incident",
      fr: "Intérêts légitimes (RGPD, article 6, paragraphe 1, point f) et sécurité du traitement (article 32) : rétablir le service après un incident",
    },
    name: {
      en: "Backups",
      fr: "Sauvegardes",
    },
    operatorSet: true,
    purposes: {
      en: "Recover the service and its data after an incident",
      fr: "Rétablir le service et ses données après un incident",
    },
    retention: {
      en: `Deleted data leaves the encrypted backups once four newer weekly backups were made: within ${p.backups.weeks} weeks while backups run as scheduled. A backup is restored only to recover from an incident; the deletions of accounts and workspaces made since that backup are then applied again before the service reopens`,
      fr: `Les données supprimées disparaissent des sauvegardes chiffrées une fois quatre sauvegardes hebdomadaires plus récentes faites : sous ${p.backups.weeks} semaines tant que les sauvegardes se font comme prévu. Une sauvegarde n’est restaurée que pour se remettre d’un incident ; les suppressions de comptes et d’espaces de travail faites depuis cette sauvegarde sont alors appliquées de nouveau avant la réouverture du service`,
    },
    source: {
      en: "The service’s database",
      fr: "La base de données du service",
    },
  },
  {
    applies: "always",
    data: {
      en: "The id of each deleted account and workspace, and the time, kept apart from the database; and, while the deletion of their records at the product analytics provider waits to be made, the same ids in the database’s job tables. No name, address or content",
      fr: "L’identifiant de chaque compte et espace de travail supprimé, et la date, conservés à l’écart de la base de données ; et, tant que la suppression de leurs fiches chez le prestataire de mesure d’usage reste à faire, les mêmes identifiants dans les tables de tâches de la base de données. Ni nom, ni adresse, ni contenu",
    },
    id: "erasureLedger",
    legalBasis: {
      en: "Legal obligation (GDPR Article 6(1)(c)): erasure (Article 17) and accountability (Article 5(2))",
      fr: "Obligation légale (RGPD, article 6, paragraphe 1, point c) : effacement (article 17) et responsabilité (article 5, paragraphe 2)",
    },
    name: {
      en: "Record of deletions",
      fr: "Registre des suppressions",
    },
    operatorSet: false,
    purposes: {
      en: "Apply deletions again when a backup is restored",
      fr: "Appliquer de nouveau les suppressions lorsqu’une sauvegarde est restaurée",
    },
    retention: {
      en: `${p.erasureLedger.days} days from each deletion, a little longer than the backups keep deleted data. A deletion at the product analytics provider still to be made keeps the erased ids in the database’s job tables until it is done, then up to 30 days (PEAL_CLUSTER_RETENTION)`,
      fr: `${p.erasureLedger.days} jours à compter de chaque suppression, un peu plus longtemps que les sauvegardes ne gardent les données supprimées. Une suppression encore à faire chez le prestataire de mesure d’usage garde les identifiants effacés dans les tables de tâches de la base de données jusqu’à ce qu’elle soit faite, puis jusqu’à 30 jours (PEAL_CLUSTER_RETENTION)`,
    },
    source: {
      en: "Your deletion of an account or a workspace",
      fr: "Votre suppression d’un compte ou d’un espace de travail",
    },
  },
];

/** Who receives personal data because of how the service works. */
export interface RecipientCategory {
  readonly applies: ProcessingCondition;
  readonly recipient: ProcessingText;
}

/**
 * The recipients the service has by design. The providers the operator
 * uses to run it (its sub-processors) are the operator's to declare.
 */
export const recipientCategories: readonly RecipientCategory[] = [
  {
    applies: "always",
    recipient: {
      en: "The other members of your workspaces, who see your name, email address and role",
      fr: "Les autres membres de vos espaces de travail, qui voient vos nom, adresse e-mail et rôle",
    },
  },
  {
    applies: "always",
    recipient: {
      en: "The platforms you publish to, which receive what you publish there and process it as controllers, under their own privacy policies",
      fr: "Les plateformes sur lesquelles vous publiez, qui reçoivent ce que vous y publiez et le traitent en tant que responsables de traitement, selon leurs propres politiques de confidentialité",
    },
  },
  {
    // On a server where ads are on, for the workspaces that boost a post.
    applies: "always",
    recipient: {
      en: "On a server where ads are on, the ad network a boost runs on (Meta Platforms, for ads on Facebook and Instagram), which receives what the ad needs: the post’s id, the budget, the dates, the audience asked for, and who benefits from the ad and who pays for it; it processes them as a controller, under its own terms and privacy policy. Google Ads, which Peal only reads, receives nothing from the service but its requests to read the accounts a member connected",
      fr: "Sur un serveur où les publicités sont activées, le réseau publicitaire sur lequel une mise en avant est diffusée (Meta Platforms, pour les publicités sur Facebook et Instagram), qui reçoit ce que la publicité demande : l’identifiant de la publication, le budget, les dates, l’audience demandée, et qui bénéficie de la publicité et qui la paie ; il les traite en tant que responsable de traitement, selon ses propres conditions et sa politique de confidentialité. Google Ads, que Peal ne fait que lire, ne reçoit du service que ses requêtes de lecture des comptes qu’un membre a connectés",
    },
  },
  {
    // On a server whose inbox reads Meta's direct messages.
    applies: "always",
    recipient: {
      en: "On a server whose inbox reads Messenger’s and Instagram’s direct messages, Meta Platforms, which receives the messages a member sends from Peal to a conversation on its service, and processes them as a controller, under its own terms and privacy policy",
      fr: "Sur un serveur dont la boîte de réception lit les messages privés de Messenger et d’Instagram, Meta Platforms, qui reçoit les messages qu’un membre envoie depuis Peal dans une conversation de son service, et les traite en tant que responsable de traitement, selon ses propres conditions et sa politique de confidentialité",
    },
  },
  {
    // On a server where a sign-in provider is set, for those who use it.
    applies: "always",
    recipient: {
      en: "When you sign in with a sign-in provider (Google, or the provider your server’s operator set), that provider, which learns that you sign in to this service; it processes this as a controller, under its own terms and privacy policy",
      fr: "Quand vous vous connectez avec un fournisseur de connexion (Google, ou celui que l’exploitant de votre serveur a choisi), ce fournisseur, qui apprend que vous vous connectez à ce service ; il le traite en tant que responsable de traitement, selon ses propres conditions et sa politique de confidentialité",
    },
  },
  {
    applies: "always",
    recipient: {
      en: "The people a member sends a review link to, who see without an account the post it shows, its images and videos, and, when the link lets them comment, the comments on it with the names of those who wrote them",
      fr: "Les personnes à qui un membre envoie un lien de relecture, qui voient sans compte la publication qu’il montre, ses images et vidéos, et, quand le lien permet de commenter, ses commentaires avec le nom de leurs auteurs",
    },
  },
  {
    applies: "always",
    recipient: {
      en: "The applications you or another member connect, such as an AI assistant through MCP, which read what that member can see in a workspace, under their provider’s terms",
      fr: "Les applications que vous ou un autre membre connectez, comme un assistant d’IA par MCP, qui lisent ce que ce membre peut voir dans un espace de travail, selon les conditions de leur fournisseur",
    },
  },
  {
    applies: "always",
    recipient: {
      en: "The operator’s staff, when they help you or enforce the terms: each action is recorded",
      fr: "L’équipe de l’exploitant, lorsqu’elle vous aide ou fait respecter les conditions : chaque action est consignée",
    },
  },
  {
    applies: "legalRetention",
    recipient: {
      en: "Judicial authorities, and the other authorities French law empowers, on their written request, for the identification data only: each answer is recorded",
      fr: "L’autorité judiciaire, et les autres autorités que la loi française habilite, sur leur demande écrite, pour les seules données d’identification : chaque réponse est consignée",
    },
  },
  {
    applies: "always",
    recipient: {
      en: "The providers the operator uses to run the service (its sub-processors), which the operator lists",
      fr: "Les prestataires auxquels l’exploitant recourt pour faire fonctionner le service (ses sous-traitants), dont l’exploitant donne la liste",
    },
  },
];

/** A right over personal data, and how to exercise it here. */
export interface DataRight {
  /** The GDPR article that gives it. */
  readonly article: string;
  readonly how: ProcessingText;
  readonly id: string;
  readonly right: ProcessingText;
}

/** The rights the GDPR gives, and what exercises each in the service. */
export const dataRights: readonly DataRight[] = [
  {
    article: "15",
    how: {
      en: "Download this copy at any time from your account settings, or with the command line",
      fr: "Téléchargez cette copie à tout moment depuis les paramètres de votre compte, ou avec la ligne de commande",
    },
    id: "access",
    right: {
      en: "Access the personal data held about you",
      fr: "Accéder aux données personnelles qui vous concernent",
    },
  },
  {
    article: "16",
    how: {
      en: "Change your name, language and password in your account settings; for anything else, write to the contact",
      fr: "Modifiez vos nom, langue et mot de passe dans les paramètres de votre compte ; pour le reste, écrivez au contact",
    },
    id: "rectification",
    right: {
      en: "Have it corrected",
      fr: "Les faire rectifier",
    },
  },
  {
    article: "17",
    how: {
      en: "Delete your account in your account settings, and a workspace in its settings: both take effect at once",
      fr: "Supprimez votre compte dans ses paramètres, et un espace de travail dans les siens : l’effet est immédiat",
    },
    id: "erasure",
    right: {
      en: "Have it erased",
      fr: "Les faire effacer",
    },
  },
  {
    article: "18",
    how: {
      en: "Write to the contact",
      fr: "Écrivez au contact",
    },
    id: "restriction",
    right: {
      en: "Restrict its processing",
      fr: "En limiter le traitement",
    },
  },
  {
    article: "20",
    how: {
      en: `This copy is JSON, a structured, machine-readable format; each media file comes with a link that downloads it for ${p.exportLinks.days} days`,
      fr: `Cette copie est en JSON, un format structuré et lisible par machine ; chaque fichier média est accompagné d’un lien qui le télécharge pendant ${p.exportLinks.days} jours`,
    },
    id: "portability",
    right: {
      en: "Receive it in a structured, machine-readable format",
      fr: "Les recevoir dans un format structuré et lisible par machine",
    },
  },
  {
    article: "21",
    how: {
      en: "Write to the contact, saying which processing based on legitimate interests you object to",
      fr: "Écrivez au contact, en indiquant le traitement fondé sur des intérêts légitimes auquel vous vous opposez",
    },
    id: "objection",
    right: {
      en: "Object to processing based on legitimate interests",
      fr: "Vous opposer à un traitement fondé sur des intérêts légitimes",
    },
  },
];

/** The right to complain to a supervisory authority (GDPR Article 77). */
export const complaintRight: ProcessingText = {
  en: "You can lodge a complaint with a data protection supervisory authority, in particular in the EU country where you live, where you work or where you think the infringement took place (GDPR Article 77)",
  fr: "Vous pouvez introduire une réclamation auprès d’une autorité de contrôle de la protection des données, notamment dans le pays de l’UE où vous résidez, où vous travaillez ou où vous estimez que la violation a eu lieu (RGPD, article 77)",
};

/**
 * The privacy policy's retention table in `locale`: a row for each
 * category, its name then how long it is kept.
 */
export const retentionTable = (
  locale: ProcessingLocale,
): readonly (readonly [data: string, keptFor: string])[] =>
  processingRegister.map(({ name, retention }) => [name[locale], retention[locale]]);
