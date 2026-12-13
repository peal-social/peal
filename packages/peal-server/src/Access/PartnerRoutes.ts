import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { ConnectHost } from "peal-domain-access/Partner/ConnectDomain.view";
import { ExternalId } from "peal-domain-access/Partner/Details";
import { PartnerScope } from "peal-domain-access/Partner/Scope";
import { Slug, WorkspaceName } from "peal-domain-access/Workspace/Slug.id";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Authenticator, type PartnerCaller } from "../Auth/Authenticator.ts";
import { digestOf } from "../Auth/Keys.ts";
import { payerOf } from "../Billing/Payers.ts";
import { atSurface } from "../Public/Domain.ts";
import { randomUuid } from "../RandomIds.ts";
import { drawPartnerKeyId, drawPartnerSecret, partnerStartOf } from "./PartnerSecrets.ts";

// A partner account's routes: issuing a key, for its people in their own
// session (the secret is drawn here and shown once), and what its keys do
// with the workspaces the partner owns, one per customer: list, make and
// offboard them. A key acts inside those workspaces on the models' own
// Apis (the session reads it, `Authenticator`); these routes are its
// partner's own. Every answer is JSON; a refusal names its kind.

const answer = <T>(status: number, body: T) => HttpServerResponse.jsonUnsafe(body, { status });

const refusalStatuses: ReadonlyMap<string, number> = new Map([
  ["Unauthorized", 401],
  ["MissingPermission", 403],
  ["PersonRequired", 403],
  ["PermissionNotGrantable", 403],
  ["SecondStepRequired", 403],
  ["MissingScope", 403],
  ["WorkspaceNotFound", 404],
  ["PartnerNotFound", 404],
  ["CustomerNotFound", 404],
  ["ExternalIdTaken", 409],
  ["SlugTaken", 409],
  ["WorkspaceExists", 409],
  ["KeyTaken", 409],
]);

const statusOf = (tag: string): number => refusalStatuses.get(tag) ?? 400;

const refused = (failure: { readonly _tag: string }) =>
  Effect.succeed(answer(statusOf(failure._tag), failure));

const KeyBody = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
  scopes: Schema.Array(PartnerScope),
  permissions: Schema.Array(Schema.String),
  expiresAt: Schema.DateTimeUtcFromString.pipe(Schema.NullOr, Schema.optional),
});

/**
 * `POST /api/partner/keys`: a key for the partner account of the
 * workspace `Peal-Workspace` names, for a person in their own session with
 * partner:manage (`CreatePartnerKey` judges them). The answer carries the
 * secret, `key`, this once.
 */
const issue = Effect.gen(function* () {
  const request = yield* HttpServerRequest;
  const body = yield* request.json.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(KeyBody)),
    Effect.option,
  );
  const named = request.headers[workspaceHeader];
  if (Option.isNone(body) || named === undefined) {
    return answer(400, {
      _tag: "BadRequest",
      message: "Send { name, scopes, permissions, expiresAt? } and the Peal-Workspace header.",
    });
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
  act: (
    caller: PartnerCaller,
    request: HttpServerRequest,
  ) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest;
    const authenticator = yield* Authenticator;
    const caller = yield* authenticator.partnerKey(request.headers);
    if (!caller.scopes.includes(scope)) return answer(403, { _tag: "MissingScope", scope });
    return yield* act(caller, request);
  }).pipe(Effect.catch((failure) => refused(failure)));

/** Lists customer workspaces owned by a partner, sorted by id, with optional cursor pagination and bounded concurrency. */
export const listPartnerWorkspaces = Effect.fn(function* (
  caller: PartnerCaller,
  page?: { readonly after?: string | undefined; readonly limit?: number | undefined },
) {
  const access = yield* AccessInternalApi.Client;
  const all = Object.entries(caller.tenant.customers)
    .toSorted(([a], [b]) => Order.String(a, b))
    .filter(([id]) => page?.after === undefined || id > page.after);
  const slice = page?.limit === undefined ? all : all.slice(0, page.limit);
  const items = yield* Effect.forEach(
    slice,
    ([id, externalId]) =>
      access.Standing.get(WorkspaceId.make(id)).pipe(
        Effect.orDie,
        Effect.map((standing) => ({ id, externalId, name: standing?.name ?? "" })),
      ),
    { concurrency: 16 },
  );

  const last = slice.at(-1);
  return {
    items,
    nextAfter:
      page?.limit !== undefined && all.length > page.limit && last !== undefined ? last[0] : null,
  };
});

/** `GET /api/partner/workspaces`: the workspaces the key's partner owns, by id, with its own id for each and their names. */
const list = withScope("workspaces:read", (caller) =>
  listPartnerWorkspaces(caller).pipe(Effect.map(({ items }) => answer(200, { workspaces: items }))),
);

const NewCustomer = Schema.Struct({
  name: WorkspaceName,
  externalId: ExternalId.pipe(Schema.NullOr, Schema.optional),
  slug: Schema.optional(Slug),
});

/** A slug from the name's words and a random tail, so two customers of one name never meet. */
const slugOf = Effect.fn(function* (name: string) {
  const words = name
    .normalize("NFKD")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "")
    .slice(0, 36)
    .replaceAll(/-+$/gu, "");
  const tail = (yield* randomUuid).replaceAll("-", "").slice(0, 8);

  return Slug.make(words.length >= 2 ? `${words}-${tail}` : `workspace-${tail}`);
});

/** Creates one customer workspace under the partner and ensures it pools with the partner's payer. */
export const createPartnerWorkspace = Effect.fn(function* (
  caller: PartnerCaller,
  input: {
    readonly name: string;
    readonly externalId?: string | null | undefined;
    readonly slug?: Slug | undefined;
    readonly workspaceId?: WorkspaceId | undefined;
    readonly commandId?: string | undefined;
  },
) {
  const access = yield* AccessInternalApi.Client;
  let workspaceId = input.workspaceId;
  if (workspaceId === undefined) {
    const generatedId = yield* randomUuid;
    workspaceId = WorkspaceId.make(generatedId);
  }
  yield* access.AddCustomer(
    {
      partnerId: caller.partnerId,
      workspaceId,
      name: input.name,
      slug: input.slug ?? (yield* slugOf(input.name)),
      externalId: input.externalId ?? null,
    },
    {
      consistency: "strong",
      ...(input.commandId === undefined ? {} : { commandId: input.commandId }),
    },
  );
  // The customer pools with the partner: `payerOf` bills a customer's workspace to whoever pays
  // for the partner's home. Something that counted for it first enrolled the same pair, so it is
  // the partner's either way; a request that stopped here is billed so at the workspace's first use.
  const billedTo = yield* payerOf(workspaceId);
  const partnerPayer = yield* payerOf(caller.partnerId);
  // Only a workspace billed before it was made for the partner (an id staff moved) can differ: it keeps its customer.
  if (billedTo !== partnerPayer) {
    yield* Effect.logError(
      "A partner's new workspace is billed to another customer than the partner's",
      {
        workspaceId,
        partnerCustomerId: partnerPayer,
        billedTo,
      },
    );
  }

  return {
    id: workspaceId,
    externalId: input.externalId ?? null,
    name: input.name,
  };
});

/**
 * `POST /api/partner/workspaces` `{ name, externalId?, slug? }`: a
 * workspace for one of the partner's customers, with no member, billed
 * with the partner's own (`payerOf`: to whoever pays for the home workspace).
 * An external id the partner already gave answers 409 with its workspace.
 */
const create = withScope("workspaces:write", (caller, request) =>
  Effect.gen(function* () {
    const body = yield* request.json.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(NewCustomer)),
      Effect.option,
    );
    if (Option.isNone(body))
      return answer(400, { _tag: "BadRequest", message: "Send { name, externalId?, slug? }." });
    return yield* createPartnerWorkspace(caller, body.value).pipe(
      Effect.map((created) => answer(201, created)),
      Effect.catchTags({
        ExternalIdTaken: (taken) =>
          Effect.succeed(
            answer(409, {
              _tag: taken._tag,
              code: "external_id_in_use",
              message:
                "A customer workspace with this externalId already exists. Call GET /api/partner/workspaces to look up its id.",
              workspaceId: taken.workspaceId,
            }),
          ),
        SlugTaken: (taken) =>
          Effect.succeed(
            answer(409, {
              _tag: taken._tag,
              code: "slug_in_use",
              message:
                "A workspace with this slug already exists. Choose a different slug or omit slug to generate one automatically.",
            }),
          ),
      }),
    );
  }),
);

/** Offboards one customer workspace owned by the partner. */
export const offboardPartnerWorkspace = Effect.fn(function* (
  caller: PartnerCaller,
  workspaceId: WorkspaceId,
  commandId?: string,
) {
  const access = yield* AccessInternalApi.Client;
  yield* access.OffboardCustomer(
    { partnerId: caller.partnerId, workspaceId },
    { consistency: "strong", ...(commandId === undefined ? {} : { commandId }) },
  );

  return { id: workspaceId, offboarding: true };
});

/** `DELETE /api/partner/workspaces/:workspaceId`: offboard a customer; its workspace is erased like any deleted one. */
const offboard = withScope("workspaces:delete", (caller) =>
  Effect.gen(function* () {
    const params = yield* HttpRouter.params;

    const workspaceId = WorkspaceId.make(params["workspaceId"] ?? "");
    const result = yield* offboardPartnerWorkspace(caller, workspaceId);

    return answer(202, result);
  }),
);

const validHostname =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/u;

/**
 * `GET /api/connect-domains/verify?domain=<host>`: on-demand TLS verification
 * (`ask` endpoint for Caddy or reverse proxies). Answers 200 only when an open
 * partner account registered `https://<host>` as its custom connect domain.
 */
const verifyConnectDomain = Effect.gen(function* () {
  const request = yield* HttpServerRequest;
  const parsed = URL.parse(request.url, "http://localhost");
  const domain = parsed?.searchParams.get("domain")?.trim().toLowerCase() ?? "";
  if (domain === "" || domain.length > 255 || !validHostname.test(domain)) {
    return answer(404, { allowed: false });
  }
  const access = yield* AccessInternalApi.Client;
  const record = yield* access.ConnectDomain.get(ConnectHost.make(domain)).pipe(Effect.orDie);

  return record?._tag === "Active"
    ? answer(200, { allowed: true, domain })
    : answer(404, { allowed: false });
});

export const PartnerRoutes = Layer.mergeAll(
  HttpRouter.add("POST", "/api/partner/keys", issue),
  HttpRouter.add("GET", "/api/partner/workspaces", list),
  HttpRouter.add("POST", "/api/partner/workspaces", create),
  HttpRouter.add("DELETE", "/api/partner/workspaces/:workspaceId", offboard),
  HttpRouter.add("GET", "/api/connect-domains/verify", verifyConnectDomain),
);
