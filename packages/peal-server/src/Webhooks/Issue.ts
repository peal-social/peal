import * as Domain from "@alchemy.run/domain";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SecondStepRequired } from "peal-domain-shared/SecondStepRequired.rejection";
import { Unauthorized } from "peal-domain-shared/Session.middleware";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import { CreateEndpoint } from "peal-domain-webhooks/Endpoint/CreateEndpoint.command";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import {
  type HeaderSetId,
  type HeadersChange,
  isFieldValue,
} from "peal-domain-webhooks/Endpoint/Headers";
import { HeadersRefused } from "peal-domain-webhooks/Endpoint/HeadersRefused.rejection";
import type { Holdings } from "peal-domain-webhooks/Endpoint/ReadHoldings.command";
import { RotateSecret } from "peal-domain-webhooks/Endpoint/RotateSecret.command";
import { SecretId } from "peal-domain-webhooks/Endpoint/Secret";
import { UpdateEndpoint } from "peal-domain-webhooks/Endpoint/UpdateEndpoint.command";
import { originOf, parseUrl } from "peal-domain-webhooks/Endpoint/Url";
import type { SubscribableType } from "peal-domain-webhooks/Event/Catalogue";
import { InternalApi as WebhooksInternalApi } from "peal-domain-webhooks/InternalApi.api";
import { MemberApi as WebhooksApi } from "peal-domain-webhooks/MemberApi.api";
import { UrlNotDeliverable } from "peal-domain-webhooks/Reachable.middleware";
import { dateAt } from "../Dates.ts";
import { randomUuid } from "../RandomIds.ts";
import type { Keep } from "./SecretRows.ts";
import { unrecordedFor, WebhookVault } from "./WebhookVault.ts";

/** A header a member gives an endpoint: its value, or null to keep the one the endpoint has (same origin only). */
export interface HeaderInput {
  readonly name: string;
  readonly value: Redacted.Redacted<string> | null;
}

/** What a member asks a new endpoint with: its header values in clear, which only the vault keeps. */
export interface CreateRequest {
  /**
   * The endpoint's id, when the caller draws it (the public API, from an
   * idempotency key: sent again, the model refuses it as `EndpointTaken`
   * and the secret drawn for it is abandoned). A fresh one otherwise.
   */
  readonly endpointId?: EndpointId;
  readonly workspaceId: WorkspaceId;
  readonly url: string;
  readonly description: string;
  readonly eventTypes: readonly [SubscribableType, ...Array<SubscribableType>];
  readonly socialAccountIds: ReadonlyArray<SocialAccountId>;
  readonly enabled: boolean;
  readonly headers: ReadonlyArray<{
    readonly name: string;
    readonly value: Redacted.Redacted<string>;
  }>;
}

/** What a member changes of an endpoint: what is left out stays. */
export interface UpdateRequest {
  readonly workspaceId: WorkspaceId;
  readonly endpointId: EndpointId;
  readonly url?: string;
  readonly description?: string;
  readonly eventTypes?: readonly [SubscribableType, ...Array<SubscribableType>];
  readonly socialAccountIds?: ReadonlyArray<SocialAccountId>;
  readonly enabled?: boolean;
  /** The whole list that replaces the endpoint's; empty for none. */
  readonly headers?: ReadonlyArray<HeaderInput>;
}

/** How many endpoints a draw settles with the model first, at most. */
export const settledPerDraw = 5;

const originOfInput = (url: string): Option.Option<string> => {
  const parsed = parseUrl(url);
  return parsed._tag === "Url" ? Option.some(originOf(parsed.url)) : Option.none();
};

/** Every value given is one Peal sends as it is (`isFieldValue`); HeadersRefused otherwise, before anything is sealed. */
const checkValues = (values: ReadonlyArray<Redacted.Redacted<string> | null>) =>
  values.every((value) => value === null || value.pipe(Redacted.value, isFieldValue))
    ? Effect.void
    : Effect.fail(HeadersRefused.make());

// What the session and the address check refuse before a command reaches its decision.
const refusedBeforeDeciding = [
  Unauthorized,
  WorkspaceNotFound,
  SecondStepRequired,
  UrlNotDeliverable,
];

/** Whether the model refused the command, which then committed nothing: one of its declared rejections. */
const refusedBy = <E>(
  command: { readonly rejects: ReadonlyArray<Domain.Rejection.Any> },
  error: E,
): boolean =>
  [...command.rejects, ...refusedBeforeDeciding].some((rejection) => Schema.is(rejection)(error));

interface Receipt {
  readonly commits: ReadonlyArray<{ readonly stream: string; readonly version: number }>;
}

const streamOf = (endpointId: EndpointId) => `Endpoint/${endpointId}`;

/** What the endpoint holds now, read through its aggregate (`ReadHoldings`), and the version it holds it at. */
export const holdingsOf = Effect.fn("Webhooks.holdingsOf")(function* (endpointId: EndpointId) {
  const webhooks = yield* WebhooksInternalApi.Client;
  const receipt = yield* webhooks.ReadHoldings({ endpointId }).pipe(Effect.orDie);

  return { holdings: receipt.reply, version: receipt.version };
});

/** Whether the endpoint is one of the workspace's. */
const isTheirs = (holdings: Holdings, workspaceId: WorkspaceId) =>
  holdings.state === "Registered" && holdings.workspaceId === workspaceId;

const cutoff = Clock.currentTimeMillis.pipe(
  Effect.map((now) => dateAt(now - Duration.toMillis(unrecordedFor))),
);

/**
 * Settles the endpoint's rows with the model: what it holds is recorded
 * at its version, and what was drawn more than a quarter of an hour ago
 * and that it does not hold is dropped. Answers whether it settled: a
 * failure leaves the rows as they were, for the next settling.
 */
const settle = (endpointId: EndpointId) =>
  Effect.gen(function* () {
    const vault = yield* WebhookVault;
    const before = yield* cutoff;
    const { holdings, version } = yield* holdingsOf(endpointId);
    yield* vault.reconcile(endpointId, holdings, version, before);

    return true;
  }).pipe(Effect.catchCause(() => Effect.succeed(false)));

/** {@link settle}, whatever it answers. */
export const reconcile = (endpointId: EndpointId) => settle(endpointId).pipe(Effect.asVoid);

/**
 * How long a command's own settling may wait on the model after an
 * unknown outcome: the cluster that failed the command may fail this
 * read too, and the rows stay pending for {@link settleStale} and
 * {@link settleAll} to settle later.
 */
export const settleWithin = Duration.seconds(5);

/**
 * Before a draw, settles up to {@link settledPerDraw} endpoints whose rows
 * were drawn more than a quarter of an hour ago, or recorded before
 * versions were kept: nothing leaves the vault without the model's word.
 */
export const settleStale = Effect.gen(function* () {
  const vault = yield* WebhookVault;
  const before = yield* cutoff;
  const endpointIds = yield* vault.unsettled(before, settledPerDraw);
  yield* Effect.forEach(endpointIds, (endpointId) => reconcile(EndpointId.make(endpointId)), {
    concurrency: 1,
    discard: true,
  });
});

/** How many endpoints a round of {@link settleAll} settles, beside those that failed before. */
export const settledPerRound = 50;

/** How many rounds {@link settleAll} runs at most, so a run ends whatever the vault holds. */
export const settleRounds = 100;

/** After this many endpoints in a row the model could not answer for, {@link settleAll} stops: the cluster is likely down. */
export const failuresInARow = 5;

/**
 * Settles every endpoint with rows still pending, as {@link settleStale}
 * does a few at a time before a draw, so a server that draws nothing
 * leaves none behind (the daily job, `Jobs.ts`'s `webhooksSettle`). Each
 * endpoint gets {@link settleWithin} to be settled. An endpoint the model
 * could not answer for in time is left for the next run and asked again
 * by none of the next rounds: each round reads past those. After
 * {@link failuresInARow} such endpoints in a row the run stops (`stopped`),
 * as the model is likely unreachable. Answers how many endpoints it
 * settled and how many it could not.
 */
export const settleAll = Effect.gen(function* () {
  const vault = yield* WebhookVault;
  const failed = new Set<string>();
  let settledCount = 0;
  let inARow = 0;
  for (let round = 0; round < settleRounds; round += 1) {
    const before = yield* cutoff;
    const pending = yield* vault.unsettled(before, failed.size + settledPerRound);
    const endpointIds = pending.filter((endpointId) => !failed.has(endpointId));
    if (endpointIds.length === 0) {
      break;
    }
    for (const endpointId of endpointIds) {
      const settledInTime = yield* settle(EndpointId.make(endpointId)).pipe(
        Effect.timeoutOption(settleWithin),
        Effect.map(Option.getOrElse(() => false)),
      );
      if (settledInTime) {
        settledCount += 1;
        inARow = 0;
      } else {
        failed.add(endpointId);
        inARow += 1;
        if (inARow >= failuresInARow) {
          return { settled: settledCount, failed: failed.size, stopped: true };
        }
      }
    }
  }

  return { settled: settledCount, failed: failed.size, stopped: false };
});

/**
 * Sends a command that carries what the vault drew, and settles what was
 * drawn by how it went:
 *
 * - it went through: record what the model says the endpoint holds, at
 *   the endpoint's version (`held`), which forgets what an older version
 *   held, in one transaction;
 * - the model refused it (a declared rejection): nothing was committed,
 *   so abandon what was drawn;
 * - anything else (a `ConsistencyTimeout`, a call that failed or was
 *   interrupted on the way): the command may have committed, so ask the
 *   model what the endpoint holds (`reconcile`, for {@link settleWithin}
 *   at most). What it holds is recorded; what it does not stays drawn,
 *   since the command may yet commit, and is settled again once a quarter
 *   of an hour has passed.
 *
 * A secret the endpoint signs with is never deleted without the model
 * saying it no longer holds it, whatever failed after its command
 * committed.
 */
const settled =
  <A extends Receipt>(options: {
    readonly command: { readonly rejects: ReadonlyArray<Domain.Rejection.Any> };
    readonly endpointId: EndpointId;
    readonly secretIds: ReadonlyArray<string>;
    readonly setIds: ReadonlyArray<string>;
    readonly held: (receipt: A) => Keep;
  }) =>
  <E, R>(self: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const vault = yield* WebhookVault;
      const { endpointId } = options;
      return yield* self.pipe(
        Effect.onExit((exit) => {
          if (Exit.isSuccess(exit)) {
            const version = exit.value.commits.find(
              (commit) => commit.stream === streamOf(endpointId),
            )?.version;
            // A command that committed nothing to the endpoint changed nothing it holds.
            return version === undefined
              ? Effect.void
              : vault.record(endpointId, options.held(exit.value), version);
          }
          const error = exit.pipe(Exit.findErrorOption, Option.getOrUndefined);
          if (error !== undefined && refusedBy(options.command, error)) {
            return vault.abandon({ secretIds: options.secretIds, setIds: options.setIds });
          }
          return reconcile(endpointId).pipe(Effect.timeoutOption(settleWithin), Effect.asVoid);
        }),
      );
    });

/**
 * Register an endpoint for the caller the headers name: draw its id and
 * its signing secret here, seal the secret and the header values in the
 * vault, send the model only their handles (`CreateEndpoint`, which judges
 * the caller through the session and checks the address with `Reachable`),
 * then settle what was drawn (`settled`). The secret is answered this once
 * and never again. Sent strong, so the endpoint hears the next event.
 */
export const createEndpoint = Effect.fn("Webhooks.createEndpoint")(function* (
  request: CreateRequest,
  headers: Headers.Headers,
) {
  const webhooks = yield* WebhooksApi.Client;
  const vault = yield* WebhookVault;
  yield* checkValues(request.headers.map(({ value }) => value));
  yield* settleStale;
  const endpointId =
    request.endpointId !== undefined
      ? request.endpointId
      : yield* Effect.map(randomUuid, (id) => EndpointId.make(id));
  const { secretId, secret } = yield* vault.issueSecret(endpointId);
  // An address the model refuses has no origin: its headers are not sealed, and the model says why.
  const origin = originOfInput(request.url);
  const setId: HeaderSetId | null =
    request.headers.length === 0 || Option.isNone(origin)
      ? null
      : (yield* vault.sealHeaders(endpointId, origin.value, request.headers, null)).setId;
  const receipt = yield* webhooks
    .CreateEndpoint(
      {
        endpointId,
        workspaceId: request.workspaceId,
        url: request.url,
        description: request.description,
        eventTypes: request.eventTypes,
        socialAccountIds: request.socialAccountIds,
        enabled: request.enabled,
        secretId,
        headers: setId === null ? null : { setId, names: request.headers.map(({ name }) => name) },
      },
      { headers, consistency: "strong" },
    )
    .pipe(
      settled({
        command: CreateEndpoint,
        endpointId,
        secretIds: [secretId],
        setIds: setId === null ? [] : [setId],
        held: () => ({ secretIds: [secretId], setId }),
      }),
    );

  return { endpointId, endpoint: receipt.reply.endpoint, secret };
});

/**
 * Replace an endpoint's signing secret: drawn and sealed here, sent as a
 * handle (`RotateSecret`), answered once. The endpoint then signs with the
 * new secret and, for a day each, with the ones before it; the vault keeps
 * what the model says it holds. For an endpoint another workspace holds,
 * or one deleted, nothing is drawn: the model refuses the command, which
 * carries a handle the vault never kept.
 */
export const rotateSecret = Effect.fn("Webhooks.rotateSecret")(function* (
  request: { readonly workspaceId: WorkspaceId; readonly endpointId: EndpointId },
  headers: Headers.Headers,
) {
  const webhooks = yield* WebhooksApi.Client;
  const vault = yield* WebhookVault;
  yield* settleStale;
  const { holdings } = yield* holdingsOf(request.endpointId);
  // Absent may be one the caller is creating at this moment: drawn, it is settled like any other.
  if (!isTheirs(holdings, request.workspaceId) && holdings.state !== "Absent") {
    const unusedSecretId = yield* randomUuid;
    yield* webhooks.RotateSecret(
      { ...request, secretId: SecretId.make(unusedSecretId) },
      { headers, consistency: "strong" },
    );
    return yield* Effect.die(
      new Error("The model rotated the secret of an endpoint that is not the workspace's."),
    );
  }
  const { secretId, secret } = yield* vault.issueSecret(request.endpointId);
  const receipt = yield* webhooks
    .RotateSecret({ ...request, secretId }, { headers, consistency: "strong" })
    .pipe(
      settled({
        command: RotateSecret,
        endpointId: request.endpointId,
        secretIds: [secretId],
        setIds: [],
        held: (done) => ({ secretIds: done.reply.secretIds }),
      }),
    );

  return { endpoint: receipt.reply.endpoint, secret };
});

/**
 * Change an endpoint. When the change names headers, the issuer reads
 * what the endpoint holds (`ReadHoldings`) and, for an endpoint of the
 * caller's workspace only, seals their values as a new set for the origin
 * the endpoint will have; a header given without its value keeps the
 * endpoint's, which the vault copies from the set the model names, for
 * the same origin only. The command says which origin the set was sealed
 * for and which kept values were copied, and the model, which knows the
 * endpoint, refuses what does not hold (`HeadersRefused` for a header the
 * endpoint does not have, `HeaderValuesRequired` when the address moves to
 * another origin, changed meanwhile, or a value could not be kept, or not
 * found, or not allowed), so nothing about an endpoint is answered before
 * the model judged the caller.
 */
export const updateEndpoint = Effect.fn("Webhooks.updateEndpoint")(function* (
  request: UpdateRequest,
  headers: Headers.Headers,
) {
  const webhooks = yield* WebhooksApi.Client;
  const vault = yield* WebhookVault;
  const { headers: given, ...change } = request;
  if (given !== undefined) yield* checkValues(given.map(({ value }) => value));

  const none: HeadersChange = { setId: null, origin: null, headers: [], copied: [] };
  // The headers sealed for the change, when it names any.
  const sealing = Effect.gen(function* () {
    if (given === undefined) return Option.none<HeadersChange>();
    if (given.length === 0) return Option.some(none);
    yield* settleStale;
    const { holdings } = yield* holdingsOf(request.endpointId);
    // Not the workspace's: nothing is sealed under it, and the model says it is not found.
    if (!isTheirs(holdings, request.workspaceId)) return Option.some(none);
    const origin =
      request.url === undefined
        ? Option.fromNullishOr(holdings.origin)
        : originOfInput(request.url);
    // An address the model refuses has no origin: it says why.
    if (Option.isNone(origin)) return Option.some(none);
    const { setId, missing } = yield* vault.sealHeaders(
      request.endpointId,
      origin.value,
      given,
      holdings.setId,
    );

    return Option.some<HeadersChange>({
      setId,
      origin: origin.value,
      headers: given.map(({ name, value }) => ({ name, given: value !== null })),
      copied: given
        .filter(({ name, value }) => value === null && !missing.includes(name))
        .map(({ name }) => name),
    });
  });
  const sealed = yield* sealing;
  const setId = Option.getOrNull(
    Option.flatMapNullishOr(sealed, (headersChange) => headersChange.setId),
  );

  const receipt = yield* webhooks
    .UpdateEndpoint(
      {
        ...change,
        ...Option.match(sealed, {
          onNone: () => ({}),
          onSome: (headersChange) => ({ headers: headersChange }),
        }),
      },
      { headers, consistency: "strong" },
    )
    .pipe(
      settled({
        command: UpdateEndpoint,
        endpointId: request.endpointId,
        secretIds: [],
        setIds: setId === null ? [] : [setId],
        held: () => (Option.isSome(sealed) ? { setId } : {}),
      }),
    );

  return { endpoint: receipt.reply.endpoint };
});
