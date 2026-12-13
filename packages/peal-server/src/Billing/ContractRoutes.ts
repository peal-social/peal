import { RuntimeContext } from "alchemy";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { ContractRequestId } from "peal-domain-billing/Contract/ContractRequest.id";
import { RequestKind, RequestLocale } from "peal-domain-billing/Contract/Request";
import {
  RequestEmail,
  RequestText,
  SealedIdentity,
  senderSubject,
} from "peal-domain-billing/Contract/Sender";
import { manageBilling } from "peal-domain-billing/Grants";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Auth } from "../Auth/Auth.ts";
import type { Captcha } from "../Auth/AuthSettings.ts";
import { roleTable } from "../Auth/Roles.ts";
import { randomUuid } from "../RandomIds.ts";
import { RequestLinks } from "./RequestLinks.ts";
import { stripeSettings } from "./StripeSettings.ts";

/** How many requests each address may send the form in an hour. */
export const requestsPerHour = 5;

/** How many times each address may open or follow a link in an hour. */
export const linksPerHour = 30;

const hour = 3_600_000;

const answer = <T>(status: number, body: T) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });

const refused = (status: number, tag: string) => answer(status, { _tag: tag });

const inAuth = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);

/** A day as the form's date field writes it. */
const Day = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u));

const SendBody = Schema.Struct({
  kind: RequestKind,
  name: RequestText,
  email: RequestEmail,
  contract: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  desiredOn: Day.pipe(Schema.NullOr, Schema.optionalKey),
  locale: RequestLocale,
});

const TokenBody = Schema.Struct({ token: Schema.String.check(Schema.isMaxLength(200)) });
const ConfirmBody = Schema.Struct({
  token: Schema.String.check(Schema.isMaxLength(200)),
  workspaceId: WorkspaceId,
});

const decodeContract = Schema.decodeUnknownOption(RequestText);

/** The end of a calendar day, UTC: the instant the next one starts. */
const endOfDay = (day: string) =>
  DateTime.make(`${day}T00:00:00Z`).pipe(Option.map((start) => DateTime.add(start, { days: 1 })));

/**
 * The client's address, as the edge in front of the server reports it (the
 * first of `AUTH_IP_HEADERS`): only ever a key of the counts kept in this
 * process, never stored, logged or sent on.
 */
const addressOf = (
  headers: Readonly<Record<string, string | undefined>>,
  names: ReadonlyArray<string>,
): string => {
  for (const name of names) {
    const value = headers[name.toLowerCase()]?.split(",")[0]?.trim();
    if (value !== undefined && value !== "") return value;
  }
  return "unknown";
};

/** Turnstile's answer: only `success` is read. */
const TurnstileAnswer = Schema.Struct({ success: Schema.Unknown });

/** Whether a Turnstile token passes, where the captcha is on. */
const passes = (captcha: Option.Option<Captcha>, token: string | undefined) =>
  Option.match(captcha, {
    onNone: () => Effect.succeed(true),
    onSome: ({ secretKey, verifyUrl }) =>
      token === undefined || token.trim() === ""
        ? Effect.succeed(false)
        : Effect.gen(function* () {
            const client = yield* HttpClient.HttpClient;
            const response = yield* client.execute(
              HttpClientRequest.post(
                Option.getOrElse(
                  verifyUrl,
                  () => "https://challenges.cloudflare.com/turnstile/v0/siteverify",
                ),
              ).pipe(
                HttpClientRequest.bodyUrlParams({
                  secret: Redacted.value(secretKey),
                  response: token,
                }),
              ),
            );
            const rawAnswer = yield* response.json;
            const answer = yield* Schema.decodeUnknownEffect(TurnstileAnswer)(rawAnswer);

            return answer.success === true;
          }).pipe(
            Effect.timeout("10 seconds"),
            Effect.provide(FetchHttpClient.layer),
            Effect.provideService(HttpClient.TracerPropagationEnabled, false),
            Effect.withTracerEnabled(false),
            Effect.orElseSucceed(() => false),
          ),
  });

/**
 * The contracts an address manages: the workspaces the account it signs in
 * to belongs to with a role that holds billing:manage, that pay for
 * themselves and hold a paid plan, with their names.
 */
const contractsOf = Effect.fn("Peal.Billing.contractsOf")(function* (email: string) {
  const auth = yield* Auth;
  const access = yield* AccessInternalApi.Client;
  const billing = yield* BillingInternalApi.Client;
  const instance = yield* inAuth(auth.auth);
  const context = yield* Effect.promise(() => instance.$context);
  const found = yield* Effect.promise(() =>
    context.internalAdapter.findUserByEmail(email.toLowerCase()),
  );
  if (found === null || found === undefined) return [];
  const { workspaces } = yield* access
    .WorkspacesOf({ userId: UserId.make(found.user.id) })
    .pipe(Effect.orDie);
  const managed = workspaces.filter(({ role }) =>
    (roleTable[role] as ReadonlyArray<string>).includes(manageBilling),
  );
  const held = yield* Effect.forEach(
    managed,
    ({ workspaceId, name }) =>
      billing.Limits({ workspaceId, socialAccounts: 0 }).pipe(
        Effect.orDie,
        Effect.map(({ customerId, plan }) =>
          customerId === workspaceId && plan !== null && plan !== "free"
            ? [{ workspaceId, workspaceName: name, plan }]
            : [],
        ),
      ),
    { concurrency: 1 },
  );

  return held.flat();
});

/** What became of a request, as the form's pages read it. */
const outcomeOf = (details: NonNullable<Effect.Success<ReturnType<typeof detailsOf>>>) => ({
  kind: details.kind,
  status: details.phase,
  receivedAt: DateTime.formatIso(details.receivedAt),
  desiredAt: details.desiredAt === null ? null : DateTime.formatIso(details.desiredAt),
  effectiveAt: details.effectiveAt === null ? null : DateTime.formatIso(details.effectiveAt),
  refunded: details.refunded,
  refusal: details.refusal,
});

const detailsOf = (requestId: ContractRequestId) =>
  Effect.gen(function* () {
    const billing = yield* BillingInternalApi.Client;
    return yield* billing.RequestDetails({ requestId }).pipe(Effect.orDie);
  });

/** The request a link's token names, while it waits for its link. */
const waiting = Effect.fn("Peal.Billing.linkedRequest")(function* (token: string) {
  const links = yield* RequestLinks;
  const requestId = yield* links.read(token);
  if (Option.isNone(requestId)) return Option.none();
  const details = yield* detailsOf(requestId.value);
  const now = yield* DateTime.now;

  return details !== null &&
    details.phase === "awaitingConfirmation" &&
    details.email !== null &&
    (details.until === null || DateTime.isLessThan(now, details.until))
    ? Option.some({ requestId: requestId.value, details, email: details.email })
    : Option.none();
});

const settledPhases = new Set(["applied", "refused", "leftToStaff", "closed"]);

const routesWith = (enabled: boolean) =>
  Layer.unwrap(
    Effect.sync(() => {
      // Counted in this process: what one client sent in the hour, by address and use.
      const counts = new Map<string, { readonly since: number; readonly count: number }>();
      const counted = (key: string, limit: number) =>
        Clock.currentTimeMillis.pipe(
          Effect.map((now) => {
            for (const [old, { since }] of counts) if (now - since >= hour) counts.delete(old);
            const held = counts.get(key);
            const count = (held?.count ?? 0) + 1;
            counts.set(key, { since: held?.since ?? now, count });
            return count <= limit;
          }),
        );
      const allowed = (use: "send" | "link", limit: number) =>
        Effect.gen(function* () {
          const request = yield* HttpServerRequest;
          const auth = yield* Auth;
          return yield* counted(
            `${use}:${addressOf(request.headers, auth.settings.ipAddressHeaders)}`,
            limit,
          );
        });
      const body = <S extends Schema.Codec<unknown, unknown>>(schema: S) =>
        Effect.gen(function* () {
          const request = yield* HttpServerRequest;
          return yield* request.json.pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(schema)),
            Effect.option,
          );
        });

      return HttpRouter.addAll([
        HttpRouter.route(
          "GET",
          "/api/contract-functions",
          Effect.succeed(answer(200, { enabled })),
        ),
        HttpRouter.route(
          "POST",
          "/api/contract-requests",
          Effect.gen(function* () {
            if (!enabled) return refused(409, "BillingOff");
            if (!(yield* allowed("send", requestsPerHour))) return refused(429, "TooManyRequests");
            const request = yield* HttpServerRequest;
            const form = yield* body(SendBody);
            if (Option.isNone(form)) return refused(400, "InvalidRequest");
            const auth = yield* Auth;
            if (!(yield* passes(auth.settings.captcha, request.headers["x-captcha-response"])))
              return refused(403, "CaptchaRefused");
            const { kind, name, email, locale } = form.value;
            const written = (form.value.contract ?? "").trim();
            const contract = written === "" ? Option.some(null) : decodeContract(written);
            if (Option.isNone(contract)) return refused(400, "InvalidRequest");
            const day = form.value.desiredOn ?? null;
            const desiredAt = day === null ? Option.some(null) : endOfDay(day);
            if (Option.isNone(desiredAt)) return refused(400, "InvalidRequest");
            const rawRequestId = yield* randomUuid;
            const requestId = ContractRequestId.make(rawRequestId);
            const billing = yield* BillingInternalApi.Client;
            const links = yield* RequestLinks;
            // Sealed under the request's own key as it reaches the model, and counted by a pseudonym.
            const sender = {
              identity: SealedIdentity.plain(senderSubject(requestId), {
                name,
                email,
                contract: contract.value,
              }),
              locale,
              recipient: yield* links.recipientOf(email),
            };
            return yield* billing
              .ReceiveRequest(
                { requestId, kind, sender, desiredAt: desiredAt.value },
                { commandId: `form:${requestId}` },
              )
              .pipe(
                Effect.map(({ reply }) =>
                  answer(201, { receivedAt: DateTime.formatIso(reply.receivedAt) }),
                ),
                Effect.catchTags({
                  BillingOff: () => Effect.succeed(refused(409, "BillingOff")),
                  DesiredDayTooFar: ({ horizonDays }) =>
                    Effect.succeed(answer(400, { _tag: "DesiredDayTooFar", horizonDays })),
                }),
                Effect.orDie,
              );
          }),
        ),
        HttpRouter.route(
          "POST",
          "/api/contract-requests/preview",
          Effect.gen(function* () {
            if (!(yield* allowed("link", linksPerHour))) return refused(429, "TooManyRequests");
            const sent = yield* body(TokenBody);
            if (Option.isNone(sent)) return refused(404, "ContractRequestNotFound");
            const found = yield* waiting(sent.value.token);

            if (Option.isNone(found)) return refused(404, "ContractRequestNotFound");
            const { details, email } = found.value;
            return answer(200, {
              kind: details.kind,
              receivedAt: DateTime.formatIso(details.receivedAt),
              desiredAt: details.desiredAt === null ? null : DateTime.formatIso(details.desiredAt),
              contracts: yield* contractsOf(email),
            });
          }),
        ),
        HttpRouter.route(
          "POST",
          "/api/contract-requests/confirm",
          Effect.gen(function* () {
            if (!(yield* allowed("link", linksPerHour))) return refused(429, "TooManyRequests");
            const sent = yield* body(ConfirmBody);
            if (Option.isNone(sent)) return refused(404, "ContractRequestNotFound");
            const found = yield* waiting(sent.value.token);
            if (Option.isNone(found)) return refused(404, "ContractRequestNotFound");
            const { requestId, email } = found.value;
            const held = yield* contractsOf(email);
            if (!held.some(({ workspaceId }) => workspaceId === sent.value.workspaceId))
              return refused(404, "ContractRequestNotFound");
            const billing = yield* BillingInternalApi.Client;
            const tied = yield* billing
              .ConfirmRequest(
                { requestId, customerId: sent.value.workspaceId },
                { commandId: `confirm:${requestId}` },
              )
              .pipe(
                Effect.as(true),
                Effect.catchTags({
                  RequestNotOpen: () => Effect.succeed(false),
                  ConfirmationExpired: () => Effect.succeed(false),
                }),
                Effect.orDie,
              );
            if (!tied) return refused(404, "ContractRequestNotFound");
            // Applied by itself, once the provider answered: waited for a while, then read again by `status`.
            const details = yield* detailsOf(requestId).pipe(
              Effect.repeat({
                schedule: Schedule.spaced("200 millis"),
                until: (read) => read === null || settledPhases.has(read.phase),
                times: 75,
              }),
            );

            return details === null
              ? refused(404, "ContractRequestNotFound")
              : answer(200, outcomeOf(details));
          }),
        ),
        HttpRouter.route(
          "POST",
          "/api/contract-requests/status",
          Effect.gen(function* () {
            if (!(yield* allowed("link", linksPerHour))) return refused(429, "TooManyRequests");
            const sent = yield* body(TokenBody);
            const links = yield* RequestLinks;
            const requestId = Option.isNone(sent)
              ? Option.none()
              : yield* links.read(sent.value.token);
            if (Option.isNone(requestId)) return refused(404, "ContractRequestNotFound");
            const details = yield* detailsOf(requestId.value);

            return details === null
              ? refused(404, "ContractRequestNotFound")
              : answer(200, outcomeOf(details));
          }),
        ),
      ]);
    }),
  );

/**
 * The contract functions anyone reaches without signing in, as French law
 * asks (Code de la consommation L215-1-1, L221-18 to L221-28):
 *
 * - `GET /api/contract-functions`: `{ enabled }`, whether this server bills,
 *   so has contracts to end;
 * - `POST /api/contract-requests` `{ kind, name, email, contract?,
 *   desiredOn?, locale }` with the Turnstile token in `x-captcha-response`
 *   where the captcha is on: received now, under an id drawn here, and
 *   answered 201 `{ receivedAt }` whatever the address or the contract
 *   find; 5 an hour per client address;
 * - `POST /api/contract-requests/preview` `{ token }`: the request the
 *   emailed link names, with the contracts its address manages;
 * - `POST /api/contract-requests/confirm` `{ token, workspaceId }`: applies
 *   it to one of them, and answers what became of it once settled, or
 *   where it stands after a while;
 * - `POST /api/contract-requests/status` `{ token }`: where it stands.
 *
 * A link's token goes in a body, never in a path the server would log. A
 * link that opens nothing answers 404, without saying why. 30 link reads an
 * hour per client address.
 */
export const ContractRoutes = Layer.unwrap(
  Effect.map(stripeSettings, (settings) => routesWith(Option.isSome(settings))),
).pipe(Layer.orDie);
