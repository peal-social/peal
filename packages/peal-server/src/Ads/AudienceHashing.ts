import { createHash } from "node:crypto";
import type { AdAudienceUserInput } from "peal-contract/AdsSchemasC1";

const sha256Pattern = /^[a-f0-9]{64}$/u;

/**
 * SHA-256 hashes a normalized string, preserving values that are already
 * 64-character lowercase hexadecimal SHA-256 digests without double-hashing.
 */
export const sha256Hex = (normalized: string): string =>
  sha256Pattern.test(normalized)
    ? normalized
    : createHash("sha256").update(normalized, "utf8").digest("hex");

const hashTextField = (
  raw: string | undefined,
  normalize: (v: string) => string,
): string | null => {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (sha256Pattern.test(trimmed)) return trimmed;
  const norm = normalize(trimmed);
  if (norm === "") return null;
  return createHash("sha256").update(norm, "utf8").digest("hex");
};

export const normalizeEmail = (value: string): string => value.trim().toLowerCase();

export const normalizePhone = (value: string): string => value.replace(/[^\d]/gu, "");

export const normalizeName = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/gu, "");

export const normalizePostalCode = (value: string): string =>
  value.trim().toLowerCase().replace(/\s+/gu, "");

export const normalizeCountry = (value: string): string => value.trim().toLowerCase();

/**
 * Server-side hashed representation of a customer record.
 * Network adapters ONLY accept this type — raw PII never crosses into
 * adapters, event history, saga state, or logs.
 */
export interface HashedAudienceUser {
  readonly emailHash: string | null;
  readonly phoneHash: string | null;
  readonly firstNameHash: string | null;
  readonly lastNameHash: string | null;
  readonly cityHash: string | null;
  readonly stateHash: string | null;
  readonly countryHash: string | null;
  readonly postalCodeHash: string | null;
  readonly externalIdHash: string | null;
}

/**
 * Normalizes and SHA-256 hashes every provided PII field on a user record.
 * Returns `null` if the record contains no usable matching identifiers.
 */
export const hashAudienceUser = (input: AdAudienceUserInput): HashedAudienceUser | null => {
  const emailHash = hashTextField(input.email, normalizeEmail);
  const phoneHash = hashTextField(input.phone, normalizePhone);
  const firstNameHash = hashTextField(input.firstName, normalizeName);
  const lastNameHash = hashTextField(input.lastName, normalizeName);
  const cityHash = hashTextField(input.city, normalizeName);
  const stateHash = hashTextField(input.state, normalizeName);
  const countryHash = hashTextField(input.country, normalizeCountry);
  const postalCodeHash = hashTextField(input.postalCode, normalizePostalCode);
  const externalIdHash = hashTextField(input.externalId, (v) => v.trim());

  if (
    emailHash === null &&
    phoneHash === null &&
    firstNameHash === null &&
    lastNameHash === null &&
    cityHash === null &&
    stateHash === null &&
    countryHash === null &&
    postalCodeHash === null &&
    externalIdHash === null
  ) {
    return null;
  }

  return {
    emailHash,
    phoneHash,
    firstNameHash,
    lastNameHash,
    cityHash,
    stateHash,
    countryHash,
    postalCodeHash,
    externalIdHash,
  };
};

/**
 * Hashes a batch of user records server-side, dropping records with zero valid identifiers
 * and reporting the invalid count without retaining or returning any raw PII.
 */
export const hashAudienceUsers = (
  users: ReadonlyArray<AdAudienceUserInput>,
): {
  readonly hashed: ReadonlyArray<HashedAudienceUser>;
  readonly invalidCount: number;
} => {
  const hashed: Array<HashedAudienceUser> = [];
  let invalidCount = 0;
  for (const user of users) {
    const out = hashAudienceUser(user);
    if (out === null) {
      invalidCount += 1;
    } else {
      hashed.push(out);
    }
  }
  return { hashed, invalidCount };
};
