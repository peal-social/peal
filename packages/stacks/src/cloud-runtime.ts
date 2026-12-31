import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { AppContainerInstanceType } from "./cloud-constants.ts";
import {
  assembleContainerEnvironmentJson,
  BACKUP_BOOT_INSPECT_ATTEMPTS,
  BACKUP_BOOT_INSPECT_DELAY_MS,
  BACKUP_CRON_EXPRESSION,
  BACKUP_INACTIVITY_TIMEOUT_MS,
  BACKUP_INSTANCE_TYPE,
  constantTimeTokenEquals,
  DB_RTT_BENCHMARK_SCRIPT,
  DEFAULT_APP_INSTANCE_TYPE,
  isAllowedAppInstanceType,
  PEAL_BACKUP_CONTAINER_KEY,
  PEAL_CLOUD_BACKUP_OBJECT_NAME,
  PEAL_CLOUD_JURISDICTION,
  PEAL_CLOUD_LOCATION_HINT,
  PEAL_CLOUD_PRIMARY_OBJECT_NAME,
  PEAL_SERVER_CONTAINER_KEY,
  PEAL_SERVER_PORT,
  PRIMARY_BOOT_GRACE_MS,
  PRIMARY_INACTIVITY_TIMEOUT_MS,
  PRIMARY_KEEPALIVE_ALARM_INTERVAL_MS,
  PRIMARY_LIVENESS_FAILURE_THRESHOLD,
  PRIMARY_PORT_READY_ATTEMPTS,
  PRIMARY_PORT_READY_DELAY_MS,
  PRIMARY_ROLLOUT_GRACE_TIMEOUT_MS,
  sha256Hex,
} from "./cloud-constants.ts";

const ACTIVE_IMAGE_FINGERPRINT_KEY = "peal:active-image-fingerprint";
const ACTIVE_SERVER_IMAGE_KEY = "peal:active-server-image";
const ACTIVE_INSTANCE_TYPE_KEY = "peal:active-instance-type";
const ACTIVE_STARTED_AT_KEY = "peal:active-started-at";
const CONSECUTIVE_LIVENESS_FAILURES_KEY = "peal:consecutive-liveness-failures";
const INTERNAL_ORIGIN = "https://peal-internal";
const OPS_PATH_PREFIX = "/__peal_ops";
const EDGE_COLO_HEADER = "x-peal-edge-colo";
const OPS_TOKEN_HEADER = "x-peal-ops-token";
const START_RETRY_ATTEMPTS = 5;
const START_RETRY_DELAY_MS = 600;
const PROBE_TIMEOUT_MS = 5_000;
const MAX_EXEC_OUTPUT_BYTES = 16_384;
const SIGTERM_SIGNAL = 15;

const ContainerEnvironmentSchema = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.String),
);

const DbRttScriptOutputSchema = Schema.fromJsonString(
  Schema.Struct({
    containerColo: Schema.optional(Schema.NullOr(Schema.String)),
    containerLoc: Schema.optional(Schema.NullOr(Schema.String)),
    max: Schema.Finite,
    n: Schema.Finite,
    p50: Schema.Finite,
    p95: Schema.Finite,
    p99: Schema.Finite,
  }),
);

interface CloudPortFetcher {
  fetch(input: string | Request, init?: RequestInit): Promise<Response>;
}

interface CloudExecOutput {
  readonly exitCode: number;
  readonly stderr: ArrayBuffer;
  readonly stdout: ArrayBuffer;
}

interface CloudExecProcess {
  output(): Promise<CloudExecOutput>;
}

export interface CloudContainerStartOptions {
  readonly enableInternet?: boolean;
  readonly entrypoint?: string[];
  readonly env?: Record<string, string>;
  readonly image: string;
  readonly instance?: "basic" | AppContainerInstanceType;
}

export interface CloudContainerHandle {
  readonly images: Record<string, string>;
  readonly running: boolean;
  destroy(): Promise<void>;
  exec(
    command: string[],
    options?: { readonly env?: Record<string, string> },
  ): Promise<CloudExecProcess>;
  getTcpPort(port: number): CloudPortFetcher;
  inspect(): Promise<{ readonly image: string } | null>;
  monitor(): Promise<void>;
  setInactivityTimeout(durationMs: number | bigint): Promise<void>;
  signal(signo: number): void;
  start(options: CloudContainerStartOptions): void;
}

export interface CloudDurableObjectStorage {
  get(key: string): Promise<string | number | undefined>;
  getAlarm(): Promise<number | null>;
  put(entries: Record<string, string | number>): Promise<void>;
  put(key: string, value: string | number): Promise<void>;
  setAlarm(scheduledTime: number): Promise<void>;
}

export interface CloudDurableObjectState {
  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
  readonly container?: CloudContainerHandle;
  readonly storage: CloudDurableObjectStorage;
}

interface CloudDurableObjectStub {
  fetch(request: Request): Promise<Response>;
}

export interface CloudNamespaceHandle {
  getByName(
    name: string,
    options?: { readonly locationHint?: typeof PEAL_CLOUD_LOCATION_HINT },
  ): CloudDurableObjectStub;
  jurisdiction(jurisdiction: typeof PEAL_CLOUD_JURISDICTION): CloudNamespaceHandle;
}

interface CloudScheduledController {
  readonly cron: string;
}

export interface CloudWorkerEnv {
  readonly PEAL_BACKUP_CONTAINER_ENV_0: string;
  readonly PEAL_BACKUP_CONTAINER_ENV_1?: string;
  readonly PEAL_CLOUD_BACKUP: CloudNamespaceHandle;
  readonly PEAL_CLOUD_INSTANCE_TYPE: string;
  readonly PEAL_CLOUD_OPS_TOKEN?: string;
  readonly PEAL_CLOUD_PRIMARY: CloudNamespaceHandle;
  readonly PEAL_SERVER_CONTAINER_ENV_0: string;
  readonly PEAL_SERVER_CONTAINER_ENV_1?: string;
  readonly PEAL_SERVER_CONTAINER_ENV_2?: string;
  readonly PEAL_SERVER_CONTAINER_ENV_3?: string;
  readonly PEAL_SERVER_IMAGE: string;
}

export interface CloudRuntimeTiming {
  readonly nowMillis: () => number;
  readonly portReadyAttempts: number;
  readonly portReadyDelayMs: number;
  readonly rolloutGraceTimeoutMs: number;
  readonly sleepMillis: (milliseconds: number) => Promise<void>;
  readonly startRetryDelayMs: number;
}

interface HttpProbeResult {
  readonly error?: string;
  readonly latencyMs: number;
  readonly ok: boolean;
  readonly status: number | null;
}

interface PrimaryStatusPayload {
  readonly activeImage: string | null;
  readonly activeInstanceType: string | null;
  readonly alarmScheduledAt: number | null;
  readonly configuredImage: string;
  readonly consecutiveLivenessFailures: number;
  readonly edgeColo: string;
  readonly healthz: HttpProbeResult;
  readonly instanceType: AppContainerInstanceType;
  readonly preparedImage: string | null;
  readonly readyz: HttpProbeResult;
  readonly running: boolean;
  readonly startedAt: number | null;
}

interface KillPayload {
  readonly edgeColo: string;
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
  readonly durationMs: number;
  readonly edgeColo: string;
  readonly exitCode: number;
  readonly ok: boolean;
  readonly stderr: string;
  readonly stdout: string;
}

interface BackupErrorPayload {
  readonly edgeColo: string;
  readonly error: string;
  readonly ok: false;
}

interface DbRttPayload {
  readonly edgeColo: string;
  readonly max: number;
  readonly n: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
}

interface DbRttErrorPayload {
  readonly edgeColo: string;
  readonly error: string;
  readonly exitCode?: number;
  readonly ok: false;
  readonly stderr?: string;
}

type WorkerJsonPayload =
  | PrimaryStatusPayload
  | KillPayload
  | KeepalivePayload
  | BackupRunPayload
  | BackupErrorPayload
  | DbRttPayload
  | DbRttErrorPayload;

const DEFAULT_RUNTIME_TIMING: CloudRuntimeTiming = {
  nowMillis: () => Effect.runSync(Clock.currentTimeMillis),
  portReadyAttempts: PRIMARY_PORT_READY_ATTEMPTS,
  portReadyDelayMs: PRIMARY_PORT_READY_DELAY_MS,
  rolloutGraceTimeoutMs: PRIMARY_ROLLOUT_GRACE_TIMEOUT_MS,
  sleepMillis: (milliseconds) => Effect.runPromise(Effect.sleep(Duration.millis(milliseconds))),
  startRetryDelayMs: START_RETRY_DELAY_MS,
};

const resolveRuntimeInstanceType = (raw: string): AppContainerInstanceType => {
  const trimmed = raw.trim();

  return isAllowedAppInstanceType(trimmed) ? trimmed : DEFAULT_APP_INSTANCE_TYPE;
};

const readServerContainerEnvJson = (env: CloudWorkerEnv): string =>
  assembleContainerEnvironmentJson([
    env.PEAL_SERVER_CONTAINER_ENV_0,
    env.PEAL_SERVER_CONTAINER_ENV_1,
    env.PEAL_SERVER_CONTAINER_ENV_2,
    env.PEAL_SERVER_CONTAINER_ENV_3,
  ]);

const readBackupContainerEnvJson = (env: CloudWorkerEnv): string =>
  assembleContainerEnvironmentJson([
    env.PEAL_BACKUP_CONTAINER_ENV_0,
    env.PEAL_BACKUP_CONTAINER_ENV_1,
  ]);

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

const serviceUnavailableResponse = (): Response =>
  new Response("Service Unavailable", {
    headers: {
      "cache-control": "no-store",
      "content-type": "text/plain; charset=utf-8",
      "retry-after": "5",
    },
    status: 503,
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

const getPrimaryStub = (env: CloudWorkerEnv): CloudDurableObjectStub =>
  env.PEAL_CLOUD_PRIMARY.jurisdiction(PEAL_CLOUD_JURISDICTION).getByName(
    PEAL_CLOUD_PRIMARY_OBJECT_NAME,
    { locationHint: PEAL_CLOUD_LOCATION_HINT },
  );

const getBackupStub = (env: CloudWorkerEnv): CloudDurableObjectStub =>
  env.PEAL_CLOUD_BACKUP.jurisdiction(PEAL_CLOUD_JURISDICTION).getByName(
    PEAL_CLOUD_BACKUP_OBJECT_NAME,
    { locationHint: PEAL_CLOUD_LOCATION_HINT },
  );

const buildInternalRequest = (input: {
  readonly edgeColo: string;
  readonly method: "GET" | "POST";
  readonly path: string;
}): Request =>
  new Request(`${INTERNAL_ORIGIN}${input.path}`, {
    headers: { [EDGE_COLO_HEADER]: input.edgeColo },
    method: input.method,
  });

const startContainerWithRetry = async (input: {
  readonly container: CloudContainerHandle;
  readonly options: CloudContainerStartOptions;
  readonly timing: CloudRuntimeTiming;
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
        await input.timing.sleepMillis(input.timing.startRetryDelayMs * (attempt + 1));
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Failed to start Cloudflare Container after retries.");
};

const waitForContainerExit = async (input: {
  readonly container: CloudContainerHandle;
  readonly timeoutMs: number;
}): Promise<void> => {
  const monitorEffect = Effect.tryPromise({
    catch: () => undefined,
    try: () => input.container.monitor(),
  }).pipe(Effect.ignore, Effect.timeoutOption(Duration.millis(input.timeoutMs)));

  await Effect.runPromise(monitorEffect);
};

const probeContainerHttpPath = async (input: {
  readonly container: CloudContainerHandle;
  readonly path: "/healthz" | "/readyz";
  readonly timing: CloudRuntimeTiming;
}): Promise<HttpProbeResult> => {
  if (!input.container.running) {
    return {
      error: "container is not running",
      latencyMs: 0,
      ok: false,
      status: null,
    };
  }

  const startedAt = input.timing.nowMillis();

  try {
    const response = await input.container
      .getTcpPort(PEAL_SERVER_PORT)
      .fetch(`http://container${input.path}`, {
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
    const latencyMs = Math.max(0, input.timing.nowMillis() - startedAt);
    await response.body?.cancel();

    return {
      latencyMs,
      ok: response.ok,
      status: response.status,
    };
  } catch (error: unknown) {
    return {
      error: error instanceof Error ? error.message : String(error),
      latencyMs: Math.max(0, input.timing.nowMillis() - startedAt),
      ok: false,
      status: null,
    };
  }
};

const readStoredString = async (
  storage: CloudDurableObjectStorage,
  key: string,
): Promise<string | undefined> => {
  const value = await storage.get(key);

  return Predicate.isString(value) ? value : undefined;
};

const readStoredNumber = async (
  storage: CloudDurableObjectStorage,
  key: string,
): Promise<number | undefined> => {
  const value = await storage.get(key);

  return Predicate.isNumber(value) ? value : undefined;
};

export class PealCloudPrimaryController {
  private readonly state: CloudDurableObjectState;
  private readonly env: CloudWorkerEnv;
  private lifecycleInFlight: Promise<void> | undefined = undefined;
  private readyConfirmed = false;
  private readonly timing: CloudRuntimeTiming;

  constructor(
    state: CloudDurableObjectState,
    env: CloudWorkerEnv,
    timing: CloudRuntimeTiming = DEFAULT_RUNTIME_TIMING,
  ) {
    this.state = state;
    this.env = env;
    this.timing = timing;

    void this.state.blockConcurrencyWhile(async () => {
      const container = this.state.container;

      if (container !== undefined && container.running) {
        try {
          await container.setInactivityTimeout(PRIMARY_INACTIVITY_TIMEOUT_MS);
        } catch {
          // Best-effort re-arm on DO wake; alarm and request paths also enforce it.
        }
      }
    });
  }

  private getContainer(): CloudContainerHandle {
    const container = this.state.container;

    if (container === undefined) {
      throw new Error("No container is attached to PealCloudPrimary.");
    }

    return container;
  }

  private async ensureAlarmArmed(): Promise<number> {
    const nowMs = this.timing.nowMillis();
    const existingAlarm = await this.state.storage.getAlarm();

    if (existingAlarm !== null && existingAlarm > nowMs) {
      return existingAlarm;
    }

    const nextAlarm = nowMs + PRIMARY_KEEPALIVE_ALARM_INTERVAL_MS;
    await this.state.storage.setAlarm(nextAlarm);

    return nextAlarm;
  }

  private async gracefulStopAndDestroy(container: CloudContainerHandle): Promise<void> {
    this.readyConfirmed = false;

    if (container.running) {
      try {
        container.signal(SIGTERM_SIGNAL);
      } catch {
        // Container may have already transitioned out of running before SIGTERM arrived.
      }

      await waitForContainerExit({
        container,
        timeoutMs: this.timing.rolloutGraceTimeoutMs,
      });
    }

    try {
      await container.destroy();
    } catch {
      // Destroy is idempotent; ignore errors when the container already exited.
    }
  }

  private async startFreshContainer(input: {
    readonly configuredImage: string;
    readonly container: CloudContainerHandle;
    readonly containerEnv: Record<string, string>;
    readonly fingerprint: string;
    readonly instanceType: AppContainerInstanceType;
    readonly preparedImage: string;
  }): Promise<void> {
    this.readyConfirmed = false;

    await startContainerWithRetry({
      container: input.container,
      options: {
        enableInternet: true,
        env: input.containerEnv,
        image: input.preparedImage,
        instance: input.instanceType,
      },
      timing: this.timing,
    });

    await input.container.setInactivityTimeout(PRIMARY_INACTIVITY_TIMEOUT_MS);
    await this.state.storage.put({
      [ACTIVE_IMAGE_FINGERPRINT_KEY]: input.fingerprint,
      [ACTIVE_INSTANCE_TYPE_KEY]: input.instanceType,
      [ACTIVE_SERVER_IMAGE_KEY]: input.configuredImage,
      [ACTIVE_STARTED_AT_KEY]: this.timing.nowMillis(),
      [CONSECUTIVE_LIVENESS_FAILURES_KEY]: 0,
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
    const rawEnvJson = readServerContainerEnvJson(this.env);
    const envHash = await sha256Hex(rawEnvJson);
    const desiredFingerprint = `${configuredImage}::${preparedImage}::${instanceType}::${envHash}`;
    const storedFingerprint = await readStoredString(
      this.state.storage,
      ACTIVE_IMAGE_FINGERPRINT_KEY,
    );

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
      containerEnv: parseContainerEnvironment(rawEnvJson),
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

  private async waitForReadyPort(container: CloudContainerHandle): Promise<boolean> {
    if (this.readyConfirmed && container.running) {
      return true;
    }

    for (let attempt = 0; attempt < this.timing.portReadyAttempts; attempt += 1) {
      if (!container.running) {
        return false;
      }

      const probe = await probeContainerHttpPath({
        container,
        path: "/healthz",
        timing: this.timing,
      });

      if (probe.ok) {
        this.readyConfirmed = true;

        return true;
      }

      if (attempt + 1 < this.timing.portReadyAttempts) {
        await this.timing.sleepMillis(this.timing.portReadyDelayMs);
      }
    }

    return false;
  }

  private async handleStatusRequest(edgeColo: string): Promise<Response> {
    const container = this.getContainer();
    const [
      activeImage,
      activeInstanceType,
      startedAt,
      consecutiveLivenessFailures,
      alarmScheduledAt,
      healthz,
      readyz,
    ] = await Promise.all([
      readStoredString(this.state.storage, ACTIVE_SERVER_IMAGE_KEY),
      readStoredString(this.state.storage, ACTIVE_INSTANCE_TYPE_KEY),
      readStoredNumber(this.state.storage, ACTIVE_STARTED_AT_KEY),
      readStoredNumber(this.state.storage, CONSECUTIVE_LIVENESS_FAILURES_KEY),
      this.state.storage.getAlarm(),
      probeContainerHttpPath({ container, path: "/healthz", timing: this.timing }),
      probeContainerHttpPath({ container, path: "/readyz", timing: this.timing }),
    ]);

    const payload: PrimaryStatusPayload = {
      activeImage: activeImage ?? null,
      activeInstanceType: activeInstanceType ?? null,
      alarmScheduledAt,
      configuredImage: this.env.PEAL_SERVER_IMAGE,
      consecutiveLivenessFailures: consecutiveLivenessFailures ?? 0,
      edgeColo,
      healthz,
      instanceType: resolveRuntimeInstanceType(this.env.PEAL_CLOUD_INSTANCE_TYPE),
      preparedImage: container.images[PEAL_SERVER_CONTAINER_KEY] ?? null,
      readyz,
      running: container.running,
      startedAt: startedAt ?? null,
    };

    return jsonResponse(payload);
  }

  private async handleKillRequest(edgeColo: string): Promise<Response> {
    const container = this.getContainer();
    const wasRunning = container.running;
    this.readyConfirmed = false;

    try {
      await container.destroy();
    } catch {
      // Container may already be stopped when kill is invoked.
    }

    return jsonResponse({
      edgeColo,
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

  private async handleDbRttRequest(edgeColo: string): Promise<Response> {
    await this.ensureRunningAndUpToDate(false);
    const container = this.getContainer();
    const isReady = await this.waitForReadyPort(container);

    if (!isReady) {
      return serviceUnavailableResponse();
    }

    const serverEnv = parseContainerEnvironment(readServerContainerEnvJson(this.env));

    try {
      const processHandle = await container.exec(["bun", "-e", DB_RTT_BENCHMARK_SCRIPT], {
        env: serverEnv,
      });
      const output = await processHandle.output();
      const stdout = decodeTruncatedUtf8(output.stdout).trim();
      const stderr = decodeTruncatedUtf8(output.stderr).trim();

      if (output.exitCode !== 0) {
        return jsonResponse(
          {
            edgeColo,
            error: "Database RTT benchmark command exited non-zero.",
            exitCode: output.exitCode,
            ok: false,
            stderr,
          },
          500,
        );
      }

      const maybeMetrics = Schema.decodeOption(DbRttScriptOutputSchema)(stdout);

      if (Option.isNone(maybeMetrics)) {
        return jsonResponse(
          {
            edgeColo,
            error: "Failed to parse database RTT benchmark JSON output.",
            exitCode: output.exitCode,
            ok: false,
            stderr,
          },
          500,
        );
      }

      return jsonResponse({
        ...(maybeMetrics.value.containerColo !== undefined
          ? { containerColo: maybeMetrics.value.containerColo }
          : {}),
        ...(maybeMetrics.value.containerLoc !== undefined
          ? { containerLoc: maybeMetrics.value.containerLoc }
          : {}),
        edgeColo,
        max: maybeMetrics.value.max,
        n: maybeMetrics.value.n,
        p50: maybeMetrics.value.p50,
        p95: maybeMetrics.value.p95,
        p99: maybeMetrics.value.p99,
      });
    } catch (error: unknown) {
      return jsonResponse(
        {
          edgeColo,
          error: error instanceof Error ? error.message : String(error),
          ok: false,
        },
        500,
      );
    }
  }

  async alarm(): Promise<void> {
    const nowMs = this.timing.nowMillis();
    await this.state.storage.setAlarm(nowMs + PRIMARY_KEEPALIVE_ALARM_INTERVAL_MS);

    await this.ensureRunningAndUpToDate(false);
    const container = this.getContainer();

    if (!container.running) {
      await this.ensureRunningAndUpToDate(true);

      return;
    }

    await container.setInactivityTimeout(PRIMARY_INACTIVITY_TIMEOUT_MS);

    const startedAt = await readStoredNumber(this.state.storage, ACTIVE_STARTED_AT_KEY);

    if (startedAt !== undefined && nowMs - startedAt < PRIMARY_BOOT_GRACE_MS) {
      return;
    }

    // Liveness probes target `/healthz` (process-only, no Postgres query) so a brief
    // PlanetScale failover returning `/readyz` 503 never triggers a container restart.
    const probe = await probeContainerHttpPath({
      container,
      path: "/healthz",
      timing: this.timing,
    });

    if (probe.ok) {
      await this.state.storage.put(CONSECUTIVE_LIVENESS_FAILURES_KEY, 0);

      return;
    }

    const previousFailures =
      (await readStoredNumber(this.state.storage, CONSECUTIVE_LIVENESS_FAILURES_KEY)) ?? 0;
    const nextFailures = previousFailures + 1;

    if (nextFailures >= PRIMARY_LIVENESS_FAILURE_THRESHOLD) {
      await this.state.storage.put(CONSECUTIVE_LIVENESS_FAILURES_KEY, 0);
      await this.ensureRunningAndUpToDate(true);

      return;
    }

    await this.state.storage.put(CONSECUTIVE_LIVENESS_FAILURES_KEY, nextFailures);
  }

  private handleInternalRequest(pathname: string, request: Request): Promise<Response> | Response {
    const edgeColo = request.headers.get(EDGE_COLO_HEADER) ?? "unknown";
    const handler = new Map<string, () => Promise<Response>>([
      ["GET /__peal_internal/status", () => this.handleStatusRequest(edgeColo)],
      ["POST /__peal_internal/kill", () => this.handleKillRequest(edgeColo)],
      ["POST /__peal_internal/keepalive", () => this.handleKeepaliveRequest()],
      ["POST /__peal_internal/db-rtt", () => this.handleDbRttRequest(edgeColo)],
    ]).get(`${request.method} ${pathname}`);

    return handler !== undefined ? handler() : notFoundResponse();
  }

  async fetch(request: Request): Promise<Response> {
    const parsedUrl = new URL(request.url);

    if (parsedUrl.hostname === "peal-internal") {
      return this.handleInternalRequest(parsedUrl.pathname, request);
    }

    await this.ensureRunningAndUpToDate(false);
    const container = this.getContainer();
    const isReady = await this.waitForReadyPort(container);

    if (!isReady) {
      return serviceUnavailableResponse();
    }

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

export class PealCloudBackupController {
  private backupInFlight: Promise<BackupRunPayload> | undefined = undefined;
  private readonly state: CloudDurableObjectState;
  private readonly env: CloudWorkerEnv;
  private readonly timing: CloudRuntimeTiming;

  constructor(
    state: CloudDurableObjectState,
    env: CloudWorkerEnv,
    timing: CloudRuntimeTiming = DEFAULT_RUNTIME_TIMING,
  ) {
    this.state = state;
    this.env = env;
    this.timing = timing;
  }

  private getContainer(): CloudContainerHandle {
    const container = this.state.container;

    if (container === undefined) {
      throw new Error("No container is attached to PealCloudBackup.");
    }

    return container;
  }

  private async waitForBackupContainerBoot(container: CloudContainerHandle): Promise<void> {
    for (let attempt = 0; attempt < BACKUP_BOOT_INSPECT_ATTEMPTS; attempt += 1) {
      if (!container.running) {
        return;
      }

      try {
        const info = await container.inspect();

        if (info !== null) {
          return;
        }
      } catch {
        // Ignore transient inspect errors while the container VM finishes booting.
      }

      await this.timing.sleepMillis(BACKUP_BOOT_INSPECT_DELAY_MS);
    }
  }

  private async executeBackupOnce(edgeColo: string): Promise<BackupRunPayload> {
    const startedAt = this.timing.nowMillis();
    const container = this.getContainer();
    const preparedImage = container.images[PEAL_BACKUP_CONTAINER_KEY];

    if (preparedImage === undefined || preparedImage.length === 0) {
      throw new Error(
        `Prepared image "${PEAL_BACKUP_CONTAINER_KEY}" is missing from PealCloudBackup.`,
      );
    }

    const backupEnvironment = parseContainerEnvironment(readBackupContainerEnvJson(this.env));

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
        timing: this.timing,
      });

      await container.setInactivityTimeout(BACKUP_INACTIVITY_TIMEOUT_MS);
      await this.waitForBackupContainerBoot(container);

      // Run `peal-backup once` strictly once (never blindly retry `exec` to avoid duplicate runs).
      const processHandle = await container.exec(["peal-backup", "once"], {
        env: backupEnvironment,
      });
      const output = await processHandle.output();
      const durationMs = Math.max(0, this.timing.nowMillis() - startedAt);

      return {
        durationMs,
        edgeColo,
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

  private async runBackupOnce(edgeColo: string): Promise<BackupRunPayload> {
    if (this.backupInFlight !== undefined) {
      return this.backupInFlight;
    }

    const operation = this.executeBackupOnce(edgeColo).finally(() => {
      this.backupInFlight = undefined;
    });
    this.backupInFlight = operation;

    return operation;
  }

  async fetch(request: Request): Promise<Response> {
    const parsedUrl = new URL(request.url);

    if (
      parsedUrl.hostname === "peal-internal" &&
      parsedUrl.pathname === "/__peal_internal/backup" &&
      request.method === "POST"
    ) {
      const edgeColo = request.headers.get(EDGE_COLO_HEADER) ?? "unknown";

      try {
        const result = await this.runBackupOnce(edgeColo);

        return jsonResponse(result, result.ok ? 200 : 500);
      } catch (error: unknown) {
        return jsonResponse(
          {
            edgeColo,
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

interface OpsRouteTarget {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly target: "backup" | "primary";
}

const OPS_ROUTE_TARGETS: ReadonlyMap<string, OpsRouteTarget> = new Map([
  ["GET /__peal_ops/status", { method: "GET", path: "/__peal_internal/status", target: "primary" }],
  ["POST /__peal_ops/kill", { method: "POST", path: "/__peal_internal/kill", target: "primary" }],
  [
    "POST /__peal_ops/backup",
    { method: "POST", path: "/__peal_internal/backup", target: "backup" },
  ],
  [
    "POST /__peal_ops/db-rtt",
    { method: "POST", path: "/__peal_internal/db-rtt", target: "primary" },
  ],
]);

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

  const route = OPS_ROUTE_TARGETS.get(`${input.request.method} ${input.pathname}`);

  if (route === undefined) {
    return notFoundResponse();
  }

  const edgeColo = extractEdgeColo(input.request);
  const stub = route.target === "backup" ? getBackupStub(input.env) : getPrimaryStub(input.env);

  return stub.fetch(buildInternalRequest({ edgeColo, method: route.method, path: route.path }));
};

export const handleWorkerFetch = async (
  request: Request,
  env: CloudWorkerEnv,
): Promise<Response> => {
  const pathname = new URL(request.url).pathname;

  if (isOpsPath(pathname)) {
    return handleOpsRequest({ env, pathname, request });
  }

  return getPrimaryStub(env).fetch(request);
};

export const handleWorkerScheduled = async (
  controller: CloudScheduledController,
  env: CloudWorkerEnv,
): Promise<void> => {
  if (controller.cron === BACKUP_CRON_EXPRESSION) {
    const response = await getBackupStub(env).fetch(
      buildInternalRequest({
        edgeColo: "cron",
        method: "POST",
        path: "/__peal_internal/backup",
      }),
    );
    const responseBody = await response.text();

    if (!response.ok) {
      throw new Error(`PealCloudBackup cron failed (${String(response.status)}): ${responseBody}`);
    }

    return;
  }

  const response = await getPrimaryStub(env).fetch(
    buildInternalRequest({
      edgeColo: "cron",
      method: "POST",
      path: "/__peal_internal/keepalive",
    }),
  );
  await response.body?.cancel();
};
