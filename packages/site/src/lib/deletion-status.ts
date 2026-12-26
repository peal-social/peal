import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const DEFAULT_DELETION_STATUS_API_BASE = "https://api.peal.social";

export const STAGING_DELETION_STATUS_API_BASE =
  "https://staging-api.peal.social";

type DeletionProvider = "facebook" | "threads";

type DeletionLookupResult =
  | {
      readonly accountsDisconnected: number;
      readonly completedAt: string | null;
      readonly confirmationCode: string;
      readonly kind: "completed";
      readonly provider: DeletionProvider;
      readonly receivedAt: string;
    }
  | {
      readonly accountsDisconnected: number;
      readonly confirmationCode: string;
      readonly kind: "pending_purge";
      readonly provider: DeletionProvider;
      readonly receivedAt: string;
    }
  | {
      readonly confirmationCode: string;
      readonly kind: "not_found";
    }
  | {
      readonly confirmationCode: string;
      readonly kind: "error";
    };

interface DeletionStatusCopy {
  readonly body: string;
  readonly followUp: string;
  readonly heading: string;
  readonly timestamps: string | null;
}

export type DeletionStatusFetch = (
  url: string,
  init?: RequestInit
) => Promise<Response>;

const DeletionProviderSchema = Schema.Literals(["facebook", "threads"]);

const DeletionFoundJsonSchema = Schema.Struct({
  accounts_disconnected: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  completed_at: Schema.NullOr(Schema.String),
  confirmation_code: Schema.NonEmptyString,
  ok: Schema.Literal(true),
  provider: DeletionProviderSchema,
  received_at: Schema.NonEmptyString,
  status: Schema.Literals(["completed", "pending_purge"]),
});

const DeletionNotFoundJsonSchema = Schema.Struct({
  confirmation_code: Schema.optional(Schema.String),
  ok: Schema.Literal(false),
  status: Schema.Literal("not_found"),
});

const DeletionStatusResponseJson = Schema.fromJsonString(
  Schema.Union([DeletionFoundJsonSchema, DeletionNotFoundJsonSchema])
);

const decodeDeletionStatusJson = Schema.decodeOption(
  DeletionStatusResponseJson
);

const stripTrailingSlashes = (value: string): string => {
  let end = value.length;

  while (end > 0 && value.codePointAt(end - 1) === 47) {
    end -= 1;
  }

  return value.slice(0, end);
};

export const resolveDeletionStatusApiBase = (
  configuredBase: string | null | undefined,
  hostname: string
): string => {
  if (hostname === "staging.peal.social") {
    return STAGING_DELETION_STATUS_API_BASE;
  }

  const trimmed = configuredBase?.trim() ?? "";

  if (trimmed.length > 0) {
    return stripTrailingSlashes(trimmed);
  }

  return DEFAULT_DELETION_STATUS_API_BASE;
};

const padTwo = (value: number): string => String(value).padStart(2, "0");

/** Formats an ISO-8601 timestamp in UTC without locale-dependent ICU output. */
export const formatUtcTimestamp = (iso: string): string | null => {
  const parsed = new Date(iso);

  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  const year = parsed.getUTCFullYear();
  const month = padTwo(parsed.getUTCMonth() + 1);
  const day = padTwo(parsed.getUTCDate());
  const hour = padTwo(parsed.getUTCHours());
  const minute = padTwo(parsed.getUTCMinutes());

  return `${String(year)}-${month}-${day} ${hour}:${minute} UTC`;
};

const parseDeletionStatusJson = (
  rawJson: string,
  fallbackCode: string
): DeletionLookupResult => {
  const decoded = decodeDeletionStatusJson(rawJson);

  if (Option.isNone(decoded)) {
    return { confirmationCode: fallbackCode, kind: "error" };
  }

  const payload = decoded.value;

  if (payload.status === "not_found") {
    const code =
      payload.confirmation_code !== undefined &&
      payload.confirmation_code.length > 0
        ? payload.confirmation_code
        : fallbackCode;

    return { confirmationCode: code, kind: "not_found" };
  }

  if (payload.status === "completed") {
    return {
      accountsDisconnected: payload.accounts_disconnected,
      completedAt: payload.completed_at,
      confirmationCode: payload.confirmation_code,
      kind: "completed",
      provider: payload.provider,
      receivedAt: payload.received_at,
    };
  }

  return {
    accountsDisconnected: payload.accounts_disconnected,
    confirmationCode: payload.confirmation_code,
    kind: "pending_purge",
    provider: payload.provider,
    receivedAt: payload.received_at,
  };
};

const defaultFetch: DeletionStatusFetch = async (url, init) =>
  await fetch(url, init);

export const fetchDeletionStatus = async (input: {
  readonly apiBase: string;
  readonly code: string;
  readonly fetchImpl?: DeletionStatusFetch;
  readonly signal?: AbortSignal;
}): Promise<DeletionLookupResult> => {
  const fetchFn = input.fetchImpl ?? defaultFetch;

  const endpoint = `${stripTrailingSlashes(input.apiBase)}/api/data-deletion/status?code=${encodeURIComponent(input.code)}`;

  const requestInit: RequestInit = {
    headers: { accept: "application/json" },
  };

  if (input.signal !== undefined) {
    requestInit.signal = input.signal;
  }

  try {
    const response = await fetchFn(endpoint, requestInit);

    if (response.status === 404) {
      return { confirmationCode: input.code, kind: "not_found" };
    }

    if (!response.ok) {
      return { confirmationCode: input.code, kind: "error" };
    }

    const rawText = await response.text();

    return parseDeletionStatusJson(rawText, input.code);
  } catch {
    return { confirmationCode: input.code, kind: "error" };
  }
};

const providerDisplayName = (provider: DeletionProvider): string =>
  provider === "threads" ? "Threads" : "Meta";

const formatAccountCount = (
  count: number,
  provider: DeletionProvider
): string => {
  const label = providerDisplayName(provider);
  const noun = count === 1 ? "account" : "accounts";

  return `${String(count)} ${label} ${noun}`;
};

const WORKSPACE_FOLLOW_UP =
  "To remove saved posts in a Peal workspace, delete the workspace in Settings or email privacy@peal.social with this confirmation code.";

const formatCompletedTimestamps = (
  received: string | null,
  completed: string | null
): string | null => {
  if (received !== null && completed !== null) {
    return `Received ${received}. Completed ${completed}.`;
  }

  if (completed !== null) {
    return `Completed ${completed}.`;
  }

  return received === null ? null : `Received ${received}.`;
};

const describeCompletedStatus = (
  result: Extract<DeletionLookupResult, { readonly kind: "completed" }>
): DeletionStatusCopy => {
  const received = formatUtcTimestamp(result.receivedAt);

  const completed =
    result.completedAt === null ? null : formatUtcTimestamp(result.completedAt);

  if (result.accountsDisconnected === 0) {
    if (received !== null && completed !== null && received !== completed) {
      return {
        body: `No active ${providerDisplayName(result.provider)} accounts were connected when this request arrived, and the retention sweep confirmed no remaining synced analytics or campaign metrics.`,
        followUp: WORKSPACE_FOLLOW_UP,
        heading: "Deletion complete",
        timestamps: formatCompletedTimestamps(received, completed),
      };
    }

    const when = completed ?? received;

    return {
      body: `No connected ${providerDisplayName(result.provider)} accounts or stored OAuth credentials were active in Peal for this request.`,
      followUp: WORKSPACE_FOLLOW_UP,
      heading: "Deletion complete",
      timestamps: when === null ? null : `Received and completed ${when}.`,
    };
  }

  return {
    body: `Peal disconnected ${formatAccountCount(result.accountsDisconnected, result.provider)}, deleted the stored OAuth credentials, and purged synced organic post analytics and ad campaign metrics.`,
    followUp: WORKSPACE_FOLLOW_UP,
    heading: "Deletion complete",
    timestamps: formatCompletedTimestamps(received, completed),
  };
};

const describePendingStatus = (
  result: Extract<DeletionLookupResult, { readonly kind: "pending_purge" }>
): DeletionStatusCopy => {
  const received = formatUtcTimestamp(result.receivedAt);

  if (result.accountsDisconnected === 0) {
    return {
      body: `No active ${providerDisplayName(result.provider)} accounts were connected when this request arrived. Peal is confirming that any previously disconnected organic analytics or ad campaign metrics are purged within one hour.`,
      followUp: `Refresh this page later to confirm completion. ${WORKSPACE_FOLLOW_UP}`,
      heading: "Deletion in progress",
      timestamps: received === null ? null : `Received ${received}.`,
    };
  }

  return {
    body: `Peal has disconnected ${formatAccountCount(result.accountsDisconnected, result.provider)} and deleted the stored OAuth credentials. Synced organic post analytics and ad campaign metrics for those accounts purge within one hour.`,
    followUp: `Refresh this page later to confirm completion. ${WORKSPACE_FOLLOW_UP}`,
    heading: "Deletion in progress",
    timestamps: received === null ? null : `Received ${received}.`,
  };
};

const NOT_FOUND_COPY: DeletionStatusCopy = {
  body: "No Meta or Threads data deletion request on Peal Cloud matches this confirmation code. Check that the code was copied in full from your Meta or Threads settings.",
  followUp:
    "If you use a self-hosted Peal instance, check that instance directly. For a manual deletion request, email privacy@peal.social.",
  heading: "Confirmation code not found",
  timestamps: null,
};

const UNAVAILABLE_COPY: DeletionStatusCopy = {
  body: "Peal could not verify this confirmation code right now. Refresh the page to try again, or email privacy@peal.social with this code.",
  followUp: "",
  heading: "Status check unavailable",
  timestamps: null,
};

export const describeDeletionStatus = (
  result: DeletionLookupResult
): DeletionStatusCopy => {
  if (result.kind === "completed") {
    return describeCompletedStatus(result);
  }

  if (result.kind === "pending_purge") {
    return describePendingStatus(result);
  }

  return result.kind === "not_found" ? NOT_FOUND_COPY : UNAVAILABLE_COPY;
};
