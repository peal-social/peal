import * as Domain from "@alchemy.run/domain";
import * as DomainEffectUI from "@alchemy.run/domain/EffectUI";
import { Effect, Layer, Option } from "effect";
import { FetchHttpClient, HttpServerRequest } from "effect/http";
import { Socket } from "effect/socket";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";
import {
  AccessApi,
  AdsApi,
  AgentApi,
  AnalyticsApi,
  AssistantApi,
  AuditLogsApi,
  BillingApi,
  BlogsApi,
  browserRpcPath,
  clientsAt,
  InboxApi,
  LegalApi,
  MediaApi,
  NotificationsApi,
  PublishingApi,
  ReviewVisitorApi,
  serverRpcPath,
  ShortLinksApi,
  SocialAccountsApi,
  WebhooksApi,
} from "#api/domain.ts";
import type { DomainApiName } from "#api/domain.ts";
import { noticingRefusals } from "#api/noticing-refusals.ts";
import { serverUrl } from "#api/server-url.ts";
import { byWorkspace } from "#api/workspace-protocol.ts";
import { generateTraceparent, rememberTraceId } from "#errors/trace-context.ts";
import { namedSession, sessionHeader } from "#measurement/session-header.ts";

// Effect UI Command, Query, View stream query, and Subscription services
// derived from every Peal Domain Api via `@alchemy.run/domain/EffectUI`.

export const AccessUI = DomainEffectUI.make(AccessApi);
export const AdsUI = DomainEffectUI.make(AdsApi);
export const AnalyticsUI = DomainEffectUI.make(AnalyticsApi);
export const AgentUI = DomainEffectUI.make(AgentApi);
export const AssistantUI = DomainEffectUI.make(AssistantApi);
export const AuditLogsUI = DomainEffectUI.make(AuditLogsApi);
export const BillingUI = DomainEffectUI.make(BillingApi);
export const BlogsUI = DomainEffectUI.make(BlogsApi);
export const InboxUI = DomainEffectUI.make(InboxApi);
export const LegalUI = DomainEffectUI.make(LegalApi);
export const MediaUI = DomainEffectUI.make(MediaApi);
export const NotificationsUI = DomainEffectUI.make(NotificationsApi);
export const PublishingUI = DomainEffectUI.make(PublishingApi);
export const ReviewVisitorUI = DomainEffectUI.make(ReviewVisitorApi);
export const ShortLinksUI = DomainEffectUI.make(ShortLinksApi);
export const SocialAccountsUI = DomainEffectUI.make(SocialAccountsApi);
export const WebhooksUI = DomainEffectUI.make(WebhooksApi);

/** All 17 Domain EffectUI layers merged. */
export const AllDomainUILayers = Layer.mergeAll(
  AccessUI.layer,
  AdsUI.layer,
  AnalyticsUI.layer,
  AgentUI.layer,
  AssistantUI.layer,
  AuditLogsUI.layer,
  BillingUI.layer,
  BlogsUI.layer,
  InboxUI.layer,
  LegalUI.layer,
  MediaUI.layer,
  NotificationsUI.layer,
  PublishingUI.layer,
  ReviewVisitorUI.layer,
  ShortLinksUI.layer,
  SocialAccountsUI.layer,
  WebhooksUI.layer,
);

// Current workspace id for browser-side CommandHeaders (set by the active
// workspace layout so every View/Query/Command carries `peal-workspace`).
let activeWorkspaceHeader: string | null = null;

export const setActiveWorkspaceHeader = (workspaceId: string | null): void => {
  activeWorkspaceHeader = workspaceId;
};

export const getActiveWorkspaceHeader = (): string | null => activeWorkspaceHeader;

/**
 * Browser CommandHeaders: attaches the active workspace header and PostHog
 * session tracing header when present.
 */
export const BrowserCommandHeaders = Layer.succeed(DomainEffectUI.CommandHeaders, {
  get: () =>
    Effect.sync(() => {
      const headers: Record<string, string> = {};

      if (activeWorkspaceHeader !== null) {
        headers[workspaceHeader] = activeWorkspaceHeader;
      }

      const sessionId = namedSession();

      if (sessionId !== null) {
        headers[sessionHeader] = sessionId;
      }

      const { traceId, traceparent } = generateTraceparent();

      rememberTraceId(traceId);
      headers["traceparent"] = traceparent;

      return headers;
    }),
});

/**
 * Server CommandHeaders: forwards the incoming HttpServerRequest's cookie
 * header so SSR queries run as the request's signed-in user.
 */
export const ServerCommandHeaders = Layer.succeed(DomainEffectUI.CommandHeaders, {
  get: () =>
    Effect.serviceOption(HttpServerRequest.HttpServerRequest).pipe(
      Effect.map(
        Option.match({
          onNone: () => {
            const headers: Record<string, string> = {};

            if (activeWorkspaceHeader !== null) {
              headers[workspaceHeader] = activeWorkspaceHeader;
            }

            return headers;
          },
          onSome: (request) => {
            const headers: Record<string, string> = {};
            const { cookie, traceparent, tracestate } = request.headers;

            if (cookie !== undefined) {
              headers["cookie"] = cookie;
            }

            if (traceparent !== undefined) {
              headers["traceparent"] = traceparent;
            }

            if (tracestate !== undefined) {
              headers["tracestate"] = tracestate;
            }

            const rawPath = request.url.split("?")[0] ?? "";
            const stripped = rawPath.startsWith("/fr/") ? rawPath.slice(3) : rawPath;
            const firstSegment = stripped.split("/").find((s) => s !== "") ?? null;

            const ws = activeWorkspaceHeader ?? firstSegment;

            if (ws !== null) {
              headers[workspaceHeader] = ws;
            }

            return headers;
          },
        }),
      ),
    ),
});

const browserProtocol = (name: DomainApiName) =>
  Layer.unwrap(
    Effect.sync(() =>
      noticingRefusals(
        byWorkspace(
          `${globalThis.location.origin}${browserRpcPath(name)}`,
          Domain.protocolWebSocket,
        ),
      ),
    ),
  );

const serverProtocol = (name: DomainApiName) =>
  Layer.unwrap(
    serverUrl.pipe(
      Effect.orDie,
      Effect.map((base) =>
        Domain.protocolHttp(`${base.replace(/\/+$/u, "")}${serverRpcPath(name)}`),
      ),
    ),
  );

/** Full Domain EffectUI layer for the browser. */
export const BrowserDomainLayer = AllDomainUILayers.pipe(
  Layer.provide(BrowserCommandHeaders),
  Layer.provide(
    clientsAt(browserProtocol).pipe(
      Layer.provide(Layer.mergeAll(FetchHttpClient.layer, Socket.layerWebSocketConstructorGlobal)),
    ),
  ),
);

/** Full Domain EffectUI layer for SSR on the server. */
export const ServerDomainLayer = AllDomainUILayers.pipe(
  Layer.provide(ServerCommandHeaders),
  Layer.provide(clientsAt(serverProtocol).pipe(Layer.provide(FetchHttpClient.layer))),
);
