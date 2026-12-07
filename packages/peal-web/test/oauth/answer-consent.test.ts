import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientError, HttpClientRequest, HttpClientResponse } from "effect/http";
import { answerOAuthConsentEffect } from "#auth/commands.ts";
import { AuthError, AuthService } from "#auth/service.ts";

const picked = "00000000-0000-7000-8000-0000000000a1";
const other = "00000000-0000-7000-8000-0000000000b2";

const makeHarness = ({
  consentResult = Effect.succeed({
    redirectUrl: "http://127.0.0.1:4000/callback",
    redirected: true,
  }),
  networkError = false,
  refuseActive = false,
}: {
  readonly consentResult?: Effect.Effect<
    { readonly redirectUrl?: string; readonly redirected: boolean },
    AuthError
  >;
  readonly networkError?: boolean;
  readonly refuseActive?: boolean;
} = {}) => {
  const session = { active: picked };
  const bound: (string | null)[] = [];
  const calls: string[] = [];
  const decoder = new TextDecoder();

  const mockHttp = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url) => {
      const body =
        request.body._tag === "Uint8Array"
          ? (JSON.parse(decoder.decode(request.body.body)) as { readonly workspaceId?: string })
          : {};
      const workspaceId = body.workspaceId ?? "";

      calls.push(`setActive ${workspaceId}`);

      if (networkError) {
        return Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({
              description: "Failed to fetch",
              request,
            }),
          }),
        );
      }

      if (refuseActive || url.pathname !== "/api/oauth/workspace") {
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            new Response(JSON.stringify({ code: "ORGANIZATION_NOT_FOUND" }), {
              headers: { "content-type": "application/json" },
              status: 400,
            }),
          ),
        );
      }

      session.active = workspaceId;

      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify({ workspaceId }), {
            headers: { "content-type": "application/json" },
            status: 200,
          }),
        ),
      );
    }).pipe(HttpClient.mapRequest(HttpClientRequest.prependUrl("http://app.test"))),
  );

  const mockAuth = AuthService.testLayer({
    oauth2Consent: (sent) => {
      calls.push(`consent ${String(sent.accept)}`);
      bound.push(sent.accept ? session.active : null);

      return consentResult;
    },
  });

  const layer = Layer.merge(mockAuth, mockHttp);

  return { bound, calls, layer, session };
};

describe("answerOAuthConsentEffect", () => {
  it.effect("re-pins the displayed workspace before consent after another tab moved it", () =>
    Effect.gen(function* () {
      const harness = makeHarness();

      harness.session.active = other;

      const result = yield* answerOAuthConsentEffect({
        accept: true,
        activeWorkspaceId: picked,
        allowAds: true,
        allowPublishing: true,
        scopes: ["openid", "workspace:read"],
      }).pipe(Effect.provide(harness.layer));

      expect(result.redirected).toBeTruthy();
      expect(harness.bound).toStrictEqual([picked]);
      expect(harness.calls).toStrictEqual([`setActive ${picked}`, "consent true"]);
    }),
  );

  it.effect("refuses consent when the displayed workspace cannot be set", () =>
    Effect.gen(function* () {
      const harness = makeHarness({ refuseActive: true });

      const failed = yield* answerOAuthConsentEffect({
        accept: true,
        activeWorkspaceId: picked,
        allowAds: true,
        allowPublishing: true,
        scopes: ["workspace:read"],
      }).pipe(Effect.provide(harness.layer), Effect.flip);

      expect(failed.code).toBe("ORGANIZATION_NOT_FOUND");
      expect(harness.bound).toStrictEqual([]);
    }),
  );

  it.effect("refuses consent when setting the workspace fails over the network", () =>
    Effect.gen(function* () {
      const harness = makeHarness({ networkError: true });

      const failed = yield* answerOAuthConsentEffect({
        accept: true,
        activeWorkspaceId: picked,
        allowAds: true,
        allowPublishing: true,
        scopes: ["workspace:read"],
      }).pipe(Effect.provide(harness.layer), Effect.flip);

      expect(failed.code).toBe("network");
      expect(harness.bound).toStrictEqual([]);
    }),
  );

  it.effect("denies without touching the active workspace", () =>
    Effect.gen(function* () {
      const harness = makeHarness();

      const result = yield* answerOAuthConsentEffect({
        accept: false,
        activeWorkspaceId: picked,
        allowAds: false,
        allowPublishing: false,
        scopes: ["workspace:read"],
      }).pipe(Effect.provide(harness.layer));

      expect(result.redirected).toBeTruthy();
      expect(harness.calls).toStrictEqual(["consent false"]);
    }),
  );

  it.effect("allows as the session stands while no workspace is shown", () =>
    Effect.gen(function* () {
      const harness = makeHarness();

      const result = yield* answerOAuthConsentEffect({
        accept: true,
        activeWorkspaceId: null,
        allowAds: true,
        allowPublishing: true,
        scopes: ["workspace:read"],
      }).pipe(Effect.provide(harness.layer));

      expect(result.redirected).toBeTruthy();
      expect(harness.calls).toStrictEqual(["consent true"]);
    }),
  );

  it.effect("fails when Better Auth refuses the consent or answers no redirect", () =>
    Effect.gen(function* () {
      const refused = makeHarness({
        consentResult: Effect.fail(
          AuthError.make({ code: "OAUTH_CONSENT_FAILED", message: "refused", status: 400 }),
        ),
      });
      const odd = makeHarness({
        consentResult: Effect.succeed({ redirected: false }),
      });

      const refusedErr = yield* answerOAuthConsentEffect({
        accept: true,
        activeWorkspaceId: picked,
        allowAds: true,
        allowPublishing: true,
        scopes: ["workspace:read"],
      }).pipe(Effect.provide(refused.layer), Effect.flip);

      const oddErr = yield* answerOAuthConsentEffect({
        accept: true,
        activeWorkspaceId: picked,
        allowAds: true,
        allowPublishing: true,
        scopes: ["workspace:read"],
      }).pipe(Effect.provide(odd.layer), Effect.flip);

      expect(refusedErr.code).toBe("OAUTH_CONSENT_FAILED");
      expect(oddErr.code).toBe("OAUTH_CONSENT_FAILED");
    }),
  );
});
