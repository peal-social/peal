import * as Domain from "@alchemy.run/domain";
import { toCli } from "@alchemy.run/domain/Cli";
import type * as DomainCli from "@alchemy.run/domain/Cli";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { MemberApi as BillingApi } from "peal-domain-billing/MemberApi.api";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import * as Command from "effect/cli/Command";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { credential, login, logout } from "./SignIn.ts";

/**
 * What a person or a script gets of the short links at a terminal: the
 * default, read and set, one link's clicks, and the report. The views'
 * `list` and `snapshot` answer the model's own events and cursors, so they
 * are left out, as the staff and internal Apis are.
 */
export const shortLinksCommands = [
  "ChooseDefault",
  "List",
  "Default.get",
  "Clicks.get",
] as const satisfies ReadonlyArray<DomainCli.Exposable<typeof ShortLinksApi>>;

/** What `peal audit-logs` gives: the list. */
export const auditLogsCommands = ["List"] as const satisfies ReadonlyArray<DomainCli.Exposable<typeof AuditLogsApi>>;

/**
 * What `peal billing` gives: where the paying workspace's customer stands,
 * a month's usage meter by meter, and its spend caps.
 */
export const billingCommands = ["SetSpendCap", "Standing.get", "Usage.get"] as const satisfies ReadonlyArray<
  DomainCli.Exposable<typeof BillingApi>
>;

/**
 * What `peal social-accounts` gives: the workspace's accounts and each one's
 * details, naming, turning off and on and disconnecting them, and connect
 * links. Connecting one goes through a platform's sign-in in a browser.
 */
export const socialAccountsCommands = [
  "RenameAccount",
  "DisableAccount",
  "EnableAccount",
  "DisconnectAccount",
  "CreateLink",
  "RevokeLink",
  "Roster.get",
  "Details.get",
  "LinkStatus.get",
] as const satisfies ReadonlyArray<DomainCli.Exposable<typeof SocialAccountsApi>>;

/**
 * What `peal media` gives: declaring a file, the signed requests that send
 * its bytes (`target`), completing it, describing and deleting it, the
 * list, one file's details and the workspace's storage.
 */
export const mediaCommands = [
  "CreateUpload",
  "Target",
  "CompleteUpload",
  "DescribeAsset",
  "DeleteAsset",
  "List",
  "Details.get",
  "Usage.get",
] as const satisfies ReadonlyArray<DomainCli.Exposable<typeof MediaApi>>;

/**
 * What `peal publishing` gives: every command a member sends on posts,
 * changing and deleting a live post on its platform, queues, tags,
 * signatures, social account sets and each social account's defaults, the list and the
 * reads. Feeds, recycling, follow-ups and review links wait.
 */
export const publishingCommands = [
  "CreatePost",
  "EditPost",
  "SchedulePost",
  "SendPost",
  "UnschedulePost",
  "CancelPost",
  "DeletePost",
  "RetryTarget",
  "ConfirmTarget",
  "ApprovePost",
  "RejectPost",
  "ChooseApprovals",
  "EditTarget",
  "UnpublishTarget",
  "DropTarget",
  "LeaveOutRest",
  "CreateQueue",
  "ChangeQueue",
  "RemoveQueue",
  "CreateTag",
  "ChangeTag",
  "RemoveTag",
  "TagPost",
  "CreateSignature",
  "ChangeSignature",
  "RemoveSignature",
  "CreateSocialAccountSet",
  "ChangeSocialAccountSet",
  "RemoveSocialAccountSet",
  "SetDefaults",
  "ClearDefaults",
  "List",
  "Details.get",
  "Approvals.get",
  "Timetable.get",
  "TagCard.get",
  "PostTagList.get",
  "SignatureCard.get",
  "SetCard.get",
  "DefaultOptions.get",
] as const satisfies ReadonlyArray<DomainCli.Exposable<typeof PublishingApi>>;

/** Each domain's exposed calls, by its subcommand: what the help pages list. */
export const exposed = {
  "short-links": shortLinksCommands,
  "audit-logs": auditLogsCommands,
  billing: billingCommands,
  "social-accounts": socialAccountsCommands,
  media: mediaCommands,
  publishing: publishingCommands,
} as const;

/** Where each domain's Api answers on the server, as peal-server mounts them. */
export const rpcPaths = {
  "short-links": "/rpc/short-links",
  "audit-logs": "/rpc/audit-logs",
  billing: "/rpc/billing",
  "social-accounts": "/rpc/social-accounts",
  media: "/rpc/media",
  publishing: "/rpc/publishing",
} as const;

/**
 * The credential each call carries, as a bearer token: the API key
 * `PEAL_API_KEY` holds, else this terminal's sign-in (`peal login`). A key
 * acts in its own workspace; `PEAL_WORKSPACE`, when set, names it too, and
 * the server refuses a key from another; a sign-in acts in the workspace
 * `PEAL_WORKSPACE` names. Neither sends none, and the server answers
 * Unauthorized.
 */
const headers = Effect.all({
  key: credential,
  workspace: Config.option(Config.String("PEAL_WORKSPACE")),
}).pipe(
  Effect.map(({ key, workspace }) => ({
    ...Option.match(key, {
      onNone: () => ({}),
      onSome: (secret): Record<string, string> => ({ authorization: `Bearer ${Redacted.value(secret)}` }),
    }),
    ...Option.match(workspace, {
      onNone: () => ({}),
      onSome: (id): Record<string, string> => ({ "peal-workspace": id }),
    }),
  })),
);

/** The server's address, from `PEAL_URL`. */
const url = Config.String("PEAL_URL").pipe(Config.withDefault("http://localhost:8787"));

/** Each domain's calls over that domain's Domain protocol URL. */
const over = (path: string) =>
  Layer.unwrap(
    Effect.map(url, (base) => Domain.protocolHttp(`${base}${path}`).pipe(Layer.provide(FetchHttpClient.layer))),
  );

export const shortLinks = toCli(ShortLinksApi, { name: "short-links", expose: shortLinksCommands, headers }).pipe(
  Command.provide(over(rpcPaths["short-links"])),
);

export const auditLogs = toCli(AuditLogsApi, { name: "audit-logs", expose: auditLogsCommands, headers }).pipe(
  Command.provide(over(rpcPaths["audit-logs"])),
);

export const billing = toCli(BillingApi, { name: "billing", expose: billingCommands, headers }).pipe(
  Command.provide(over(rpcPaths.billing)),
);

export const socialAccounts = toCli(SocialAccountsApi, { name: "social-accounts", expose: socialAccountsCommands, headers }).pipe(
  Command.provide(over(rpcPaths["social-accounts"])),
);

export const media = toCli(MediaApi, { name: "media", expose: mediaCommands, headers }).pipe(
  Command.provide(over(rpcPaths.media)),
);

export const publishing = toCli(PublishingApi, { name: "publishing", expose: publishingCommands, headers }).pipe(
  Command.provide(over(rpcPaths.publishing)),
);

/** `peal`: one subcommand per domain. */
export const peal = Command.make("peal").pipe(
  Command.withDescription("Peal from a terminal: one subcommand per domain, each calling that domain's Api on the server PEAL_URL names."),
  Command.withSubcommands([login, logout, shortLinks, auditLogs, billing, socialAccounts, media, publishing]),
);
