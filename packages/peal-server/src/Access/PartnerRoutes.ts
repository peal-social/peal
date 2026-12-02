import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { ExternalId } from "peal-domain-access/Partner/Details";
import { PartnerScope } from "peal-domain-access/Partner/Scope";
import { Slug, WorkspaceName } from "peal-domain-access/Workspace/Slug.id";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Authenticator, type PartnerCaller } from "../Auth/Authenticator.ts";
import { digestOf } from "../Auth/Keys.ts";
import { enrolId, payerOf } from "../Billing/Payers.ts";
import { atSurface } from "../Public/Domain.ts";
import { drawPartnerKeyId, drawPartnerSecret, partnerStartOf } from "./PartnerSecrets.ts";

// A partner account's routes: issuing a key, for its people in their own
// session (the secret is drawn here and shown once), and what its keys do
// with the workspaces the partner owns, one per customer: list, make and
// offboard them. A key acts inside those workspaces on the models' own
// Apis (the session reads it, `Authenticator`); these routes are its
// partner's own. Every answer is JSON; a refusal names its kind.

const answer = (status: number, body: unknown) => HttpServerResponse.jsonUnsafe(body, { status });

const statusOf = (tag: string): number => {
  switch (tag) {
    case "Unauthorized":
      return 401;
    case "MissingPermission":
    case "PersonRequired":
    case "PermissionNotGrantable":
    case "SecondStepRequired":
    case "MissingScope":
      return 403;
    case "WorkspaceNotFound":
    case "PartnerNotFound":
    case "CustomerNotFound":
      return 404;
    case "ExternalIdTaken":
    case "SlugTaken":
    case "WorkspaceExists":
    case "KeyTaken":
      return 409;
    default:
      return 400;
  }
};

const refused = (failure: { readonly _tag: string }) => Effect.succeed(answer(statusOf(failure._tag), failure));

const KeyBody = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
  scopes: Schema.Array(PartnerScope),
  permissions: Schema.Array(Schema.String),
  expiresAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
});

/**
 * `POST /api/partner/keys`: a key for the partner account of the
 * workspace `Peal-Workspace` names, for a person in their own session with
 * partner:manage (`CreatePartnerKey` judges them). The answer carries the
 * secret, `key`, this once.
 */
const issue = Effect.gen(function* () {
  const request = yield* HttpServerRequest;
  const body = yield* request.json.pipe(Effect.flatMap(Schema.decodeUnknownEffect(KeyBody)), Effect.option);
  const named = request.headers[workspaceHeader];
  if (Option.isNone(body) || named === undefined) {
    return answer(400, { _tag: "BadRequest", message: "Send { name, scopes, permissions, expiresAt? } and the Peal-Workspace header." });
  }
  const access = yield* AccessApi.Client;
  const secret = yield* drawPartnerSecret;
  const start = partnerStartOf(secret);
  return yield* access
    .CreatePartnerKey(
      {
        keyId: yield* drawPartnerKeyId,
        workspaceId: WorkspaceId.make(named),
        name: body.value.name,
        start,
        digest: yield* digestOf(secret),
        scopes: body.value.scopes,
        permissions: body.value.permissions,
        expiresAt: body.value.expiresAt ?? null,
      },
      { headers: atSurface("api", request.headers), consistency: "strong" },
    )
    .pipe(
      Effect.map((receipt) => answer(201, { keyId: receipt.reply.keyId, start, key: secret })),
      Effect.catch((failure) => refused(failure)),
    );
});

/** The partner key a request presents, holding `scope`; its refusal answered otherwise. */
const withScope = <E extends { readonly _tag: string }, R>(
  scope: PartnerScope,
  act: (caller: PartnerCaller, request: HttpServerRequest) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest;
    const authenticator = yield* Authenticator;
    const caller = yield* authenticator.partnerKey(request.headers);
    if (!caller.scopes.includes(scope)) return answer(403, { _tag: "MissingScope", scope });
    return yield* act(caller, request);
  }).pipe(Effect.catch((failure) => refused(failure)));

/** `GET /api/partner/workspaces`: the workspaces the key's partner owns, by id, with its own id for each and their names. */
const list = withScope("workspaces:read", (caller) =>
  Effect.gen(function* () {
    const access = yield* AccessInternalApi.Client;
    const workspaces = [];
    for (const [id, externalId] of Object.entries(caller.tenant.customers)) {
      const standing = yield* access.Standing.get(WorkspaceId.make(id)).pipe(Effect.orDie);
      workspaces.push({ id, externalId, name: standing?.name ?? "" });
    }
    return answer(200, { workspaces });
  }),
);

const NewCustomer = Schema.Struct({
  name: WorkspaceName,
  externalId: Schema.optional(Schema.NullOr(ExternalId)),
  slug: Schema.optional(Slug),
});

/** A slug from the name's words and a random tail, so two customers of one name never meet. */
const slugOf = (name: string) => {
  const words = name
    .normalize("NFKD")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "")
    .slice(0, 36)
    .replaceAll(/-+$/gu, "");
  const tail = crypto.randomUUID().replaceAll("-", "").slice(0, 8);
  return Slug.make(words.length >= 2 ? `${words}-${tail}` : `workspace-${tail}`);
};

/**
 * `POST /api/partner/workspaces` `{ name, externalId?, slug? }`: a
 * workspace for one of the partner's customers, with no member, billed
 * with the partner's own (`AddWorkspace` to the home workspace's payer).
 * An external id the partner already gave answers 409 with its workspace.
 */
const create = withScope("workspaces:write", (caller, request) =>
  Effect.gen(function* () {
    const body = yield* request.json.pipe(Effect.flatMap(Schema.decodeUnknownEffect(NewCustomer)), Effect.option);
    if (Option.isNone(body)) return answer(400, { _tag: "BadRequest", message: "Send { name, externalId?, slug? }." });
    const access = yield* AccessInternalApi.Client;
    const billing = yield* BillingInternalApi.Client;
    const workspaceId = WorkspaceId.make(crypto.randomUUID());
    yield* access.AddCustomer(
      {
        partnerId: caller.partnerId,
        workspaceId,
        name: body.value.name,
        slug: body.value.slug ?? slugOf(body.value.name),
        externalId: body.value.externalId ?? null,
      },
      { consistency: "strong" },
    );
    // The customer pools with the partner: billed to whoever pays for the home workspace.
    const customerId = yield* payerOf(caller.partnerId);
    yield* billing
      .AddWorkspace({ workspaceId, customerId }, { commandId: enrolId(workspaceId, customerId), consistency: "strong" })
      .pipe(
        // Something counted for the new workspace first (`payerOf`), which billed it to itself, and a
        // workspace billed stays with its customer: the partner does not pay for it. Said, for staff to move.
        Effect.catchTag("BilledElsewhere", (elsewhere) =>
          Effect.logError("A partner's new workspace was billed to another customer first", {
            workspaceId,
            partnerCustomerId: customerId,
            billedTo: elsewhere.customerId,
          }),
        ),
        Effect.orDie,
      );
    return answer(201, { id: workspaceId, externalId: body.value.externalId ?? null, name: body.value.name });
  }),
);

/** `DELETE /api/partner/workspaces/:workspaceId`: offboard a customer; its workspace is erased like any deleted one. */
const offboard = withScope("workspaces:delete", (caller) =>
  Effect.gen(function* () {
    const params = yield* HttpRouter.params;
    const access = yield* AccessInternalApi.Client;
    const workspaceId = WorkspaceId.make(params["workspaceId"] ?? "");
    yield* access.OffboardCustomer({ partnerId: caller.partnerId, workspaceId }, { consistency: "strong" });
    return answer(202, { id: workspaceId, offboarding: true });
  }),
);

export const PartnerRoutes = Layer.mergeAll(
  HttpRouter.add("POST", "/api/partner/keys", issue),
  HttpRouter.add("GET", "/api/partner/workspaces", list),
  HttpRouter.add("POST", "/api/partner/workspaces", create),
  HttpRouter.add("DELETE", "/api/partner/workspaces/:workspaceId", offboard),
);
