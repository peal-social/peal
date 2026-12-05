import { createHash } from "node:crypto";
import type * as DateTime from "effect/DateTime";
import type { AdAudienceUserInput } from "peal-contract/AdsSchemasC1";
import type { ConversionEventInput } from "peal-contract/AdsSchemasC2";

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

/**
 * Server-side hashed customer data for Conversions API events.
 * Network adapters ONLY accept this type — raw PII never leaves Peal unhashed.
 */
export interface HashedConversionUserData {
  readonly emailHash: string | null;
  readonly phoneHash: string | null;
  readonly firstNameHash: string | null;
  readonly lastNameHash: string | null;
  readonly cityHash: string | null;
  readonly stateHash: string | null;
  readonly countryHash: string | null;
  readonly postalCodeHash: string | null;
  readonly externalIdHash: string | null;
  readonly clientIpAddress: string | null;
  readonly clientUserAgent: string | null;
  readonly clickId: string | null;
  readonly browserId: string | null;
}

export interface HashedConversionEvent {
  readonly eventId: string;
  readonly eventName: string;
  readonly eventTime: DateTime.Utc;
  readonly actionSource: string;
  readonly eventSourceUrl: string | null;
  readonly value: number | null;
  readonly currency: string | null;
  readonly orderId: string | null;
  readonly userData: HashedConversionUserData;
  readonly customData: Readonly<Record<string, unknown>> | null;
}

/** Normalizes and SHA-256 hashes all PII fields on a conversion event before forwarding. */
export const hashConversionEvent = (input: ConversionEventInput): HashedConversionEvent => ({
  eventId: input.eventId,
  eventName: input.eventName,
  eventTime: input.eventTime,
  actionSource: input.actionSource ?? "website",
  eventSourceUrl: input.eventSourceUrl ?? null,
  value: input.value ?? null,
  currency: input.currency ?? null,
  orderId: input.orderId ?? null,
  userData: {
    emailHash: hashTextField(input.userData.email, normalizeEmail),
    phoneHash: hashTextField(input.userData.phone, normalizePhone),
    firstNameHash: hashTextField(input.userData.firstName, normalizeName),
    lastNameHash: hashTextField(input.userData.lastName, normalizeName),
    cityHash: hashTextField(input.userData.city, normalizeName),
    stateHash: hashTextField(input.userData.state, normalizeName),
    countryHash: hashTextField(input.userData.country, normalizeCountry),
    postalCodeHash: hashTextField(input.userData.postalCode, normalizePostalCode),
    externalIdHash: hashTextField(input.userData.externalId, (v) => v.trim()),
    clientIpAddress: input.userData.clientIpAddress ?? null,
    clientUserAgent: input.userData.clientUserAgent ?? null,
    clickId: input.userData.clickId ?? null,
    browserId: input.userData.browserId ?? null,
  },
  customData: input.customData ?? null,
});

/**
 * Estimates Event Match Quality (0.0 – 10.0) and actionable hints across a batch
 * of hashed conversion events without inspecting raw PII.
 */
export const computeEventMatchQuality = (
  events: ReadonlyArray<HashedConversionEvent>,
): { readonly score: number; readonly hints: ReadonlyArray<string> } => {
  if (events.length === 0) return { score: 0, hints: ["No new events to score."] };
  let total = 0;
  let missingEmail = 0;
  let missingPhone = 0;
  let missingClickId = 0;
  let missingIpUa = 0;
  for (const e of events) {
    let s = 1.0;
    if (e.userData.emailHash !== null) s += 3.0;
    else missingEmail += 1;
    if (e.userData.phoneHash !== null) s += 2.0;
    else missingPhone += 1;
    if (e.userData.clickId !== null || e.userData.browserId !== null) s += 2.0;
    else missingClickId += 1;
    if (e.userData.clientIpAddress !== null && e.userData.clientUserAgent !== null) s += 1.0;
    else missingIpUa += 1;
    if (e.userData.externalIdHash !== null) s += 0.5;
    if (e.userData.firstNameHash !== null || e.userData.countryHash !== null) s += 0.5;
    total += Math.min(10, s);
  }
  const score = Number((total / events.length).toFixed(1));
  const hints: Array<string> = [];
  if (missingEmail > 0) hints.push("Include email to improve match rate.");
  if (missingPhone > 0) hints.push("Include phone number to strengthen cross-device matching.");
  if (missingClickId > 0)
    hints.push("Forward clickId (fbc/gclid/ttclid) or browserId (fbp) for higher attribution.");
  if (missingIpUa > 0) hints.push("Include clientIpAddress and clientUserAgent for web events.");
  return { score, hints };
};
