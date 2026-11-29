import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { Authentication } from "./authentication.ts";
import { BillingUnavailable } from "./billing-unavailable.ts";
import { ChannelAccountTaken } from "./channel-account-taken.ts";
import { ChannelNotFound } from "./channel-not-found.ts";
import { ChannelSchema } from "./channels.ts";
import { DeletionIncomplete } from "./deletion-incomplete.ts";
import { docsLink } from "./docs-link.ts";
import { ExternalIdTaken } from "./external-id-taken.ts";
import { Forbidden } from "./forbidden.ts";
import { IdempotencyKeyReused } from "./idempotency-key-reused.ts";
import { InstantSchema } from "./instant.ts";
import { MediaStoreUnavailable } from "./media-store-unavailable.ts";
import { PartnerDetailsInvalid } from "./partner-details-invalid.ts";
import { PartnerHealthSchema } from "./partner-health.ts";
import { WorkspaceBusy } from "./workspace-busy.ts";
import { WorkspaceNotFound } from "./workspace-not-found.ts";

// A partner account is a product that embeds Peal: it owns one workspace
// for each of its own customers, acts in them with partner keys, and lets
// each customer connect their accounts through hosted links, without a
// Peal account. The server's rules (src/workspace/domain/partner.ts,
// customer-workspace.ts) are the source of the limits below; a test keeps
// them equal.

export const maxPartnerNameLength = 80;

export const maxPartnerLogoUrlLength = 2048;

/**
 * The least contrast a partner's accent colour keeps with the white card
 * of a hosted page and the page around it (WCAG 2's 3:1 for a line that
 * must be seen).
 */
export const minAccentContrast = 3;

/** How many return origins a partner registers at most. */
export const maxReturnOrigins = 20;

export const maxWorkspaceNameLength = 120;

export const maxExternalIdLength = 255;

export const defaultWorkspacePageSize = 50;

export const maxWorkspacePageSize = 100;

/** The longest `Idempotency-Key` a workspace creation takes. */
export const maxCreationKeyLength = 255;

/** How long Peal remembers a workspace creation's `Idempotency-Key`. */
export const creationKeyLifetimeHours = 24;

const uuid = (description: string) =>
  Schema.String.annotate({ format: "uuid" }).annotateKey({ description });

const embedding = docsLink("/developers/embedding", "Embedding Peal");

const operate = docsLink(
  "/developers/embedding/operate",
  "Run your customers' workspaces"
);

export const PartnerSchema = Schema.Struct({
  accentColor: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The colour drawn as a line beside the logo on the hosted pages, as `#RRGGBB`. Null for Peal's own look.",
  }),
  createdAt: InstantSchema.annotateKey({
    description: "When the partner account was created, in UTC (ISO 8601).",
  }),
  id: uuid("The partner account's id."),
  logoUrl: Schema.NullOr(Schema.String.annotate({ format: "uri" })).annotateKey(
    {
      description:
        "The address of the logo shown on the hosted pages, loaded from there. Null when there is none.",
    }
  ),
  name: Schema.String.annotateKey({
    description:
      "The partner's name, which its customers read on the hosted pages.",
  }),
  returnOrigins: Schema.Array(Schema.String).annotateKey({
    description: `The origins a hosted page may send a customer back to, ${String(maxReturnOrigins)} at most.`,
  }),
  workspaceId: uuid(
    "The id of the partner's home workspace, whose plan its workspaces share."
  ),
}).annotate({
  description: "A partner account, as its people and its keys read it.",
  identifier: "Partner",
});

export type Partner = typeof PartnerSchema.Type;

export const PartnerUsageDaySchema = Schema.Struct({
  channels: Schema.Int.annotateKey({
    description:
      "How many channels were connected across the partner's workspaces and its home workspace.",
  }),
  day: Schema.String.annotate({ format: "date" }).annotateKey({
    description: "The day, in UTC, as `2026-11-10`.",
  }),
  workspaces: Schema.Int.annotateKey({
    description: "How many workspaces the partner owned.",
  }),
}).annotate({
  description: "What a partner held at the end of a day (UTC).",
  identifier: "PartnerUsageDay",
});

export const PartnerUsageSchema = Schema.Struct({
  channels: Schema.Int.annotateKey({
    description:
      "How many channels are connected across the partner's workspaces and its home workspace, which one plan holds together.",
  }),
  days: Schema.Array(PartnerUsageDaySchema).annotateKey({
    description:
      "What the partner held at the end of each of the last 35 days.",
  }),
  workspaces: Schema.Int.annotateKey({
    description: "How many workspaces the partner owns.",
  }),
}).annotate({
  description:
    "What a partner account holds now, and what it held each of the last 35 days.",
  identifier: "PartnerUsage",
});

export type PartnerUsage = typeof PartnerUsageSchema.Type;

export const PartnerOverviewSchema = Schema.Struct({
  partner: PartnerSchema.annotateKey({ description: "The partner account." }),
  usage: PartnerUsageSchema.annotateKey({
    description: "What the partner account holds.",
  }),
}).annotate({
  description: "A partner account, with what it holds.",
  identifier: "PartnerOverview",
});

export type PartnerOverview = typeof PartnerOverviewSchema.Type;

export const CustomerWorkspaceSchema = Schema.Struct({
  channels: Schema.Int.annotateKey({
    description: "How many channels are connected in the workspace.",
  }),
  createdAt: InstantSchema.annotateKey({
    description: "When the workspace was created, in UTC (ISO 8601).",
  }),
  externalId: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The partner's own id for its customer. Null when it gave none.",
  }),
  id: uuid("The workspace's id."),
  name: Schema.String.annotateKey({ description: "The workspace's name." }),
}).annotate({
  description: "A workspace a partner owns: one of its customers.",
  identifier: "CustomerWorkspace",
});

export type CustomerWorkspace = typeof CustomerWorkspaceSchema.Type;

export const CustomerWorkspacePageSchema = Schema.Struct({
  next: Schema.NullOr(Schema.String).annotateKey({
    description:
      "What to pass as `before` for the next page. Null on the last page.",
  }),
  total: Schema.Int.annotateKey({
    description: "How many workspaces the filters find in all.",
  }),
  workspaces: Schema.Array(CustomerWorkspaceSchema).annotateKey({
    description: "The page's workspaces, newest first.",
  }),
}).annotate({
  description: "A page of the workspaces a partner owns, newest first.",
  identifier: "CustomerWorkspacePage",
});

export type CustomerWorkspacePage = typeof CustomerWorkspacePageSchema.Type;

const name = Schema.String.check(
  Schema.isBetweenLength(1, maxWorkspaceNameLength)
);

const externalId = Schema.String.check(
  Schema.isBetweenLength(1, maxExternalIdLength)
);

const nameDescription = `The workspace's name, from 1 to ${String(maxWorkspaceNameLength)} characters.`;

const externalIdDescription = `The partner's own id for its customer, from 1 to ${String(maxExternalIdLength)} characters, unique among the partner's workspaces.`;

export const NewCustomerWorkspaceSchema = Schema.Struct({
  externalId: Schema.optionalKey(externalId).annotateKey({
    description: `${externalIdDescription} None when left out.`,
  }),
  name: name.annotateKey({ description: nameDescription }),
}).annotate({
  description: "A new workspace for one of the partner's customers.",
  identifier: "NewCustomerWorkspace",
});

export type NewCustomerWorkspace = typeof NewCustomerWorkspaceSchema.Type;

export const CustomerWorkspaceChangeSchema = Schema.Struct({
  externalId: Schema.optionalKey(Schema.NullOr(externalId)).annotateKey({
    description: `${externalIdDescription} Null removes it.`,
  }),
  name: Schema.optionalKey(name).annotateKey({ description: nameDescription }),
}).annotate({
  description:
    "What to change of a partner's workspace: what is left out stays as it is.",
  identifier: "CustomerWorkspaceChange",
});

export type CustomerWorkspaceChange = typeof CustomerWorkspaceChangeSchema.Type;

/** How long a channel move waits for a lock another request holds. */
export const moveLockSeconds = 5;

export const ChannelMoveSchema = Schema.Struct({
  toWorkspaceId: uuid(
    "The id of the workspace the channel goes to, which the partner owns."
  ),
}).annotate({
  description: "Where to move a channel: another workspace of the partner.",
  identifier: "ChannelMove",
});

export type ChannelMove = typeof ChannelMoveSchema.Type;

export const MovedChannelSchema = Schema.Struct({
  channel: ChannelSchema.annotateKey({
    description: "The channel in the workspace it went to, under its new id.",
  }),
  postsLeft: Schema.Int.annotateKey({
    description:
      "How many posts of the workspace it left still had it to go out on (awaiting approval, scheduled or being published). They fail there for this channel, as for a disconnected one, unless changed.",
  }),
}).annotate({
  description: "A channel moved, and what it left behind.",
  identifier: "MovedChannel",
});

export type MovedChannel = typeof MovedChannelSchema.Type;

/** The filters and the page of a list of a partner's workspaces. */
const before = Schema.optionalKey(
  Schema.String.annotate({
    description:
      "The `next` of the page before, as it was answered, for the next page. The first page when left out.",
  })
);

const limit = Schema.optionalKey(
  Schema.Int.check(
    Schema.isBetween({ maximum: maxWorkspacePageSize, minimum: 1 })
  ).annotate({
    description: `How many workspaces to answer, from 1 to ${String(maxWorkspacePageSize)}. ${String(defaultWorkspacePageSize)} when left out.`,
  })
);

export const workspaceListQuery = {
  before,
  externalId: Schema.optionalKey(
    externalId.annotate({
      description: "Only the workspace with this external id, exactly.",
    })
  ),
  limit,
  name: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(120)).annotate({
      description:
        "Only the workspaces whose name holds this text, whatever its case.",
    })
  ),
};

const workspace = {
  workspaceId: Schema.String.annotate({
    description: "The workspace's id, as `partner.listWorkspaces` answers it.",
    format: "uuid",
  }),
};

const idempotencyKey = {
  "idempotency-key": Schema.optionalKey(
    Schema.String.check(
      Schema.isBetweenLength(1, maxCreationKeyLength)
    ).annotate({
      description: `Any text of your choosing, from 1 to ${String(maxCreationKeyLength)} characters (a UUID), that makes the request safe to send again for ${String(creationKeyLifetimeHours)} hours.`,
    })
  ),
};

const keyOnly =
  "Takes a partner key (`Authorization: Bearer peal_partner_…`): any other credential answers 403.";

/** A page of the partner's customers' health: the list's own paging. */
export const partnerHealthQuery = { before, limit };

/** What both copies of the partner's customers' health answer. */
export const partnerHealthDescription = `Answers, for each workspace the partner owns, what needs attention: its channels (\`connected\`, \`toReconnect\`: to reconnect, as \`channel.reconnect_needed\` told; \`off\`: turned off), its posts (\`scheduledNext7Days\`, \`awaitingApproval\`, \`failedLast7Days\`: finished in the last 7 days with a channel that failed, as \`post.failed\` told; \`unconfirmedLast7Days\`: one that may be live and must be checked) and its inbox (\`unanswered\`: threads with a comment waiting for an answer). It tells the state at the time of the call; webhooks tell each change as it happens. A section is null where the credential may not read it, never zero. The partner's home workspace is not listed: it is no customer. Newest first, ${defaultWorkspacePageSize} a page unless \`limit\` (at most ${maxWorkspacePageSize}) says otherwise, in the order and with the cursor of the list of the partner's workspaces (pass \`next\` as \`before\`; anything else is refused, 400): page through every customer to find those that need attention, as nothing filters them. \`account\` comes with the first page only: whether the account's workspaces, which share one plan and one channel count, hold more channels than the plan allows, and so schedule and publish nothing (null on a server that does not bill); with no customer yet, it is the home workspace's own standing.`;

/**
 * A partner's own account and the workspaces it owns, for its backend,
 * with a partner key. Inside each workspace, the same key calls the
 * workspace endpoints (`/api/v1/…`), naming the workspace in the
 * `Peal-Workspace` header, with the permissions it was given.
 */
export class PartnerApi extends HttpApiGroup.make("partner")
  .add(
    HttpApiEndpoint.get("get", "/", {
      error: Forbidden,
      success: PartnerOverviewSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `The partner account the key belongs to, with what it holds: the workspaces it owns and the channels connected across them and its home workspace, now and at the end of each of the last 35 days (UTC). ${keyOnly}`,
        externalDocs: embedding,
        summary: "Read the partner account",
      })
    ),
    HttpApiEndpoint.get("overview", "/overview", {
      error: [Forbidden, HttpApiError.BadRequest],
      query: partnerHealthQuery,
      success: PartnerHealthSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `${partnerHealthDescription} Each section needs the permission that reads it in a workspace: \`channel:read\`, \`post:read\`, \`engagement:read\`, and \`mayApprove\` says whether the key holds \`post:approve\`. Needs the scope workspaces:read. ${keyOnly}`,
        externalDocs: operate,
        summary: "See which customers need attention",
      })
    ),
    HttpApiEndpoint.get("listWorkspaces", "/workspaces", {
      error: [Forbidden, HttpApiError.BadRequest],
      query: workspaceListQuery,
      success: CustomerWorkspacePageSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Lists the workspaces the partner owns, newest first, each with the number of channels connected in it, ${defaultWorkspacePageSize} a page unless \`limit\` (at most ${maxWorkspacePageSize}) says otherwise. \`externalId\` finds the one workspace with that external id, exactly; \`name\` those whose name holds the text, whatever its case. \`total\` counts what the filters find; pass the page's \`next\` as \`before\` for the next page, as it is: it is a position in the list, which stays good when workspaces before it are offboarded, and anything else is refused (400). Needs the scope workspaces:read. ${keyOnly}`,
        externalDocs: embedding,
        summary: "List the partner's workspaces",
      })
    ),
    HttpApiEndpoint.post("createWorkspace", "/workspaces", {
      error: [
        Forbidden,
        PartnerDetailsInvalid,
        ExternalIdTaken,
        IdempotencyKeyReused,
        WorkspaceNotFound,
      ],
      headers: idempotencyKey,
      payload: NewCustomerWorkspaceSchema,
      success: CustomerWorkspaceSchema.pipe(HttpApiSchema.status(201)),
    }).annotateMerge(
      OpenApi.annotations({
        description: `Creates a workspace for one of the partner's customers: it has no members, shares the plan of the partner's home workspace, and the partner's keys act in it. \`externalId\`, the partner's own id for its customer, is unique among the partner's workspaces: a second workspace with it answers 409 \`ExternalIdTaken\` with the id of the one that has it, so a creation sent twice never makes two. Send an \`Idempotency-Key\` header (any text of your choosing, at most ${maxCreationKeyLength} characters, such as a UUID) to make a request safe to send again: within ${creationKeyLifetimeHours} hours, the same key with the same body answers the workspace the first request made, as it now stands, and makes no other; the same key with another body is refused (\`IdempotencyKeyReused\`), and answers \`WorkspaceNotFound\` once that workspace was deleted. Keys are kept per partner, as digests. Needs the scope workspaces:write. ${keyOnly}`,
        externalDocs: embedding,
        summary: "Create a workspace for a customer",
      })
    ),
    HttpApiEndpoint.get("getWorkspace", "/workspaces/:workspaceId", {
      error: [Forbidden, WorkspaceNotFound],
      params: workspace,
      success: CustomerWorkspaceSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `One workspace the partner owns, with the number of channels connected in it. A workspace of anyone else answers 404, as one that does not exist. Needs the scope workspaces:read. ${keyOnly}`,
        externalDocs: embedding,
        summary: "Read a workspace of the partner",
      })
    ),
    HttpApiEndpoint.patch("updateWorkspace", "/workspaces/:workspaceId", {
      error: [
        Forbidden,
        WorkspaceNotFound,
        PartnerDetailsInvalid,
        ExternalIdTaken,
      ],
      params: workspace,
      payload: CustomerWorkspaceChangeSchema,
      success: CustomerWorkspaceSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Changes a workspace's name or external id: what is left out stays as it is, and a null \`externalId\` removes it. An external id another of the partner's workspaces has answers 409 \`ExternalIdTaken\`. Needs the scope workspaces:write. ${keyOnly}`,
        externalDocs: embedding,
        summary: "Change a workspace of the partner",
      })
    ),
    HttpApiEndpoint.post(
      "moveChannel",
      "/workspaces/:workspaceId/channels/:channelId/move",
      {
        error: [
          Forbidden,
          WorkspaceNotFound,
          ChannelNotFound,
          ChannelAccountTaken,
          IdempotencyKeyReused,
          WorkspaceBusy,
        ],
        headers: idempotencyKey,
        params: {
          ...workspace,
          channelId: Schema.String.annotate({
            description: "The id of the channel to move, in that workspace.",
            format: "uuid",
          }),
        },
        payload: ChannelMoveSchema,
        success: MovedChannelSchema,
      }
    ).annotateMerge(
      OpenApi.annotations({
        description: `Moves a channel from a workspace the partner owns to another one it owns (\`toWorkspaceId\`), without a new sign-in: the account, its tokens and its status go with it, and the platform is asked nothing. Answers the channel in the workspace it went to, under a new id, and \`postsLeft\`: how many posts of the workspace it left still had it to go out on. In the workspace it left, it is disconnected (\`channel.disconnected\` there, \`channel.connected\` in the other). What belongs to the workspace it left stays there: its posts, those scheduled on the channel included, which fail there as a disconnected channel's do unless they are changed first; the analytics of its posts, kept a week as a disconnected channel's are, should it come back; its inbox threads and direct messages, which end as a disconnected channel's do. Its name in the workspace is left behind too. The workspace it goes to starts reading the account afresh. The workspaces share one plan, so the move counts no channel more. A workspace that has a channel of the same account, or the workspace the channel is in, answers 409 \`ChannelAccountTaken\`. While a call through the channel is in flight for the workspace it leaves (a post, a change of a live post, a follow-up, a reply, an answer to a review or a direct message), or another request holds either workspace for more than ${String(moveLockSeconds)} seconds (an offboarding), it answers 409 \`WorkspaceBusy\`: send it again a moment later. Reads through the channel are not waited for. Send an \`Idempotency-Key\` header to make the request safe to send again: within ${creationKeyLifetimeHours} hours, the same key with the same request answers the channel the first one moved, as it now stands, and moves nothing; the same key with another request answers 409 \`IdempotencyKeyReused\`. Keys are the partner's, shared with workspace creation. Needs the scope workspaces:write, and the key's permissions channel:connect and channel:disconnect. ${keyOnly}`,
        externalDocs: operate,
        summary: "Move a channel to another workspace of the partner",
      })
    ),
    HttpApiEndpoint.delete("deleteWorkspace", "/workspaces/:workspaceId", {
      error: [
        Forbidden,
        WorkspaceNotFound,
        WorkspaceBusy,
        BillingUnavailable,
        MediaStoreUnavailable,
        DeletionIncomplete,
      ],
      params: workspace,
      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Offboards a customer: deletes the workspace and everything in it, for good, as deleting a workspace does for its owner: its channels and their tokens (revoked at the platforms that take it, when no other workspace connects the same account), its posts, scheduled ones included, which then go out nowhere, its media and their files, its analytics, its webhook endpoints and their logs, its connect links. It cannot be undone. Answers 409 while a post of the workspace is being published (\`WorkspaceBusy\`): send it again a moment later. The deletion is recorded by id in the object store before it is done, so that a restored backup deletes the workspace again; when the store cannot be reached, nothing is deleted (503 \`MediaStoreUnavailable\`). Only a workspace the partner owns: any other answers 404. Needs the scope workspaces:delete. ${keyOnly}`,
        externalDocs: operate,
        summary: "Delete a workspace of the partner",
      })
    )
  )
  .middleware(Authentication)
  .prefix("/api/v1/partner") {}
