export const PEAL_CLOUD_PRIMARY_OBJECT_NAME = "peal-primary";
export const PEAL_CLOUD_BACKUP_OBJECT_NAME = "peal-backup";
export const PEAL_CLOUD_JURISDICTION = "eu" as const;
export const PEAL_CLOUD_LOCATION_HINT = "weur" as const;
export const PEAL_SERVER_CONTAINER_KEY = "PealServerContainer";
export const PEAL_BACKUP_CONTAINER_KEY = "PealBackupContainer";
export const PEAL_SERVER_PORT = 3001;
export const PRIMARY_INACTIVITY_TIMEOUT_MS = 21_600_000;
export const PRIMARY_KEEPALIVE_ALARM_INTERVAL_MS = 60_000;
export const PRIMARY_ROLLOUT_GRACE_TIMEOUT_MS = 15_000;
export const PRIMARY_PORT_READY_ATTEMPTS = 60;
export const PRIMARY_PORT_READY_DELAY_MS = 400;
export const BACKUP_INACTIVITY_TIMEOUT_MS = 900_000;
export const BACKUP_EXEC_READY_ATTEMPTS = 30;
export const BACKUP_EXEC_READY_DELAY_MS = 500;
export const BACKUP_INSTANCE_TYPE = "basic" as const;
export const KEEPALIVE_CRON_EXPRESSION = "*/5 * * * *";
export const BACKUP_CRON_EXPRESSION = "0 */6 * * *";

export const ALLOWED_APP_INSTANCE_TYPES = [
  "standard-1",
  "standard-2",
  "standard-3",
  "standard-4",
] as const;

export type AppContainerInstanceType = (typeof ALLOWED_APP_INSTANCE_TYPES)[number];

export const DEFAULT_APP_INSTANCE_TYPE: AppContainerInstanceType = "standard-1";

const ALLOWED_APP_INSTANCE_TYPE_SET: ReadonlySet<string> = new Set(ALLOWED_APP_INSTANCE_TYPES);

export const isAllowedAppInstanceType = (value: string): value is AppContainerInstanceType =>
  ALLOWED_APP_INSTANCE_TYPE_SET.has(value);

/**
 * Compares two tokens in constant time by hashing both to fixed-length SHA-256
 * digests and XOR-folding every byte so neither value nor length leaks via timing.
 */
export const constantTimeTokenEquals = async (input: {
  readonly expected: string;
  readonly provided: string;
}): Promise<boolean> => {
  if (input.expected.length === 0 || input.provided.length === 0) {
    return false;
  }

  const encoder = new TextEncoder();
  const [expectedHash, providedHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(input.expected)),
    crypto.subtle.digest("SHA-256", encoder.encode(input.provided)),
  ]);
  const expectedBytes = new Uint8Array(expectedHash);
  const providedBytes = new Uint8Array(providedHash);

  let difference = 0;

  for (let index = 0; index < expectedBytes.length; index += 1) {
    difference |= (expectedBytes[index] ?? 0) ^ (providedBytes[index] ?? 0);
  }

  return difference === 0;
};
