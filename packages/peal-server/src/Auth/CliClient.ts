import { DEVICE_CODE_GRANT_TYPE } from "@better-auth/oauth-provider";
import { RuntimeContext } from "alchemy";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type { Auth } from "./Auth.ts";
import { apiResourceOf, cliClientId, cliScopes } from "./OAuth.ts";

type AuthService = Context.Service.Shape<typeof Auth>;

/**
 * Registers the command line's OAuth client, `peal-cli`, when the server
 * starts. Better Auth draws client ids at random, so the client is written
 * to its tables directly: public (no secret), signing in with the device
 * authorization grant and renewing its tokens, for the HTTP API only. It
 * has no owner, and Better Auth refuses to change it, as a trusted client.
 * Processes starting together may both write it; the first one wins, and a
 * client an earlier release registered gets the scopes this one knows.
 */
export const registerCliClient = Effect.fn("Peal.registerCliClient")(
  function* (auth: AuthService) {
    const instance = yield* auth.auth;
    const { adapter } = yield* Effect.promise(() => instance.$context);
    const now = yield* DateTime.nowAsDate;
    const resourceId = apiResourceOf(auth.settings.publicUrl);
    yield* Effect.promise(async () => {
      const found = await adapter.findOne<{ readonly id: string }>({
        model: "oauthClient",
        where: [{ field: "clientId", value: cliClientId }],
      });
      if (found === null) {
        await adapter
          .create({
            model: "oauthClient",
            data: {
              clientId: cliClientId,
              name: "Peal CLI",
              applicationType: "native",
              tokenEndpointAuthMethod: "none",
              grantTypes: [DEVICE_CODE_GRANT_TYPE, "refresh_token"],
              responseTypes: [],
              redirectUris: [],
              scopes: [...cliScopes],
              disabled: false,
              createdAt: now,
              updatedAt: now,
            },
          })
          .catch(() => undefined);
      } else {
        await adapter.update({
          model: "oauthClient",
          where: [{ field: "clientId", value: cliClientId }],
          update: { scopes: [...cliScopes], updatedAt: now },
        });
      }
      const linked = await adapter.findOne({
        model: "oauthClientResource",
        where: [
          { field: "clientId", value: cliClientId },
          { field: "resourceId", value: resourceId },
        ],
      });
      if (linked === null) {
        await adapter
          .create({
            model: "oauthClientResource",
            data: { clientId: cliClientId, resourceId, createdAt: now },
          })
          .catch(() => undefined);
      }
    });
  },
  Effect.provide(RuntimeContext.phantom),
  (_) => Effect.scoped(_),
);
