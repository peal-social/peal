import type { ClientImpl } from "@alchemy.run/domain/Aggregate";
import type { ViewStore } from "@alchemy.run/domain/Platform";
import type { Actor, Forbidden, HumanSessionRequired } from "@peal/domain";
import {
  adProposalsLength,
  ConnectAdAccount,
  CreateConnectLink,
  CreateReviewBatch,
  CurrentActor,
  InviteMember,
  invitationExpiry,
  isCleanedUpAdAccount,
  isOpenAdProposal,
  isOpenConnectLink,
  isOpenReviewBatch,
  IssueApiKey,
  lengthOf,
  maxAdAccounts,
  maxApiKeys,
  maxOpenAdProposals,
  maxOpenAdProposalsLength,
  maxOpenConnectLinks,
  maxOpenInvitations,
  maxOpenReviewBatches,
  maxWebhookEndpoints,
  PendingInvitation,
  ProposeAdChange,
  RegisterWebhookEndpoint,
  requireHumanOwner,
  requireWorkspaceAccess,
  ReviewBatchStatus,
  WorkspaceAds,
  WorkspaceConnections,
  WorkspaceKeys,
  WorkspaceListFull,
  WorkspaceMembers,
  WorkspaceReviews,
  WorkspaceWebhooks,
} from "@peal/domain";
import { AdAccountStatus, AdChangeStatus } from "@peal/shared/Ads";
import type { WorkspaceId } from "@peal/shared/Ids";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

type Command = Parameters<ClientImpl["send"]>[0];
type ViewState = Effect.Success<ReturnType<ViewStore["read"]>>["state"];
export type ReadView = (view: string, key: string) => ReturnType<ViewStore["read"]>;

const ListCommand = Schema.Union([
  ConnectAdAccount,
  CreateConnectLink,
  CreateReviewBatch,
  InviteMember,
  IssueApiKey,
  ProposeAdChange,
  RegisterWebhookEndpoint,
]);

const isListCommand = Schema.is(ListCommand);

// What each list has to say about how full it is, as the views store it.
const Entries = Schema.Record(Schema.String, Schema.ObjectKeyword);

const isStoredAdAccounts = Schema.is(
  Schema.Struct({
    accounts: Schema.Record(
      Schema.String,
      Schema.Struct({
        currentMonthSpendCents: Schema.Finite,
        displayName: Schema.String,
        status: AdAccountStatus,
      }),
    ),
  }),
);

const storedBatches = Schema.decodeUnknownOption(
  Schema.toCodecJson(
    Schema.Struct({
      batches: Schema.Record(
        Schema.String,
        Schema.Struct({ expiresAt: Schema.DateTimeUtc, status: ReviewBatchStatus }),
      ),
    }),
  ),
);

const storedEndpoints = Schema.decodeUnknownOption(Schema.Struct({ endpoints: Entries }));

const storedInvitations = Schema.decodeUnknownOption(
  Schema.toCodecJson(
    Schema.Struct({ invitations: Schema.Record(Schema.String, PendingInvitation) }),
  ),
);

const storedKeys = Schema.decodeUnknownOption(Schema.Struct({ apiKeys: Entries }));

const storedLinks = Schema.decodeUnknownOption(
  Schema.toCodecJson(
    Schema.Struct({
      connectLinks: Schema.Record(
        Schema.String,
        Schema.Struct({ expiresAt: Schema.DateTimeUtc, maxUses: Schema.Int, uses: Schema.Int }),
      ),
    }),
  ),
);

const isStoredProposals = Schema.is(
  Schema.Struct({
    proposals: Schema.Record(Schema.String, Schema.Struct({ status: AdChangeStatus })),
  }),
);

/** The list a command adds one entry to. */
interface TargetList {
  /** Who may add to it. */
  readonly access: Effect.Effect<Actor, Forbidden | HumanSessionRequired, CurrentActor>;
  readonly id: string;
  readonly max: number;
  /** Whether what is there leaves no room for this one, however few they are. */
  readonly isTooLong?: (open: Readonly<Record<string, object>>) => boolean;
  /** The entries that count, by id. */
  readonly open: (state: ViewState, now: DateTime.Utc) => Readonly<Record<string, object>>;
  readonly reason: string;
  readonly view: string;
}

const ownerAccess = (workspaceId: WorkspaceId) => requireHumanOwner(workspaceId, "add to a list");

const reasonOf = ({
  max,
  entries,
  wayOut,
}: {
  readonly max: number;
  readonly entries: string;
  readonly wayOut: string;
}): string =>
  `This workspace already has ${String(max)} ${entries}. ${wayOut} some of them, then try again.`;

const targetListOf = (command: typeof ListCommand.Type): TargetList =>
  Match.valueTags(command, {
    ConnectAdAccount: ({ adAccountId, workspaceId }): TargetList => ({
      access: requireWorkspaceAccess(workspaceId, "connections:manage"),
      id: adAccountId,
      max: maxAdAccounts,
      // One that was just disconnected counts until the hourly cleanup is done with it, or
      // connecting and disconnecting would fill the list all the same.
      open: (state) =>
        isStoredAdAccounts(state)
          ? Record.filter(state.accounts, (account) => !isCleanedUpAdAccount(account))
          : {},
      reason: `This workspace already has ${String(maxAdAccounts)} ad accounts. Disconnect some of them, then try again in an hour.`,
      view: WorkspaceAds.viewName,
    }),
    CreateConnectLink: ({ connectLinkId, workspaceId }): TargetList => ({
      access: ownerAccess(workspaceId),
      id: connectLinkId,
      max: maxOpenConnectLinks,
      open: (state, now) =>
        Record.filter(
          Option.match(storedLinks(state), {
            onNone: () => ({}),
            onSome: (view) => view.connectLinks,
          }),
          (link) => isOpenConnectLink(link, now),
        ),
      reason: reasonOf({
        max: maxOpenConnectLinks,
        entries: "open connect links",
        wayOut: "Revoke",
      }),
      view: WorkspaceConnections.viewName,
    }),
    CreateReviewBatch: ({ reviewBatchId, workspaceId }): TargetList => ({
      access: requireWorkspaceAccess(workspaceId, "workspace:write", "workspace:write"),
      id: reviewBatchId,
      max: maxOpenReviewBatches,
      open: (state, now) =>
        Record.filter(
          Option.match(storedBatches(state), {
            onNone: () => ({}),
            onSome: (view) => view.batches,
          }),
          (batch) => isOpenReviewBatch(batch, now),
        ),
      reason: reasonOf({
        max: maxOpenReviewBatches,
        entries: "open review links",
        wayOut: "Revoke",
      }),
      view: WorkspaceReviews.viewName,
    }),
    InviteMember: ({ invitationId, workspaceId }): TargetList => ({
      access: ownerAccess(workspaceId),
      id: invitationId,
      max: maxOpenInvitations,
      open: (state, now) =>
        Record.filter(
          Option.match(storedInvitations(state), {
            onNone: () => ({}),
            onSome: (view) => view.invitations,
          }),
          (invitation) => {
            const expiresAt = invitationExpiry(invitation);

            return expiresAt !== null && DateTime.isGreaterThan(expiresAt, now);
          },
        ),
      reason: reasonOf({ max: maxOpenInvitations, entries: "open invitations", wayOut: "Revoke" }),
      view: WorkspaceMembers.viewName,
    }),
    IssueApiKey: ({ apiKeyId, workspaceId }): TargetList => ({
      access: ownerAccess(workspaceId),
      id: apiKeyId,
      max: maxApiKeys,
      open: (state) =>
        Option.match(storedKeys(state), { onNone: () => ({}), onSome: (view) => view.apiKeys }),
      reason: reasonOf({ max: maxApiKeys, entries: "API keys", wayOut: "Revoke" }),
      view: WorkspaceKeys.viewName,
    }),
    ProposeAdChange: (proposal): TargetList => ({
      access: requireWorkspaceAccess(proposal.workspaceId, "ads:propose", "ads:propose"),
      id: proposal.proposalId,
      isTooLong: (open) => adProposalsLength(open) + lengthOf(proposal) > maxOpenAdProposalsLength,
      max: maxOpenAdProposals,
      open: (state) =>
        isStoredProposals(state) ? Record.filter(state.proposals, isOpenAdProposal) : {},
      reason:
        "This workspace has as many open ad changes as it can. An owner has to approve or reject some of them, then try again.",
      view: WorkspaceAds.viewName,
    }),
    RegisterWebhookEndpoint: ({ endpointId, workspaceId }): TargetList => ({
      access: ownerAccess(workspaceId),
      id: endpointId,
      max: maxWebhookEndpoints,
      open: (state) =>
        Option.match(storedEndpoints(state), {
          onNone: () => ({}),
          onSome: (view) => view.endpoints,
        }),
      reason: reasonOf({
        max: maxWebhookEndpoints,
        entries: "webhook endpoints",
        wayOut: "Remove",
      }),
      view: WorkspaceWebhooks.viewName,
    }),
  });

/**
 * Refuses one more entry in a list of the workspace that is full. The list is read as it is stored,
 * so it may miss the last changes. Only someone who may add to it learns that it is full: for
 * anyone else, the command itself answers.
 */
export const requireRoomInList = (
  readView: ReadView,
  command: Command,
): Effect.Effect<void, WorkspaceListFull> =>
  Effect.gen(function* () {
    const maybeActor = yield* Effect.serviceOption(CurrentActor);
    if (!isListCommand(command) || Option.isNone(maybeActor)) {
      return;
    }

    const { access, id, isTooLong, max, open, reason, view } = targetListOf(command);
    const maybeAccess = yield* access.pipe(
      Effect.provideService(CurrentActor, maybeActor.value),
      Effect.option,
    );
    if (Option.isNone(maybeAccess)) {
      return;
    }

    const { state } = yield* readView(view, command.workspaceId);
    const now = yield* DateTime.now;
    const entries = open(state, now);
    // An entry that is there already is one sent again: the command answers it.
    const isFull = Record.size(entries) >= max || isTooLong?.(entries) === true;
    if (isFull && !Object.hasOwn(entries, id)) {
      return yield* new WorkspaceListFull({ reason });
    }
  });
