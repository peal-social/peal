import { authErrorKey } from "#auth/errors.ts";

// How a signed-out page reads a refused call, from its status and code
// (`AuthError`): what it shows, and where. A call that never got an answer
// has no status.

interface Refused {
  readonly code: string;
  readonly status?: number | undefined;
}

/**
 * `/device`'s refusals: only a 400 that names its code is about the code
 * typed; no session asks to sign in (401), staff acting as someone may not
 * approve (403), a rate limit is a rate limit, anything else a failure to
 * try again.
 */
export const deviceRefusals = [
  "code",
  "impersonating",
  "rateLimited",
  "signedOut",
  "unknown",
] as const;

export type DeviceRefusal = (typeof deviceRefusals)[number];

export const deviceRefusalOf = ({ code, status }: Refused): DeviceRefusal => {
  if (status === 429) {
    return "rateLimited";
  }

  if (status === 401) {
    return "signedOut";
  }

  if (status === 403 && code === "IMPERSONATION_REFUSED") {
    return "impersonating";
  }

  // `DEVICE_FAILED` is the client's own code for an answer that named none.
  return status === 400 && code !== "" && code !== "DEVICE_FAILED" ? "code" : "unknown";
};

/**
 * An invitation's refusals: no session asks to sign in again; a code Peal
 * explains (the plan has no room, a rate limit) says so; any other 4xx is an
 * invitation that doesn't work for this account; anything else a failure.
 * The catalogue key of what to say, or "signedOut".
 */
export const invitationRefusalOf = ({ code, status }: Refused): string => {
  if (status === 401) {
    return "signedOut";
  }

  const key = authErrorKey({ code, status: status ?? 0 });

  if (key !== "UNKNOWN") {
    return `Auth.errors.${key}`;
  }

  return status !== undefined && status >= 400 && status < 500
    ? "InvitationPage.failed"
    : "Auth.errors.UNKNOWN";
};
