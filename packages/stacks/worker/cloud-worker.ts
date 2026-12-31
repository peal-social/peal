import { DurableObject } from "cloudflare:workers";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { AppContainerInstanceType } from "../src/cloud-constants.ts";
import {
  BACKUP_CRON_EXPRESSION,
  BACKUP_EXEC_READY_ATTEMPTS,
  BACKUP_EXEC_READY_DELAY_MS,
  BACKUP_INACTIVITY_TIMEOUT_MS,
  BACKUP_INSTANCE_TYPE,
  constantTimeTokenEquals,
  DEFAULT_APP_INSTANCE_TYPE,
  isAllowedAppInstanceType,
  PEAL_BACKUP_CONTAINER_KEY,
  PEAL_CLOUD_BACKUP_OBJECT_NAME,
  PEAL_CLOUD_JURISDICTION,
  PEAL_CLOUD_LOCATION_HINT,
  PEAL_CLOUD_PRIMARY_OBJECT_NAME,
  PEAL_SERVER_CONTAINER_KEY,
  PEAL_SERVER_PORT,
  PRIMARY_INACTIVITY_TIMEOUT_MS,
  PRIMARY_KEEPALIVE_ALARM_INTERVAL_MS,
  PRIMARY_PORT_READY_ATTEMPTS,
  PRIMARY_PORT_READY_DELAY_MS,
  PRIMARY_ROLLOUT_GRACE_TIMEOUT_MS,
} from "../src/cloud-constants.ts";

const ACTIVE_IMAGE_FINGERPRINT_KEY = "peal:active-image-fingerprint";
const ACTIVE_SERVER_IMAGE_KEY = "peal:active-server-image";
const ACTIVE_INSTANCE_TYPE_KEY = "peal:active-instance-type";
const INTERNAL_ORIGIN = "https://peal-internal";
const OPS_PATH_PREFIX = "/__peal_ops";
const EDGE_COLO_HEADER = "x-peal-edge-colo";
const OPS_TOKEN_HEADER = "x-peal-ops-token";
const START_RETRY_ATTEMPTS = 5;
const START_RETRY_DELAY_MS = 600;
const READYZ_PROBE_TIMEOUT_MS = 5_000;
const MAX_EXEC_OUTPUT_BYTES = 16_384;
const SIGTERM_SIGNAL = 15;

const ContainerEnvironmentSchema = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.String),
);

export interface CloudWorkerEnv {
  readonly PEAL_BACKUP_CONTAINER_ENV: string;
  readonly PEAL_CLOUD_BACKUP: DurableObjectNamespace;
  readonly PEAL_CLOUD_INSTANCE_TYPE: string;
  readonly PEAL_CLOUD_OPS_TOKEN?: string;
  readonly PEAL_CLOUD_PRIMARY: DurableObjectNamespace;
  readonly PEAL_SERVER_CONTAINER_ENV: string;
  readonly PEAL_SERVER_IMAGE: string;
}

interface ReadyzProbeResult {
  readonly error?: string;
  readonly latencyMs: number;
  readonly ok: boolean;
  readonly status: number | null;
}

interface PrimaryStatusPayload {
  readonly activeImage: string | null;
  readonly activeInstanceType: string | null;
  readonly alarmScheduledAt: number | null;
  readonly colo: string;
  readonly configuredImage: string;
  readonly instanceType: AppContainerInstanceType;
  readonly preparedImage: string | null;
  readonly readyz: ReadyzProbeResult;
  readonly running: boolean;
}

interface KillPayload {
  readonly colo: string;
  readonly instanceType: AppContainerInstanceType;
  readonly killed: true;
  readonly wasRunning: boolean;
}

interface KeepalivePayload {
  readonly alarmScheduledAt: number;
  readonly ok: true;
  readonly running: boolean;
}

interface BackupRunPayload {
  readonly colo: string;
  readonly durationMs: number;
  readonly exitCode: number;
  readonly ok: boolean;
  readonly stderr: string;
  readonly stdout: string;
}

interface BackupErrorPayload {
  readonly colo: string;
  readonly error: string;
  readonly ok: false;
}

type WorkerJsonPayload =
  | PrimaryStatusPayload
  | KillPayload
  | KeepalivePayload
  | BackupRunPayload
  | BackupErrorPayload;

const resolveRuntimeInstanceType = (raw: string): AppContainerInstanceType => {
  const trimmed = raw.trim();

  return isAllowedAppInstanceType(trimmed) ? trimmed : DEFAULT_APP_INSTANCE_TYPE;
};

const currentTimeMillis = (): number => Effect.runSync(Clock.currentTimeMillis);

const sleepMillis = (milliseconds: number): Promise<void> =>
  Effect.runPromise(Effect.sleep(Duration.millis(milliseconds)));

const parseContainerEnvironment = (raw: string): Record<string, string> => {
  const maybeDecoded = Schema.decodeOption(ContainerEnvironmentSchema)(raw);

  return Option.isSome(maybeDecoded) ? { ...maybeDecoded.value } : {};
};

const toContainerHttpUrl = (rawUrl: string): string =>
  rawUrl.startsWith("https:") ? `http:${rawUrl.slice("https:".length)}` : rawUrl;

const jsonResponse = (body: WorkerJsonPayload, status = 200): Response =>
  new Response(JSON.stringify(body), {
    headers: {
      "cache-control": "no-store",
      "content-type": "application/json; charset=utf-8",
    },
    status,
  });

const notFoundResponse = (): Response =>
  new Response("Not Found", {
    headers: {
      "cache-control": "no-store",
      "content-type": "text/plain; charset=utf-8",
    },
    status: 404,
  });

const decodeTruncatedUtf8 = (buffer: ArrayBuffer): string => {
  const bytes = new Uint8Array(buffer);
  const truncated = bytes.byteLength > MAX_EXEC_OUTPUT_BYTES;
  const slice = truncated ? bytes.subarray(0, MAX_EXEC_OUTPUT_BYTES) : bytes;
  const decoded = new TextDecoder().decode(slice);

  return truncated ? `${decoded}\n[truncated]` : decoded;
};

const extractEdgeColo = (request: Request): string => {
  const rawRequest: object = request;

  if (!Predicate.hasProperty(rawRequest, "cf") || !Predicate.isObject(rawRequest.cf)) {
    return "unknown";
  }

  const colo = rawRequest.cf["colo"];

  return Predicate.isString(colo) && colo.length > 0 ? colo : "unknown";
};

const extractOpsToken = (request: Request): string | undefined => {
  const authorization = request.headers.get("authorization");

  if (authorization !== null) {
    const trimmed = authorization.trim();

    if (trimmed.toLowerCase().startsWith("bearer ")) {
      const bearerToken = trimmed.slice("bearer ".length).trim();

      if (bearerToken.length > 0) {
        return bearerToken;
      }
    }
  }

  const headerToken = request.headers.get(OPS_TOKEN_HEADER)?.trim();

  return headerToken !== undefined && headerToken.length > 0 ? headerToken : undefined;
};

const isAuthorizedOpsRequest = async (input: {
  readonly expectedToken: string | undefined;
  readonly request: Request;
}): Promise<boolean> => {
  const expected = input.expectedToken?.trim() ?? "";

  if (expected.length === 0) {
    return false;
  }

  const provided = extractOpsToken(input.request);

  if (provided === undefined) {
    return false;
  }

  return constantTimeTokenEquals({ expected, provided });
};

const isOpsPath = (pathname: string): boolean =>
  pathname === OPS_PATH_PREFIX || pathname.startsWith(`${OPS_PATH_PREFIX}/`);

const getPrimaryStub = (env: CloudWorkerEnv): DurableObjectStub =>
  env.PEAL_CLOUD_PRIMARY.jurisdiction(PEAL_CLOUD_JURISDICTION).getByName(
    PEAL_CLOUD_PRIMARY_OBJECT_NAME,
    { locationHint: PEAL_CLOUD_LOCATION_HINT },
  );

const getBackupStub = (env: CloudWorkerEnv): DurableObjectStub =>
  env.PEAL_CLOUD_BACKUP.jurisdiction(PEAL_CLOUD_JURISDICTION).getByName(
    PEAL_CLOUD_BACKUP_OBJECT_NAME,
    { locationHint: PEAL_CLOUD_LOCATION_HINT },
  );

const buildInternalRequest = (input: {
  readonly colo: string;
  readonly method: "GET" | "POST";
  readonly path: string;
}): Request =>
  new Request(`${INTERNAL_ORIGIN}${input.path}`, {
    headers: { [EDGE_COLO_HEADER]: input.colo },
    method: input.method,
  });

const startContainerWithRetry = async (input: {
  readonly container: Container;
  readonly options: ContainerStartupOptions;
}): Promise<void> => {
  let lastError: unknown = undefined;

  for (let attempt = 0; attempt < START_RETRY_ATTEMPTS; attempt += 1) {
    try {
      if (input.container.running) {
        return;
      }

      input.container.start(input.options);

      return;
    } catch (error: unknown) {
      lastError = error;

      if (attempt + 1 < START_RETRY_ATTEMPTS) {
        await sleepMillis(START_RETRY_DELAY_MS * (attempt + 1));
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Failed to start Cloudflare Container after retries.");
};

const waitForContainerExit = async (container: Container): Promise<void> => {
  const monitorEffect = Effect.tryPromise({
    catch: () => undefined,
    try: () => container.monitor(),
  }).pipe(Effect.ignore, Effect.timeoutOption(Duration.millis(PRIMARY_ROLLOUT_GRACE_TIMEOUT_MS)));

  await Effect.runPromise(monitorEffect);
};

const probeContainerReadyz = async (container: Container): Promise<ReadyzProbeResult> => {
  if (!container.running) {
    return {
      error: "container is not running",
      latencyMs: 0,
      ok: false,
      status: null,
    };
  }

  const startedAt = currentTimeMillis();

  try {
    const response = await container.getTcpPort(PEAL_SERVER_PORT).fetch("http://container/readyz", {
      signal: AbortSignal.timeout(READYZ_PROBE_TIMEOUT_MS),
    });
    const latencyMs = Math.max(0, currentTimeMillis() - startedAt);
    await response.body?.cancel();

    return {
      latencyMs,
      ok: response.ok,
      status: response.status,
    };
  } catch (error: unknown) {
    return {
      error: error instanceof Error ? error.message : String(error),
      latencyMs: Math.max(0, currentTimeMillis() - startedAt),
      ok: false,
      status: null,
    };
  }
};

export class PealCloudPrimary extends DurableObject<CloudWorkerEnv> {
  private lifecycleInFlight: Promise<void> | undefined = undefined;
  private readyConfirmed = false;

  private getContainer(): Container {
    const container = this.ctx.container;

    if (container === undefined) {
      throw new Error("No container is attached to PealCloudPrimary.");
    }

    return container;
  }

  private async ensureAlarmArmed(): Promise<number> {
    const nowMs = currentTimeMillis();
    const existingAlarm = await this.ctx.storage.getAlarm();

    if (existingAlarm !== null && existingAlarm > nowMs) {
      return existingAlarm;
    }

    const nextAlarm = nowMs + PRIMARY_KEEPALIVE_ALARM_INTERVAL_MS;
    await this.ctx.storage.setAlarm(nextAlarm);

    return nextAlarm;
  }

  private async gracefulStopAndDestroy(container: Container): Promise<void> {
    this.readyConfirmed = false;

    if (container.running) {
      try {
        container.signal(SIGTERM_SIGNAL);
      } catch {
        // Container may have already transitioned out of running before SIGTERM arrived.
      }

      await waitForContainerExit(container);
    }

    try {
      await container.destroy();
    } catch {
      // Destroy is idempotent; ignore errors when the container already exited.
    }
  }

  private async startFreshContainer(input: {
    readonly configuredImage: string;
    readonly container: Container;
    readonly fingerprint: string;
    readonly instanceType: AppContainerInstanceType;
    readonly preparedImage: string;
  }): Promise<void> {
    this.readyConfirmed = false;
    const containerEnv = parseContainerEnvironment(this.env.PEAL_SERVER_CONTAINER_ENV);

    await startContainerWithRetry({
      container: input.container,
      options: {
        enableInternet: true,
        env: containerEnv,
        image: input.preparedImage,
        instance: input.instanceType,
      },
    });

    await input.container.setInactivityTimeout(PRIMARY_INACTIVITY_TIMEOUT_MS);
    await this.ctx.storage.put({
      [ACTIVE_IMAGE_FINGERPRINT_KEY]: input.fingerprint,
      [ACTIVE_INSTANCE_TYPE_KEY]: input.instanceType,
      [ACTIVE_SERVER_IMAGE_KEY]: input.configuredImage,
    });
  }

  private async reconcileContainer(forceRestart: boolean): Promise<void> {
    const container = this.getContainer();
    const preparedImage = container.images[PEAL_SERVER_CONTAINER_KEY];

    if (preparedImage === undefined || preparedImage.length === 0) {
      throw new Error(
        `Prepared image "${PEAL_SERVER_CONTAINER_KEY}" is missing from PealCloudPrimary.`,
      );
    }

    const configuredImage = this.env.PEAL_SERVER_IMAGE;
    const instanceType = resolveRuntimeInstanceType(this.env.PEAL_CLOUD_INSTANCE_TYPE);
    const desiredFingerprint = `${configuredImage}::${preparedImage}::${instanceType}`;
    const storedFingerprint = await this.ctx.storage.get<string>(ACTIVE_IMAGE_FINGERPRINT_KEY);

    if (!forceRestart && container.running && storedFingerprint === desiredFingerprint) {
      await this.ensureAlarmArmed();

      return;
    }

    if (container.running) {
      await this.gracefulStopAndDestroy(container);
    }

    await this.startFreshContainer({
      configuredImage,
      container,
      fingerprint: desiredFingerprint,
      instanceType,
      preparedImage,
    });
    await this.ensureAlarmArmed();
  }

  private async ensureRunningAndUpToDate(forceRestart = false): Promise<void> {
    if (this.lifecycleInFlight !== undefined) {
      await this.lifecycleInFlight;

      if (!forceRestart) {
        return;
      }
    }

    const operation = this.reconcileContainer(forceRestart).finally(() => {
      this.lifecycleInFlight = undefined;
    });
    this.lifecycleInFlight = operation;

    await operation;
  }

  private async waitForReadyPort(container: Container): Promise<void> {
    if (this.readyConfirmed && container.running) {
      return;
    }

    for (let attempt = 0; attempt < PRIMARY_PORT_READY_ATTEMPTS; attempt += 1) {
      if (!container.running) {
        return;
      }

      const probe = await probeContainerReadyz(container);

      if (probe.ok) {
        this.readyConfirmed = true;

        return;
      }

      await sleepMillis(PRIMARY_PORT_READY_DELAY_MS);
    }
  }

  private async handleStatusRequest(colo: string): Promise<Response> {
    const container = this.getContainer();
    const [activeImage, activeInstanceType, alarmScheduledAt, readyz] = await Promise.all([
      this.ctx.storage.get<string>(ACTIVE_SERVER_IMAGE_KEY),
      this.ctx.storage.get<string>(ACTIVE_INSTANCE_TYPE_KEY),
      this.ctx.storage.getAlarm(),
      probeContainerReadyz(container),
    ]);

    const payload: PrimaryStatusPayload = {
      activeImage: activeImage ?? null,
      activeInstanceType: activeInstanceType ?? null,
      alarmScheduledAt,
      colo,
      configuredImage: this.env.PEAL_SERVER_IMAGE,
      instanceType: resolveRuntimeInstanceType(this.env.PEAL_CLOUD_INSTANCE_TYPE),
      preparedImage: container.images[PEAL_SERVER_CONTAINER_KEY] ?? null,
      readyz,
      running: container.running,
    };

    return jsonResponse(payload);
  }

  private async handleKillRequest(colo: string): Promise<Response> {
    const container = this.getContainer();
    const wasRunning = container.running;
    this.readyConfirmed = false;

    try {
      await container.destroy();
    } catch {
      // Container may already be stopped when kill is invoked.
    }

    return jsonResponse({
      colo,
      instanceType: resolveRuntimeInstanceType(this.env.PEAL_CLOUD_INSTANCE_TYPE),
      killed: true,
      wasRunning,
    });
  }

  private async handleKeepaliveRequest(): Promise<Response> {
    await this.ensureRunningAndUpToDate(false);
    const container = this.getContainer();

    if (container.running) {
      await container.setInactivityTimeout(PRIMARY_INACTIVITY_TIMEOUT_MS);
    }

    const alarmScheduledAt = await this.ensureAlarmArmed();

    return jsonResponse({
      alarmScheduledAt,
      ok: true,
      running: container.running,
    });
  }

  override async alarm(): Promise<void> {
    const nextAlarm = currentTimeMillis() + PRIMARY_KEEPALIVE_ALARM_INTERVAL_MS;
    await this.ctx.storage.setAlarm(nextAlarm);

    await this.ensureRunningAndUpToDate(false);
    const container = this.getContainer();

    if (!container.running) {
      await this.ensureRunningAndUpToDate(true);

      return;
    }

    await container.setInactivityTimeout(PRIMARY_INACTIVITY_TIMEOUT_MS);
    const probe = await probeContainerReadyz(container);

    if (!probe.ok) {
      await this.ensureRunningAndUpToDate(true);
    }
  }

  override async fetch(request: Request): Promise<Response> {
    const parsedUrl = new URL(request.url);

    if (parsedUrl.hostname === "peal-internal") {
      const colo = request.headers.get(EDGE_COLO_HEADER) ?? "unknown";

      if (parsedUrl.pathname === "/__peal_internal/status" && request.method === "GET") {
        return this.handleStatusRequest(colo);
      }

      if (parsedUrl.pathname === "/__peal_internal/kill" && request.method === "POST") {
        return this.handleKillRequest(colo);
      }

      if (parsedUrl.pathname === "/__peal_internal/keepalive" && request.method === "POST") {
        return this.handleKeepaliveRequest();
      }

      return notFoundResponse();
    }

    await this.ensureRunningAndUpToDate(false);
    const container = this.getContainer();
    await this.waitForReadyPort(container);

    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    const proxiedRequest = new Request(toContainerHttpUrl(request.url), {
      ...(hasBody ? { body: request.body } : {}),
      headers: request.headers,
      method: request.method,
      redirect: "manual",
    });

    return container.getTcpPort(PEAL_SERVER_PORT).fetch(proxiedRequest);
  }
}

export class PealCloudBackup extends DurableObject<CloudWorkerEnv> {
  private backupInFlight: Promise<BackupRunPayload> | undefined = undefined;

  private getContainer(): Container {
    const container = this.ctx.container;

    if (container === undefined) {
      throw new Error("No container is attached to PealCloudBackup.");
    }

    return container;
  }

  private async execBackupWithRetry(input: {
    readonly backupEnvironment: Record<string, string>;
    readonly container: Container;
  }): Promise<ExecProcess> {
    let lastError: unknown = undefined;

    for (let attempt = 0; attempt < BACKUP_EXEC_READY_ATTEMPTS; attempt += 1) {
      try {
        return await input.container.exec(["peal-backup", "once"], {
          env: input.backupEnvironment,
        });
      } catch (error: unknown) {
        lastError = error;

        if (!input.container.running) {
          break;
        }

        await sleepMillis(BACKUP_EXEC_READY_DELAY_MS);
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error("Backup container failed to accept exec for peal-backup once.");
  }

  private async executeBackupOnce(colo: string): Promise<BackupRunPayload> {
    const startedAt = currentTimeMillis();
    const container = this.getContainer();
    const preparedImage = container.images[PEAL_BACKUP_CONTAINER_KEY];

    if (preparedImage === undefined || preparedImage.length === 0) {
      throw new Error(
        `Prepared image "${PEAL_BACKUP_CONTAINER_KEY}" is missing from PealCloudBackup.`,
      );
    }

    const backupEnvironment = parseContainerEnvironment(this.env.PEAL_BACKUP_CONTAINER_ENV);

    if (container.running) {
      try {
        await container.destroy();
      } catch {
        // Ensure a clean container boot before running a fresh backup cycle.
      }
    }

    try {
      await startContainerWithRetry({
        container,
        options: {
          enableInternet: true,
          entrypoint: ["sleep", "infinity"],
          env: backupEnvironment,
          image: preparedImage,
          instance: BACKUP_INSTANCE_TYPE,
        },
      });

      await container.setInactivityTimeout(BACKUP_INACTIVITY_TIMEOUT_MS);
      const processHandle = await this.execBackupWithRetry({ backupEnvironment, container });
      const output = await processHandle.output();
      const durationMs = Math.max(0, currentTimeMillis() - startedAt);

      return {
        colo,
        durationMs,
        exitCode: output.exitCode,
        ok: output.exitCode === 0,
        stderr: decodeTruncatedUtf8(output.stderr),
        stdout: decodeTruncatedUtf8(output.stdout),
      };
    } finally {
      try {
        await container.destroy();
      } catch {
        // Scale back to zero immediately after backup completion or failure.
      }
    }
  }

  private async runBackupOnce(colo: string): Promise<BackupRunPayload> {
    if (this.backupInFlight !== undefined) {
      return this.backupInFlight;
    }

    const operation = this.executeBackupOnce(colo).finally(() => {
      this.backupInFlight = undefined;
    });
    this.backupInFlight = operation;

    return operation;
  }

  override async fetch(request: Request): Promise<Response> {
    const parsedUrl = new URL(request.url);

    if (
      parsedUrl.hostname === "peal-internal" &&
      parsedUrl.pathname === "/__peal_internal/backup" &&
      request.method === "POST"
    ) {
      const colo = request.headers.get(EDGE_COLO_HEADER) ?? "unknown";

      try {
        const result = await this.runBackupOnce(colo);

        return jsonResponse(result, result.ok ? 200 : 500);
      } catch (error: unknown) {
        return jsonResponse(
          {
            colo,
            error: error instanceof Error ? error.message : String(error),
            ok: false,
          },
          500,
        );
      }
    }

    return notFoundResponse();
  }
}

const handleOpsRequest = async (input: {
  readonly env: CloudWorkerEnv;
  readonly pathname: string;
  readonly request: Request;
}): Promise<Response> => {
  const authorized = await isAuthorizedOpsRequest({
    expectedToken: input.env.PEAL_CLOUD_OPS_TOKEN,
    request: input.request,
  });

  if (!authorized) {
    return notFoundResponse();
  }

  const colo = extractEdgeColo(input.request);

  if (input.pathname === "/__peal_ops/status" && input.request.method === "GET") {
    return getPrimaryStub(input.env).fetch(
      buildInternalRequest({ colo, method: "GET", path: "/__peal_internal/status" }),
    );
  }

  if (input.pathname === "/__peal_ops/kill" && input.request.method === "POST") {
    return getPrimaryStub(input.env).fetch(
      buildInternalRequest({ colo, method: "POST", path: "/__peal_internal/kill" }),
    );
  }

  if (input.pathname === "/__peal_ops/backup" && input.request.method === "POST") {
    return getBackupStub(input.env).fetch(
      buildInternalRequest({ colo, method: "POST", path: "/__peal_internal/backup" }),
    );
  }

  return notFoundResponse();
};

export default {
  async fetch(request: Request, env: CloudWorkerEnv): Promise<Response> {
    const pathname = new URL(request.url).pathname;

    if (isOpsPath(pathname)) {
      return handleOpsRequest({ env, pathname, request });
    }

    return getPrimaryStub(env).fetch(request);
  },

  async scheduled(controller: ScheduledController, env: CloudWorkerEnv): Promise<void> {
    if (controller.cron === BACKUP_CRON_EXPRESSION) {
      const response = await getBackupStub(env).fetch(
        buildInternalRequest({
          colo: "cron",
          method: "POST",
          path: "/__peal_internal/backup",
        }),
      );
      const responseBody = await response.text();

      if (!response.ok) {
        throw new Error(
          `PealCloudBackup cron failed (${String(response.status)}): ${responseBody}`,
        );
      }

      return;
    }

    const response = await getPrimaryStub(env).fetch(
      buildInternalRequest({
        colo: "cron",
        method: "POST",
        path: "/__peal_internal/keepalive",
      }),
    );
    await response.body?.cancel();
  },
};
