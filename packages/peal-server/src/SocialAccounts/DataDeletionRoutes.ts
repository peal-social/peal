import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import type { Platform } from "peal-domain-social-accounts/Platform";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import { deauthorizeConnections, eraseConnections, splitHolders } from "../Ads/PlatformUsers.ts";
import * as Hashes from "../Hashes.ts";
import { metaSettings } from "../Platforms/Meta/MetaSettings.ts";
import { publicUrlConfig } from "../PublicUrl.ts";
import { randomBase64Url } from "../RandomIds.ts";
import { DataDeletions, MetaApp } from "./DataDeletions.ts";
import { TokenVault } from "./TokenVault.ts";

// Meta's data deletion and deauthorize callbacks, and the deletions' status
// page, which nobody signs in for: a request's signature, made with the
// app's secret, is its authority, and a status names nobody. The paths are
// the old server's (`/api/data-deletion/:app`, `…/:app/deauthorize`,
// `…/requests/:code`), registered in each app's dashboard.
//
// Whom a request reaches is the user who signed in on the platform: the
// accounts whose token set rests on that user's grant (`Secret.grant`, the
// app-scoped user id the Meta adapters keep with each set). A set saved
// without one is reached by nobody's request.

/** What Meta signs: the algorithm, the app-scoped user, and when. */
const Payload = Schema.Struct({
  algorithm: Schema.String,
  user_id: Schema.Union([Schema.NonEmptyString, Schema.Int]),
  issued_at: Schema.optionalKey(Schema.Int),
});

const decodePayload = Schema.decodeUnknownOption(Schema.fromJsonString(Payload));

const base64url = (value: string): Buffer => Buffer.from(value, "base64url");

/**
 * The user a signed request names (`<signature>.<payload>`, both base64url,
 * the signature the payload's HMAC-SHA256 under the app's secret), and
 * when it was issued; none for a request this secret did not sign.
 */
export const signedUser = (
  signedRequest: string,
  secret: Redacted.Redacted<string>,
): Effect.Effect<
  Option.Option<{ readonly userId: string; readonly issuedAt: DateTime.Utc | null }>
> => {
  const [signature, payload, ...rest] = signedRequest.split(".");
  if (signature === undefined || payload === undefined || rest.length > 0)
    return Effect.succeedNone;
  return Effect.map(Hashes.hmacSha256(Redacted.value(secret), payload), (expected) =>
    Hashes.timingSafeEqual(base64url(signature), expected)
      ? decodePayload(base64url(payload).toString("utf8")).pipe(
          Option.filter((read) => read.algorithm.toUpperCase() === "HMAC-SHA256"),
          Option.map((read) => ({
            userId: String(read.user_id),
            issuedAt:
              read.issued_at === undefined ? null : DateTime.makeUnsafe(read.issued_at * 1000),
          })),
        )
      : Option.none(),
  );
};

/** The platforms whose accounts each app's sign-in connects. */
const platformsOf: Readonly<Record<MetaApp, ReadonlyArray<Platform>>> = {
  facebook: ["facebook", "instagram"],
  instagram: ["instagram"],
  threads: ["threads"],
};

const refused = HttpServerResponse.json({ _tag: "SignedRequestRefused" }, { status: 400 }).pipe(
  Effect.orDie,
);

/** The form Meta posts, its `signed_request` field. */
const signedRequestOf = Effect.gen(function* () {
  const request = yield* HttpServerRequest;
  const text = yield* request.text.pipe(Effect.orElseSucceed(() => ""));

  const value = new URLSearchParams(text).get("signed_request");
  return value === null || value.length > 8192 ? Option.none<string>() : Option.some(value);
});

export const DataDeletionRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const settings = yield* metaSettings;
    const origin = yield* publicUrlConfig.pipe(Effect.orDie);
    const secretOf = (app: MetaApp) => {
      if (app === "facebook") return settings.meta?.appSecret ?? null;
      if (app === "instagram") return settings.instagram?.appSecret ?? null;
      return settings.threads?.appSecret ?? null;
    };

    /** The app named in the path, its secret, and the user its signed request names. */
    const signed = Effect.gen(function* () {
      const params = yield* HttpRouter.params;
      const app = Schema.decodeUnknownOption(MetaApp)(params["app"]);
      if (Option.isNone(app)) return Option.none();
      const secret = secretOf(app.value);
      if (secret === null) return Option.none();
      const form = yield* signedRequestOf;

      if (Option.isNone(form)) return Option.none();
      const verified = yield* signedUser(form.value, secret);

      return Option.map(verified, (user) => ({
        app: app.value,
        ...user,
      }));
    });

    /** The accounts the user's grant holds on the app's platforms. */
    const held = (app: MetaApp, userId: string) =>
      Effect.gen(function* () {
        const vault = yield* TokenVault;
        const found = yield* Effect.forEach(
          platformsOf[app],
          (platform) => vault.holdersOf(platform, userId),
          { concurrency: 1 },
        );

        return found.flat();
      });

    return Layer.mergeAll(
      HttpRouter.add(
        "POST",
        "/api/data-deletion/:app",
        Effect.gen(function* () {
          const read = yield* signed;
          if (Option.isNone(read)) return yield* refused;
          const { app, userId } = read.value;
          const requestedAt = yield* DateTime.now;
          const code = yield* randomBase64Url(12);
          const internal = yield* SocialAccountsInternalApi.Client;
          // The ad connections the user signed in with on the main app are the ads model's.
          const holders = yield* held(app, userId);
          const { accounts, connections } = splitHolders(holders);
          yield* eraseConnections(connections, code);
          for (const { accountId } of accounts) {
            yield* internal
              .RemoveAccount(
                { accountId, cause: "dataDeletion" },
                { commandId: `data-deletion:${code}:${accountId}` },
              )
              .pipe(Effect.orDie);
          }
          yield* (yield* DataDeletions).record({
            code,
            app,
            accountsRemoved: accounts.length,
            requestedAt,
            completedAt: yield* DateTime.now,
          });
          return yield* HttpServerResponse.json({
            url: new URL(`/data-deletion/${code}`, origin).href,
            confirmation_code: code,
          }).pipe(Effect.orDie);
        }),
      ),
      HttpRouter.add(
        "POST",
        "/api/data-deletion/:app/deauthorize",
        Effect.gen(function* () {
          const read = yield* signed;
          if (Option.isNone(read)) return yield* refused;
          const { app, issuedAt, userId } = read.value;
          const internal = yield* SocialAccountsInternalApi.Client;
          const holders = yield* held(app, userId);
          const { accounts, connections } = splitHolders(holders);
          yield* deauthorizeConnections(connections, issuedAt);
          for (const { accountId, generation } of accounts) {
            // The model ignores a deauthorization older than the account's last sign-in.
            yield* internal
              .RejectToken(
                {
                  accountId,
                  generation: Generation.make(generation),
                  cause: "deauthorized",
                  issuedAt,
                },
                { commandId: `deauthorized:${accountId}:${generation}` },
              )
              .pipe(Effect.orDie);
          }

          return HttpServerResponse.empty({ status: 204 });
        }),
      ),
      HttpRouter.add(
        "GET",
        "/api/data-deletion/requests/:code",
        Effect.gen(function* () {
          const params = yield* HttpRouter.params;
          const code = params["code"] ?? "";
          const found = yield* (yield* DataDeletions).find(code);
          if (Option.isNone(found)) {
            return yield* HttpServerResponse.json(
              { _tag: "DataDeletionNotFound" },
              { status: 404 },
            ).pipe(Effect.orDie);
          }
          const deletion = found.value;
          return yield* HttpServerResponse.json({
            app: deletion.app,
            accountsRemoved: deletion.accountsRemoved,
            confirmationCode: deletion.code,
            requestedAt: DateTime.formatIso(deletion.requestedAt),
            completedAt: DateTime.formatIso(deletion.completedAt),
            status: "completed",
          }).pipe(Effect.orDie);
        }),
      ),
    );
  }),
);
