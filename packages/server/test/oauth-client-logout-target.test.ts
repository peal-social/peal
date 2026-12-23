import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { PealBetterAuth, PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStoreMemory, OperationalStorePostgres } from "../src/db/OperationalStore.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"];
const API_URL = "https://api.peal.example";
const LOGOUT_URL = "https://client.example.com/logout";

const config = ServerConfigTest({ apiUrl: API_URL, appUrl: "https://app.peal.example" });

const register = (fields: { readonly backchannel_logout_uri?: string }) =>
  new Request(`${API_URL}/api/auth/oauth2/register`, {
    body: JSON.stringify({
      client_name: "Synthetic agent",
      grant_types: ["authorization_code"],
      redirect_uris: ["https://client.example.com/callback"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      ...fields,
    }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });

describe("sign-out address of an OAuth app", () => {
  it("is refused when an app registers, and not offered in the server metadata", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const betterAuth = yield* PealBetterAuth;
        const refused = yield* Effect.promise(() =>
          betterAuth.handler(register({ backchannel_logout_uri: LOGOUT_URL })),
        );
        const accepted = yield* Effect.promise(() => betterAuth.handler(register({})));
        const metadata = yield* Effect.promise(async () => {
          const request = new Request(`${API_URL}/.well-known/oauth-authorization-server`);

          return [
            await (await betterAuth.authServerMetadata(request)).json(),
            await (await betterAuth.openIdConfigMetadata(request)).json(),
          ];
        });

        expect(refused.status).toBe(400);
        expect(accepted.status).toBe(201);
        for (const document of metadata) {
          expect(document).toMatchObject({
            backchannel_logout_session_supported: false,
            backchannel_logout_supported: false,
            registration_endpoint: `${API_URL}/api/auth/oauth2/register`,
          });
        }
      }).pipe(
        Effect.provide(
          PealBetterAuthLive.pipe(Layer.provide(Layer.mergeAll(config, OperationalStoreMemory))),
        ),
      ),
    );
  });

  it.skipIf(postgresUrl === undefined)(
    "is removed at start from an app registered before",
    async () => {
      const clientId = `client_logout_${String(Date.now())}`;
      const where = [{ field: "clientId", value: clientId }];

      /** Starts the auth service as a new server process would. */
      const withServer = <A>(run: (auth: PealBetterAuth["Service"]["auth"]) => Promise<A>) => {
        const sqlLayer = makePostgresSqlLayer(Redacted.make(postgresUrl ?? ""), 2);

        return Effect.runPromise(
          Effect.flatMap(PealBetterAuth, ({ auth }) => Effect.promise(() => run(auth))).pipe(
            Effect.provide(
              PealBetterAuthLive.pipe(
                Layer.provide(
                  Layer.mergeAll(
                    ServerConfigTest({
                      apiUrl: API_URL,
                      databaseUrl: Option.some(Redacted.make(postgresUrl ?? "")),
                    }),
                    sqlLayer,
                    OperationalStorePostgres.pipe(Layer.provide(sqlLayer)),
                  ),
                ),
              ),
            ),
          ),
        );
      };

      await withServer(async (auth) => {
        const { adapter } = await auth.$context;
        await adapter.create({
          data: {
            backchannelLogoutUri: LOGOUT_URL,
            clientId,
            createdAt: new Date(),
            redirectUris: ["https://client.example.com/callback"],
            updatedAt: new Date(),
          },
          model: "oauthClient",
        });
      });

      const client = await withServer(async (auth) => {
        const { adapter } = await auth.$context;
        const found = await adapter.findOne<{ readonly backchannelLogoutUri: string | null }>({
          model: "oauthClient",
          where,
        });
        await adapter.delete({ model: "oauthClient", where });

        return found;
      });

      expect(client).toMatchObject({ backchannelLogoutUri: null });
    },
  );
});
