import { Effect } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import type { ClientErrorReport } from "#errors/client-error.ts";
import { reportOf } from "#errors/report.ts";
import { makeReportChannel } from "#errors/reporter.ts";
import { currentTraceId } from "#errors/trace-context.ts";
import { makeController } from "#measurement/controller.ts";
import type { MeasurementController } from "#measurement/controller.ts";
import { errorOfReport, exceptionPropertiesOf } from "#measurement/exceptions.ts";
import { modeOf } from "#measurement/mode.ts";
import type { PrivacySignals } from "#measurement/mode.ts";
import { placeOf } from "#measurement/place.ts";
import { loadSdk } from "#measurement/sdk.ts";
import { namedSession, nameSessionWith, sessionHeader } from "#measurement/session-header.ts";
import type { MeasurementSettings } from "#measurement/settings.ts";
import type { WorkspaceAddress } from "#shell/workspace-path.ts";

let controller: MeasurementController | null = null;
let mounted = false;

/**
 * Posts a report to `/api/client-errors` with `keepalive`, so it outlives a
 * page being left. Attaches the consented `x-posthog-session-id` header when
 * measurement is active so server logs and PostHog correlation keep the
 * session spine. A failure is dropped: reporting never cascades into further
 * errors.
 */
const postClientError = (body: string, sessionId: string | null): Effect.Effect<void> =>
  Effect.gen(function* post() {
    const client = yield* HttpClient.HttpClient;
    let request = HttpClientRequest.post(`${globalThis.location.origin}/api/client-errors`).pipe(
      HttpClientRequest.bodyText(body, "application/json"),
    );

    if (sessionId !== null) {
      request = HttpClientRequest.setHeader(request, sessionHeader, sessionId);
    }

    yield* client.execute(request);
  }).pipe(
    Effect.ignore,
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, {
      credentials: "same-origin",
      keepalive: true,
    }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
  );

const sendClientError = (report: ClientErrorReport): void => {
  if (typeof globalThis.window === "undefined") {
    return;
  }

  const body = JSON.stringify(report);
  const sessionId = namedSession();

  // `sendBeacon` cannot attach custom headers; when measurement is active,
  // use keepalive `fetch` so `x-posthog-session-id` reaches `/api/client-errors`.
  if (sessionId !== null) {
    Effect.runFork(postClientError(body, sessionId));

    return;
  }

  try {
    if (typeof globalThis.navigator?.sendBeacon === "function") {
      const blob = new Blob([body], { type: "application/json" });

      if (globalThis.navigator.sendBeacon("/api/client-errors", blob)) {
        return;
      }
    }
  } catch {
    // Fall back to keepalive fetch below.
  }

  Effect.runFork(postClientError(body, null));
};

const errorChannel = makeReportChannel(sendClientError);

const getController = (): MeasurementController => {
  controller ??= makeController(loadSdk);

  return controller;
};

/** Reads browser Do Not Track / Global Privacy Control signals safely. */
export const browserPrivacySignals = (): PrivacySignals => {
  if (typeof globalThis.navigator === "undefined") {
    return { doNotTrack: false, globalPrivacyControl: false };
  }

  const nav = globalThis.navigator as Navigator & {
    readonly globalPrivacyControl?: boolean;
  };
  const win = globalThis.window as (Window & { readonly doNotTrack?: string }) | undefined;
  const dnt = nav.doNotTrack ?? win?.doNotTrack ?? null;

  return {
    doNotTrack: dnt === "1" || dnt === "yes",
    globalPrivacyControl: nav.globalPrivacyControl === true,
  };
};

/**
 * Installs once-per-page browser client-error capture (`POST /api/client-errors`),
 * PostHog exception forwarding (when measurement is running), and the
 * `x-posthog-session-id` header hook.
 */
export const mountBrowserTelemetry = (
  onRegisterSignOut: (fn: () => void) => void,
  release = "web",
): void => {
  if (mounted || typeof globalThis.window === "undefined") {
    return;
  }

  mounted = true;

  const ctrl = getController();

  onRegisterSignOut(() => {
    ctrl.signOut();
  });

  nameSessionWith(() => ctrl.session());

  errorChannel.listen((report) => {
    const sdk = ctrl.sdk();

    if (sdk !== null) {
      sdk.captureException(errorOfReport(report), exceptionPropertiesOf(report));
    }
  });

  const emit = (kind: "uncaught" | "unhandledRejection", error: unknown) => {
    const report = reportOf(error, {
      kind,
      page: globalThis.window.location.href,
      release,
      route: null,
      traceId: currentTraceId(),
      userAgent: globalThis.navigator?.userAgent ?? null,
    });

    errorChannel.report(report);
  };

  globalThis.window.addEventListener("error", (event) => {
    emit("uncaught", event.error ?? event.message);
  });

  globalThis.window.addEventListener("unhandledrejection", (event) => {
    emit("unhandledRejection", event.reason);
  });
};

/** Syncs the browser measurement controller with the current signed-in app page. */
export const syncBrowserMeasurement = (input: {
  readonly pathname: string;
  readonly settings: MeasurementSettings | null | undefined;
  readonly userId: string;
  readonly workspaces: readonly WorkspaceAddress[];
}): void => {
  if (typeof globalThis.window === "undefined") {
    return;
  }

  const place = placeOf(input.pathname, input.workspaces);
  const mode = modeOf({
    place,
    settings: input.settings,
    signals: browserPrivacySignals(),
  });

  if (mode === "off" || input.settings === null || input.settings === undefined) {
    if (controller !== null) {
      controller.park();
    }

    return;
  }

  const ctrl = getController();

  void ctrl.ask({
    session: {
      environment: input.settings.environment,
      hostname: globalThis.window.location.hostname,
      origin: globalThis.window.location.origin,
      token: input.settings.token,
      userId: input.userId,
    },
    wanted: {
      mode,
      workspaceId: place?.workspaceId ?? null,
    },
  });
};

/** Parks measurement whenever the tab leaves the signed-in workspace app (auth, staff, public). */
export const parkBrowserMeasurement = (): void => {
  if (controller !== null) {
    controller.park();
  }
};
