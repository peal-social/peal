import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type AdAccountSpending, defaultAdAccountPageSize } from "peal-contract/AdsGroup";
import {
  AdAccountNotFound,
  BoostsRunning,
  CeilingEmpty,
  CurrencyMismatch,
  HeldElsewhere,
  InvalidCursor,
  SpendingUnavailable,
} from "peal-contract/Errors";
import { PublicApi } from "peal-contract/PublicApi";
import {
  AdAccountId,
  networkAccountOf,
  workspaceOf as workspaceOfAdAccount,
} from "peal-domain-ads/AdAccount/AdAccount.id";
import type { CeilingState } from "peal-domain-ads/Ceiling/CeilingState";
import { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";
import { Money } from "peal-domain-ads/Money";
import { networkOf } from "peal-domain-ads/Network";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AdsAnswers } from "./Answering.ts";
import { answer, atSurface, decodeWith, idempotency, workspaceOf } from "./Domain.ts";

// Opaque base64url cursor wrapping the Accounts query's raw adAccountId cursor.
const Cursor = Schema.StringFromBase64Url;
const encodeCursor = (id: string) => Schema.encodeEffect(Cursor)(id).pipe(Effect.orDie);
const decodeCursor = Schema.decodeUnknownOption(Cursor);

const noSpending: AdAccountSpending = {
  enabled: false,
  ceiling: null,
  authorizedBy: null,
  commitments: [],
};

const spendingOf = (state: CeilingState | null, workspaceId: WorkspaceId): AdAccountSpending => {
  if (
    state === null ||
    state.spending._tag !== "On" ||
    state.spending.workspaceId !== workspaceId
  ) {
    return noSpending;
  }
  return {
    enabled: true,
    ceiling: {
      amount: state.spending.ceiling.amount,
      currency: state.spending.ceiling.currency,
    },
    authorizedBy: state.spending.by,
    commitments: state.commitments.map((commitment) => ({
      boostId: commitment.boostId,
      months: [...commitment.months],
      committed: commitment.committed,
      standing: commitment.standing,
    })),
  };
};

/** Decodes an ad account id and checks it belongs to the request's workspace. */
const accountIdIn = (
  raw: string,
  workspaceId: WorkspaceId,
): Effect.Effect<AdAccountId, AdAccountNotFound> => {
  const parsed = Schema.decodeOption(AdAccountId)(raw);
  if (Option.isNone(parsed) || workspaceOfAdAccount(parsed.value) !== workspaceId) {
    return Effect.fail(AdAccountNotFound.make({ adAccountId: raw }));
  }
  return Effect.succeed(parsed.value);
};

/**
 * The ads group: each handler calls the ads member Api in process with the
 * request's headers, so the model's session, operator modes, metering and
 * atomic ceiling decisions judge every call, then maps answers and
 * rejections into the contract's shapes.
 */
export const AdsGroupLive = HttpApiBuilder.group(PublicApi, "ads", (handlers) =>
  Effect.gen(function* () {
    const ads = yield* AdsApi.Client;
    const answers = yield* AdsAnswers;

    const readSpending = (
      adAccountId: AdAccountId,
      workspaceId: WorkspaceId,
      headers: Parameters<typeof atSurface>[1],
      from: typeof ads = ads,
    ) =>
      from.Spending.get(networkAccountOf(adAccountId), {
        headers: atSurface("api", headers),
      }).pipe(
        // Spending.view answers MissingPermission when spending is Off or held by another workspace.
        Effect.catchTag("MissingPermission", () => Effect.succeed(null)),
        answer({}),
        Effect.map((state) => spendingOf(state, workspaceId)),
      );

    const commandOptions = (
      workspaceId: string,
      operation: string,
      headers: { readonly "idempotency-key"?: string },
      requestHeaders: Parameters<typeof atSurface>[1],
      body: unknown,
    ) => {
      const { commandId } = idempotency(workspaceId, operation, headers["idempotency-key"], body);
      return {
        headers: atSurface("api", requestHeaders),
        consistency: "strong" as const,
        ...(commandId === undefined ? {} : { commandId }),
      };
    };

    return handlers
      .handle(
        "listNetworks",
        Effect.fn(function* ({ headers, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const offers = yield* ads
            .Networks({}, { headers: atSurface("api", request.headers) })
            .pipe(answer({}));
          return {
            items: offers.map((offer) => ({
              network: offer.network,
              mode: offer.mode,
              spends: offer.spends,
            })),
          };
        }),
      )
      .handle(
        "listAccounts",
        Effect.fn(function* ({ headers, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const decoded = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
          if (decoded !== undefined && Option.isNone(decoded)) {
            return yield* InvalidCursor.make({});
          }
          const after = decoded !== undefined && Option.isSome(decoded) ? decoded.value : undefined;
          const page = yield* ads
            .Accounts(
              {},
              {
                headers: atSurface("api", request.headers),
                take: query.limit ?? defaultAdAccountPageSize,
                ...(after === undefined ? {} : { after }),
              },
            )
            .pipe(answer({}));
          return {
            items: page.entries.map((row) => ({
              id: row.adAccountId,
              network: networkOf(row.networkAccountId),
              networkAccountId: row.networkAccountId,
              name: row.name,
              currency: row.currency,
              timeZone: row.timeZone,
              status: row.status,
              spendCap: row.spendCap,
              amountSpent: row.amountSpent,
              readAt: row.readAt,
            })),
            nextCursor: page.cursor === null ? null : yield* encodeCursor(page.cursor),
          };
        }),
      )
      .handle(
        "getAccount",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const adAccountId = yield* accountIdIn(params.adAccountId, workspaceId);
          const state = yield* ads.Account.get(adAccountId, {
            headers: atSurface("api", request.headers),
          }).pipe(answer({ AdAccountNotFound }));
          if (state === null || state._tag !== "Connected") {
            return yield* AdAccountNotFound.make({ adAccountId });
          }
          const networkAccountId = networkAccountOf(adAccountId);
          const spending = yield* readSpending(adAccountId, workspaceId, request.headers);
          return {
            id: adAccountId,
            network: networkOf(networkAccountId),
            networkAccountId,
            name: state.name,
            currency: state.currency,
            timeZone: state.timeZone,
            status: state.status,
            spending,
          };
        }),
      )
      .handle(
        "disconnectAccount",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const adAccountId = yield* accountIdIn(params.adAccountId, workspaceId);
          yield* ads
            .DisconnectAdAccount(
              { adAccountId },
              commandOptions(
                workspaceId,
                "ads.disconnectAccount",
                headers,
                request.headers,
                params,
              ),
            )
            .pipe(answer({ AdAccountNotFound, BoostsRunning }));
        }),
      )
      .handle(
        "allowSpending",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const adAccountId = yield* accountIdIn(params.adAccountId, workspaceId);
          const ceiling = yield* decodeWith(Money, ["body", "ceiling"])(payload.ceiling);
          yield* ads
            .AllowSpending(
              { adAccountId, ceiling },
              commandOptions(workspaceId, "ads.allowSpending", headers, request.headers, {
                params,
                payload,
              }),
            )
            .pipe(
              answer({
                AdAccountNotFound,
                SpendingUnavailable,
                CurrencyMismatch,
                CeilingEmpty,
                HeldElsewhere,
              }),
            );
          return yield* readSpending(adAccountId, workspaceId, request.headers, answers);
        }),
      )
      .handle(
        "stopSpending",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const adAccountId = yield* accountIdIn(params.adAccountId, workspaceId);
          yield* ads
            .StopSpending(
              { adAccountId },
              commandOptions(workspaceId, "ads.stopSpending", headers, request.headers, params),
            )
            .pipe(answer({ AdAccountNotFound, BoostsRunning }));
        }),
      );
  }),
);
