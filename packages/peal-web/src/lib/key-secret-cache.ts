import type * as Redacted from "effect/Redacted";

/**
 * In-memory-only session cache of API key secrets issued during the current browser session.
 * Never persisted to localStorage or IndexedDB; cleared on reload or sign-out.
 */
const issuedSecrets = new Map<string, Redacted.Redacted<string>>();

const cacheKeyOf = (workspaceId: string, start: string): string => `${workspaceId}:${start}`;

export const rememberIssuedKeySecret = (
  workspaceId: string,
  start: string,
  secret: Redacted.Redacted<string>,
): void => {
  issuedSecrets.set(cacheKeyOf(workspaceId, start), secret);
};

export const getIssuedKeySecret = (
  workspaceId: string,
  start: string,
): Redacted.Redacted<string> | null => issuedSecrets.get(cacheKeyOf(workspaceId, start)) ?? null;

export const clearIssuedKeySecrets = (): void => {
  issuedSecrets.clear();
};
