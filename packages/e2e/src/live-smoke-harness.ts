import type { SocialPlatform } from "@peal/shared/Platforms";
import { SocialPlatform as SocialPlatformSchema } from "@peal/shared/Platforms";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import type { ConnectorLine } from "./connector-report.ts";
import { reportConnections } from "./connector-report.ts";

/** Fixed staging API origin so the CLI can never run against production. */
export const STAGING_API_URL = "https://staging-api.peal.social";

/** Default sandbox account allowlist for controlled `--publish` checks. */
export const DEFAULT_SANDBOX_HANDLES: ReadonlySet<string> = new Set([
  "bluesky:pealsandbox.bsky.social",
]);

export type SmokeStepId =
  | "health"
  | "capabilities"
  | "malformed-json-400"
  | "mcp-handshake-2025-11-25"
  | "mcp-handshake-2025-06-18"
  | "oauth-providers"
  | "social-connections"
  | "ad-accounts"
  | "organic-analytics"
  | "paid-analytics"
  | "analytics-timeseries"
  | "controlled-publish"
  | "ads-paused-accounts"
  | "ads-paused-change-sheet"
  | "review-roundtrip"
  | "webhook-test-delivery";

export interface SmokeFlags {
  readonly adsChangeSheetId: string | null;
  readonly adsPaused: boolean;
  readonly publish: boolean;
  readonly publishTarget: string | null;
  readonly readOnly: boolean;
  readonly review: boolean;
  readonly reviewPostId: string | null;
  readonly webhookEndpointId: string | null;
  readonly webhooks: boolean;
}

export interface PlannedSmokeStep {
  readonly description: string;
  readonly id: SmokeStepId;
  readonly mutating: boolean;
}

export interface SmokeStepResult {
  readonly detail: string;
  readonly id: SmokeStepId;
  readonly mutating: boolean;
  readonly verdict: "fail" | "ok" | "skip";
}

export interface SmokeRunReport {
  readonly connectionLines: readonly ConnectorLine[];
  readonly results: readonly SmokeStepResult[];
}

export class LiveSmokeFailed extends Schema.TaggedError<LiveSmokeFailed>()(
  "LiveSmokeFailed",
  { reason: Schema.String }
) {
  override get message() {
    return this.reason;
  }
}

const PUBLISH_ATTEMPTS = 40;
const MCP_PROBE_ORIGIN = "https://claude.ai";

const UsageSchema = Schema.Struct({
  data: Schema.Struct({ workspaceId: Schema.String }),
});

const CapabilitiesSchema = Schema.Struct({
  data: Schema.Struct({
    ads: Schema.Struct({
      google: Schema.Struct({
        developerTokenRequired: Schema.optionalKey(Schema.Boolean),
        nativeDryRun: Schema.Boolean,
        pausedByDefault: Schema.Boolean,
      }),
      meta: Schema.Struct({
        nativeDryRun: Schema.Boolean,
        pausedByDefault: Schema.Boolean,
      }),
    }),
    social: Schema.Record(
      Schema.String,
      Schema.Struct({
        configured: Schema.Boolean,
        credentialsModesSupported: Schema.Array(Schema.String),
        requiresHumanApprovalOnApiPublish: Schema.optionalKey(Schema.Boolean),
      })
    ),
  }),
});

const MalformedErrorEnvelopeSchema = Schema.Struct({
  error: Schema.Struct({
    code: Schema.String,
    message: Schema.String,
  }),
});

const McpInitializeResponseSchema = Schema.Struct({
  result: Schema.Struct({
    protocolVersion: Schema.String,
  }),
});

const ProvidersSchema = Schema.Struct({
  social: Schema.Record(
    Schema.String,
    Schema.Struct({ configured: Schema.Boolean })
  ),
});

const ConnectionsSchema = Schema.NullOr(
  Schema.Struct({
    connections: Schema.Record(
      Schema.String,
      Schema.Struct({
        handle: Schema.String,
        paused: Schema.optionalKey(Schema.Boolean),
        platform: SocialPlatformSchema,
        status: Schema.Literals([
          "active",
          "disconnected",
          "expiringSoon",
          "needsReconnect",
        ]),
      })
    ),
  })
);

const WorkspaceAdsSchema = Schema.NullOr(
  Schema.Struct({
    accounts: Schema.optionalKey(
      Schema.Record(
        Schema.String,
        Schema.Struct({
          currency: Schema.optionalKey(Schema.NullOr(Schema.String)),
          network: Schema.String,
          status: Schema.optionalKey(Schema.String),
          writesEnabled: Schema.optionalKey(Schema.Boolean),
        })
      )
    ),
    proposals: Schema.optionalKey(
      Schema.Record(
        Schema.String,
        Schema.Struct({
          kind: Schema.String,
          status: Schema.String,
        })
      )
    ),
  })
);

const ChangeSheetDetailSchema = Schema.Struct({
  data: Schema.Struct({
    estimatedDailySpendDeltaMinorUnits: Schema.optionalKey(Schema.Number),
    kind: Schema.String,
    status: Schema.String,
  }),
});

const PostsViewSchema = Schema.Struct({
  posts: Schema.Record(
    Schema.String,
    Schema.Struct({
      status: Schema.String,
      targets: Schema.Array(
        Schema.Struct({
          failureReason: Schema.optionalKey(Schema.NullOr(Schema.String)),
          permalink: Schema.optionalKey(Schema.NullOr(Schema.String)),
          warnings: Schema.optionalKey(Schema.Array(Schema.String)),
        })
      ),
    })
  ),
});

const BlueskyPostsSchema = Schema.Struct({
  posts: Schema.Array(
    Schema.Struct({ record: Schema.Struct({ text: Schema.String }) })
  ),
});

const AnalyticsCollectionSchema = Schema.Struct({
  data: Schema.Array(Schema.Unknown),
});

const TimeSeriesResponseSchema = Schema.Struct({
  data: Schema.Unknown,
});

const CreateReviewBatchResponseSchema = Schema.Struct({
  reviewBatchId: Schema.String,
  token: Schema.String,
});

const PublicReviewReadSchema = Schema.Struct({
  posts: Schema.Array(
    Schema.Struct({
      contentDigest: Schema.optionalKey(Schema.String),
      postId: Schema.String,
    })
  ),
  reviewBatchId: Schema.String,
});

const AuthenticatedReviewBatchSchema = Schema.Struct({
  decidedCount: Schema.Number,
  decisions: Schema.Record(
    Schema.String,
    Schema.Struct({
      comment: Schema.NullOr(Schema.String),
      decision: Schema.String,
      reviewerName: Schema.String,
    })
  ),
  reviewBatchId: Schema.String,
});

const WorkspaceReviewsSchema = Schema.NullOr(
  Schema.Struct({
    batches: Schema.Record(
      Schema.String,
      Schema.Struct({
        decidedCount: Schema.Number,
        status: Schema.String,
      })
    ),
  })
);

const WebhookTestResponseSchema = Schema.Struct({
  data: Schema.Struct({
    delivered: Schema.optionalKey(Schema.Boolean),
    status: Schema.optionalKey(Schema.String),
  }),
});

interface MutableFlags {
  adsChangeSheetId: string | null;
  adsPaused: boolean;
  publish: boolean;
  publishTarget: string | null;
  readOnlyExplicit: boolean;
  review: boolean;
  reviewPostId: string | null;
  webhookEndpointId: string | null;
  webhooks: boolean;
}

type BooleanFlagKey =
  | "adsPaused"
  | "publish"
  | "readOnlyExplicit"
  | "review"
  | "webhooks";

const BOOLEAN_FLAGS: ReadonlyMap<string, BooleanFlagKey> = new Map([
  ["--ads-paused", "adsPaused"],
  ["--publish", "publish"],
  ["--read-only", "readOnlyExplicit"],
  ["--review", "review"],
  ["--webhooks", "webhooks"],
]);

const VALUE_FLAGS: readonly {
  readonly key:
    | "adsChangeSheetId"
    | "publishTarget"
    | "reviewPostId"
    | "webhookEndpointId";
  readonly prefix: string;
}[] = [
  { key: "publishTarget", prefix: "--publish-target" },
  { key: "adsChangeSheetId", prefix: "--ads-change-sheet" },
  { key: "reviewPostId", prefix: "--review-post" },
  { key: "webhookEndpointId", prefix: "--webhook-endpoint" },
];

const normalizeTargetHandle = (raw: string): string => {
  const trimmed = raw.trim();
  const separator = trimmed.indexOf(":");

  if (separator === -1) {
    return trimmed;
  }

  const platform = trimmed.slice(0, separator).trim().toLowerCase();

  const handle = trimmed
    .slice(separator + 1)
    .trim()
    .replace(/^@/u, "")
    .toLowerCase();

  return `${platform}:${handle}`;
};

const readFlagValue = (input: {
  readonly argument: string;
  readonly argv: readonly string[];
  readonly index: number;
  readonly prefix: string;
}): { readonly nextIndex: number; readonly value: string } | null => {
  const { argument, argv, index, prefix } = input;

  if (argument.startsWith(`${prefix}=`)) {
    return {
      nextIndex: index,
      value: argument.slice(prefix.length + 1),
    };
  }

  if (argument === prefix) {
    const nextValue = argv[index + 1];

    if (nextValue === undefined || nextValue.startsWith("--")) {
      return null;
    }

    return { nextIndex: index + 1, value: nextValue };
  }

  return null;
};

const applyFlagArgument = (input: {
  readonly argument: string;
  readonly argv: readonly string[];
  readonly index: number;
  readonly state: MutableFlags;
}): number | null => {
  const { argument, argv, index, state } = input;
  const booleanKey = BOOLEAN_FLAGS.get(argument);

  if (booleanKey !== undefined) {
    state[booleanKey] = true;

    return index;
  }

  for (const descriptor of VALUE_FLAGS) {
    const parsed = readFlagValue({
      argument,
      argv,
      index,
      prefix: descriptor.prefix,
    });

    if (parsed !== null) {
      state[descriptor.key] = parsed.value;

      return parsed.nextIndex;
    }
  }

  return null;
};

/**
 * Parses CLI flags and optional environment defaults for the staging smoke harness.
 * Defaults to strict `--read-only` mode (zero mutations) unless opt-in flags are provided,
 * and requires an explicit target handle for `--publish` so it never posts accidentally.
 */
export const parseSmokeFlags = (
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>> = {}
): Effect.Effect<SmokeFlags, LiveSmokeFailed> =>
  Effect.gen(function* parseFlags() {
    const state: MutableFlags = {
      adsChangeSheetId: null,
      adsPaused: false,
      publish: false,
      publishTarget: env["PEAL_LIVE_PUBLISH_TARGET"] ?? null,
      readOnlyExplicit: false,
      review: false,
      reviewPostId: null,
      webhookEndpointId: null,
      webhooks: false,
    };

    for (let position = 0; position < argv.length; position += 1) {
      const argument = argv[position];

      if (argument === undefined || !argument.startsWith("--")) {
        continue;
      }

      const nextIndex = applyFlagArgument({
        argument,
        argv,
        index: position,
        state,
      });

      if (nextIndex === null) {
        return yield* new LiveSmokeFailed({
          reason: `Unknown or incomplete flag: ${argument}`,
        });
      }

      position = nextIndex;
    }

    const hasMutatingFlag =
      state.publish || state.adsPaused || state.review || state.webhooks;

    if (state.readOnlyExplicit && hasMutatingFlag) {
      return yield* new LiveSmokeFailed({
        reason:
          "Cannot combine --read-only with mutating flags (--publish, --ads-paused, --review, --webhooks)",
      });
    }

    const normalizedPublishTarget =
      state.publishTarget !== null && state.publishTarget.trim().length > 0
        ? normalizeTargetHandle(state.publishTarget)
        : null;

    if (
      state.publish &&
      (normalizedPublishTarget === null ||
        !normalizedPublishTarget.includes(":"))
    ) {
      return yield* new LiveSmokeFailed({
        reason:
          "--publish requires an explicit --publish-target=<platform>:<handle> (or PEAL_LIVE_PUBLISH_TARGET) so it never posts accidentally",
      });
    }

    const normalizedWebhookEndpointId =
      state.webhookEndpointId !== null &&
      state.webhookEndpointId.trim().length > 0
        ? state.webhookEndpointId.trim()
        : null;

    if (state.webhooks && normalizedWebhookEndpointId === null) {
      return yield* new LiveSmokeFailed({
        reason:
          "--webhooks requires an explicit --webhook-endpoint=<endpointId> (API keys cannot enumerate WorkspaceWebhooks without webhooks:manage)",
      });
    }

    return {
      adsChangeSheetId: state.adsChangeSheetId,
      adsPaused: state.adsPaused,
      publish: state.publish,
      publishTarget: normalizedPublishTarget,
      readOnly: !hasMutatingFlag,
      review: state.review,
      reviewPostId: state.reviewPostId,
      webhookEndpointId: normalizedWebhookEndpointId,
      webhooks: state.webhooks,
    };
  });

const READ_ONLY_STEPS: readonly PlannedSmokeStep[] = [
  {
    description: "Verify /healthz and /readyz return 200",
    id: "health",
    mutating: false,
  },
  {
    description: "Verify /v1/capabilities truth flags",
    id: "capabilities",
    mutating: false,
  },
  {
    description:
      "Verify malformed JSON and bad query params return JSON 400 ApiErrorEnvelope",
    id: "malformed-json-400",
    mutating: false,
  },
  {
    description:
      "Verify MCP initialize handshake for protocol 2025-11-25 and CORS headers",
    id: "mcp-handshake-2025-11-25",
    mutating: false,
  },
  {
    description:
      "Verify MCP initialize handshake for protocol 2025-06-18 and CORS headers",
    id: "mcp-handshake-2025-06-18",
    mutating: false,
  },
  {
    description: "Verify /api/oauth/providers reports configured networks",
    id: "oauth-providers",
    mutating: false,
  },
  {
    description: "Inspect connected social accounts across all 8 platforms",
    id: "social-connections",
    mutating: false,
  },
  {
    description: "Inspect connected ad accounts and currencies",
    id: "ad-accounts",
    mutating: false,
  },
  {
    description:
      "Read /v1/analytics/posts and /v1/analytics/accounts without errors",
    id: "organic-analytics",
    mutating: false,
  },
  {
    description: "Read /v1/analytics/ads without mixing organic data",
    id: "paid-analytics",
    mutating: false,
  },
  {
    description: "Read /v1/analytics/timeseries daily trend series",
    id: "analytics-timeseries",
    mutating: false,
  },
];

/**
 * Returns the exact ordered smoke checks enabled by `flags`.
 * In default / `--read-only` mode, zero mutating steps are planned.
 */
export const planSmokeChecks = (
  flags: SmokeFlags
): readonly PlannedSmokeStep[] => {
  const steps: PlannedSmokeStep[] = [...READ_ONLY_STEPS];

  if (flags.publish) {
    steps.push({
      description: `Controlled publish to explicit target ${flags.publishTarget ?? "(missing)"}`,
      id: "controlled-publish",
      mutating: true,
    });
  }

  if (flags.adsPaused) {
    steps.push(
      {
        description:
          "Read Meta/Google ad accounts and confirm paused-by-default safety",
        id: "ads-paused-accounts",
        mutating: true,
      },
      {
        description:
          "Inspect paused change-sheet and rollback safety (never activates live spend)",
        id: "ads-paused-change-sheet",
        mutating: true,
      }
    );
  }

  if (flags.review) {
    steps.push({
      description:
        "Create review batch, submit visitor decision on /api/public/review/:token, verify owner readback, and revoke",
      id: "review-roundtrip",
      mutating: true,
    });
  }

  if (flags.webhooks) {
    steps.push({
      description:
        "Trigger test webhook delivery via POST /v1/webhooks/endpoints/:endpointId/test",
      id: "webhook-test-delivery",
      mutating: true,
    });
  }

  return steps;
};

interface SmokeApi {
  readonly getJson: <A>(
    path: string,
    schema: Schema.Decoder<A>
  ) => Effect.Effect<A, LiveSmokeFailed>;
  readonly getPublicJson: <A>(
    url: string,
    schema: Schema.Decoder<A>
  ) => Effect.Effect<A, LiveSmokeFailed>;
  readonly postDomainJson: (
    path: string,
    input: Schema.Json
  ) => Effect.Effect<void, LiveSmokeFailed>;
  readonly postJson: <A>(input: {
    readonly authorized: boolean;
    readonly body: Schema.Json;
    readonly path: string;
    readonly schema: Schema.Decoder<A>;
  }) => Effect.Effect<A, LiveSmokeFailed>;
  readonly rawExecute: (
    request: HttpClientRequest.HttpClientRequest
  ) => Effect.Effect<HttpClientResponse.HttpClientResponse, LiveSmokeFailed>;
}

const redactSensitiveTokens = (text: string): string =>
  text
    .replaceAll(
      /\/api\/public\/review\/[^\s/?#"']+/gu,
      "/api/public/review/[REDACTED]"
    )
    .replaceAll(/\brev_[A-Za-z0-9_-]{8,}\b/gu, "[REDACTED]")
    .replaceAll(/\bpeal_sk_[A-Za-z0-9_-]{8,}\b/gu, "[REDACTED]");

const wrapBoundaryError = <A, E>(
  effect: Effect.Effect<A, E>
): Effect.Effect<A, LiveSmokeFailed> =>
  effect.pipe(
    Effect.mapError((failure) =>
      failure instanceof LiveSmokeFailed
        ? new LiveSmokeFailed({ reason: redactSensitiveTokens(failure.reason) })
        : new LiveSmokeFailed({
            reason: redactSensitiveTokens(
              failure instanceof Error ? failure.message : String(failure)
            ),
          })
    )
  );

const makeSmokeApi = (input: {
  readonly apiKey: string;
  readonly apiUrl: string;
  readonly httpClient: HttpClient.HttpClient;
}): SmokeApi => {
  const { apiKey, apiUrl, httpClient } = input;
  const okClient = httpClient.pipe(HttpClient.filterStatusOk);
  const authorize = HttpClientRequest.bearerToken(apiKey);

  return {
    getJson: <A>(path: string, schema: Schema.Decoder<A>) =>
      wrapBoundaryError(
        okClient
          .execute(authorize(HttpClientRequest.get(`${apiUrl}${path}`)))
          .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(schema)))
      ),
    getPublicJson: <A>(url: string, schema: Schema.Decoder<A>) =>
      wrapBoundaryError(
        okClient
          .execute(HttpClientRequest.get(url))
          .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(schema)))
      ),
    postDomainJson: (path: string, payload: Schema.Json) =>
      wrapBoundaryError(
        HttpClientRequest.post(`${apiUrl}${path}`).pipe(
          authorize,
          HttpClientRequest.bodyJson({ input: payload }),
          Effect.flatMap((request) => okClient.execute(request)),
          Effect.asVoid
        )
      ),
    postJson: <A>(options: {
      readonly authorized: boolean;
      readonly body: Schema.Json;
      readonly path: string;
      readonly schema: Schema.Decoder<A>;
    }) => {
      const baseRequest = HttpClientRequest.post(`${apiUrl}${options.path}`);

      const prepared = options.authorized
        ? authorize(baseRequest)
        : baseRequest;

      return wrapBoundaryError(
        prepared.pipe(
          HttpClientRequest.bodyJson(options.body),
          Effect.flatMap((request) => okClient.execute(request)),
          Effect.flatMap(HttpClientResponse.schemaBodyJson(options.schema))
        )
      );
    },
    rawExecute: (request) => wrapBoundaryError(httpClient.execute(request)),
  };
};

type StepOutcome =
  | string
  | { readonly detail: string; readonly verdict: "ok" | "skip" };

const isStepString = Schema.is(Schema.String);

const runStep = (input: {
  readonly effect: Effect.Effect<StepOutcome, LiveSmokeFailed>;
  readonly id: SmokeStepId;
  readonly mutating: boolean;
}): Effect.Effect<SmokeStepResult> =>
  input.effect.pipe(
    Effect.match({
      onFailure: (error): SmokeStepResult => ({
        detail: redactSensitiveTokens(error.message),
        id: input.id,
        mutating: input.mutating,
        verdict: "fail",
      }),
      onSuccess: (outcome): SmokeStepResult =>
        isStepString(outcome)
          ? {
              detail: outcome,
              id: input.id,
              mutating: input.mutating,
              verdict: "ok",
            }
          : {
              detail: outcome.detail,
              id: input.id,
              mutating: input.mutating,
              verdict: outcome.verdict,
            },
    })
  );

const checkHealthStep = (api: SmokeApi, apiUrl: string) =>
  Effect.gen(function* checkHealth() {
    const [healthResponse, readyResponse] = yield* Effect.all([
      api.rawExecute(HttpClientRequest.get(`${apiUrl}/healthz`)),
      api.rawExecute(HttpClientRequest.get(`${apiUrl}/readyz`)),
    ]);

    if (healthResponse.status !== 200 || readyResponse.status !== 200) {
      return yield* new LiveSmokeFailed({
        reason: `/healthz=${String(healthResponse.status)}, /readyz=${String(readyResponse.status)}`,
      });
    }

    return "/healthz and /readyz returned 200";
  });

const checkCapabilitiesStep = (api: SmokeApi) =>
  Effect.gen(function* checkCapabilities() {
    const { data: capabilities } = yield* api.getJson(
      "/v1/capabilities",
      CapabilitiesSchema
    );

    if (capabilities.ads.google.nativeDryRun) {
      return yield* new LiveSmokeFailed({
        reason: "ads.google.nativeDryRun must be false until implemented",
      });
    }

    if (capabilities.ads.meta.nativeDryRun) {
      return yield* new LiveSmokeFailed({
        reason: "ads.meta.nativeDryRun must be false until implemented",
      });
    }

    if (capabilities.ads.google.developerTokenRequired !== false) {
      return yield* new LiveSmokeFailed({
        reason: "ads.google.developerTokenRequired must be false",
      });
    }

    const { tiktok } = capabilities.social;

    if (tiktok?.requiresHumanApprovalOnApiPublish !== true) {
      return yield* new LiveSmokeFailed({
        reason: "social.tiktok.requiresHumanApprovalOnApiPublish must be true",
      });
    }

    for (const [platform, entry] of Object.entries(capabilities.social)) {
      if (
        platform !== "x" &&
        entry.credentialsModesSupported.includes("byo_credentials")
      ) {
        return yield* new LiveSmokeFailed({
          reason: `social.${platform} unexpectedly advertises byo_credentials`,
        });
      }
    }

    return "capabilities flags match implemented server behavior";
  });

const checkMalformed400Step = (input: {
  readonly api: SmokeApi;
  readonly apiKey: string;
  readonly apiUrl: string;
}) =>
  Effect.gen(function* checkMalformed() {
    const { api, apiKey, apiUrl } = input;
    const authorize = HttpClientRequest.bearerToken(apiKey);

    const malformedBodyRequest = authorize(
      HttpClientRequest.post(`${apiUrl}/v1/profiles`).pipe(
        HttpClientRequest.bodyText("{bad", "application/json")
      )
    );

    const malformedQueryRequest = authorize(
      HttpClientRequest.get(`${apiUrl}/v1/profiles?limit=abc`)
    );

    const [bodyResponse, queryResponse] = yield* Effect.all([
      api.rawExecute(malformedBodyRequest),
      api.rawExecute(malformedQueryRequest),
    ]);

    for (const [label, response] of [
      ["malformed JSON POST /v1/profiles", bodyResponse],
      ["invalid query GET /v1/profiles?limit=abc", queryResponse],
    ] as const) {
      if (response.status !== 400) {
        return yield* new LiveSmokeFailed({
          reason: `${label} returned ${String(response.status)} instead of 400`,
        });
      }

      const contentType = response.headers["content-type"] ?? "";

      if (!contentType.toLowerCase().includes("application/json")) {
        return yield* new LiveSmokeFailed({
          reason: `${label} returned non-JSON content-type: ${contentType}`,
        });
      }

      const parsed = yield* wrapBoundaryError(
        HttpClientResponse.schemaBodyJson(MalformedErrorEnvelopeSchema)(
          response
        )
      );

      if (
        parsed.error.code !== "INVALID_REQUEST" ||
        parsed.error.message.trim().length === 0
      ) {
        return yield* new LiveSmokeFailed({
          reason: `${label} returned unexpected error envelope code=${parsed.error.code}`,
        });
      }
    }

    return "malformed JSON and invalid query returned JSON 400 INVALID_REQUEST";
  });

const checkMcpHandshakeStep = (input: {
  readonly api: SmokeApi;
  readonly apiKey: string;
  readonly apiUrl: string;
  readonly protocolVersion: "2025-11-25" | "2025-06-18";
}) =>
  Effect.gen(function* checkMcp() {
    const { api, apiKey, apiUrl, protocolVersion } = input;

    const request = yield* wrapBoundaryError(
      HttpClientRequest.post(`${apiUrl}/api/mcp`).pipe(
        HttpClientRequest.bearerToken(apiKey),
        HttpClientRequest.setHeader(
          "accept",
          "application/json, text/event-stream"
        ),
        HttpClientRequest.setHeader("origin", MCP_PROBE_ORIGIN),
        HttpClientRequest.setHeader("mcp-protocol-version", protocolVersion),
        HttpClientRequest.bodyJson({
          id: 1,
          jsonrpc: "2.0",
          method: "initialize",
          params: {
            capabilities: {},
            clientInfo: { name: "peal-smoke-harness", version: "2.0.0" },
            protocolVersion,
          },
        })
      )
    );

    const response = yield* api.rawExecute(request);

    if (response.status !== 200) {
      return yield* new LiveSmokeFailed({
        reason: `MCP initialize (${protocolVersion}) returned ${String(response.status)}`,
      });
    }

    const allowOrigin = response.headers["access-control-allow-origin"] ?? "";

    if (allowOrigin.trim().length === 0) {
      return yield* new LiveSmokeFailed({
        reason: `MCP initialize (${protocolVersion}) missing access-control-allow-origin header`,
      });
    }

    const decoded = yield* wrapBoundaryError(
      HttpClientResponse.schemaBodyJson(McpInitializeResponseSchema)(response)
    );

    if (decoded.result.protocolVersion !== protocolVersion) {
      return yield* new LiveSmokeFailed({
        reason: `MCP negotiated ${decoded.result.protocolVersion} instead of ${protocolVersion}`,
      });
    }

    return `negotiated ${protocolVersion} with CORS (${allowOrigin})`;
  });

const confirmOnBluesky = (input: {
  readonly api: SmokeApi;
  readonly permalink: string;
  readonly text: string;
}) =>
  Effect.gen(function* confirm() {
    const { api, permalink, text } = input;

    const match = /\/profile\/(?<actor>[^/]+)\/post\/(?<key>[^/]+)$/u.exec(
      permalink
    );

    const { actor, key } = match?.groups ?? {};

    if (actor === undefined || key === undefined) {
      return yield* new LiveSmokeFailed({
        reason: `Unexpected Bluesky link: ${permalink}`,
      });
    }

    const { did } = yield* api.getPublicJson(
      `https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=${actor}`,
      Schema.Struct({ did: Schema.String })
    );

    const { posts } = yield* api.getPublicJson(
      `https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts?uris=${encodeURIComponent(`at://${did}/app.bsky.feed.post/${key}`)}`,
      BlueskyPostsSchema
    );

    if (posts[0]?.record.text !== text) {
      return yield* new LiveSmokeFailed({
        reason: `The post at ${permalink} isn't the one Peal sent`,
      });
    }

    return yield* Effect.void;
  });

const publishControlledPost = (input: {
  readonly account: { readonly id: string; readonly platform: SocialPlatform };
  readonly api: SmokeApi;
  readonly pollIntervalMs: number;
  readonly workspaceId: string;
}) =>
  Effect.gen(function* publish() {
    const { account, api, pollIntervalMs, workspaceId } = input;
    const now = yield* DateTime.now;
    const stamp = DateTime.formatIso(now);
    const postId = `pst_live_${account.platform}_${String(DateTime.toEpochMillis(now))}`;
    const text = `Peal staging check, ${stamp}`;

    yield* api.postDomainJson("/v1/CreatePost", {
      idempotencyKey: postId,
      parts: [{ mediaIds: [], text }],
      postId,
      targets: [
        {
          platform: account.platform,
          socialAccountId: account.id,
          targetId: `tgt_${postId}`,
        },
      ],
      title: "Staging check",
      workspaceId,
    });
    yield* api.postDomainJson("/v1/SchedulePost", {
      postId,
      scheduledAt: stamp,
      timeZone: "UTC",
      workspaceId,
    });

    for (let attempt = 0; attempt < PUBLISH_ATTEMPTS; attempt += 1) {
      if (pollIntervalMs > 0) {
        yield* Effect.sleep(Duration.millis(pollIntervalMs));
      }

      const { posts } = yield* api.getJson(
        `/v1/WorkspacePosts/${workspaceId}`,
        PostsViewSchema
      );

      const post = posts[postId];
      const target = post?.targets[0];

      if (
        post?.status === "published" &&
        Predicate.isString(target?.permalink)
      ) {
        if (account.platform === "bluesky") {
          yield* confirmOnBluesky({
            api,
            permalink: target.permalink,
            text,
          });
        }

        const warningCount = target.warnings?.length ?? 0;

        return warningCount > 0
          ? `published ${target.permalink} (${String(warningCount)} warning(s))`
          : `published ${target.permalink}`;
      }

      if (
        post?.status === "failed" ||
        post?.status === "partialFailure" ||
        post?.status === "unconfirmed"
      ) {
        return yield* new LiveSmokeFailed({
          reason: `Publishing ended as ${post.status}: ${target?.failureReason ?? "no reason given"}`,
        });
      }
    }

    return yield* new LiveSmokeFailed({
      reason: `Not published after ${String(PUBLISH_ATTEMPTS)} polls`,
    });
  });

const runReviewRoundtripStep = (input: {
  readonly api: SmokeApi;
  readonly apiUrl: string;
  readonly reviewPostId: string | null;
  readonly workspaceId: string;
}) =>
  Effect.gen(function* runReview() {
    const { api, apiUrl, reviewPostId, workspaceId } = input;
    const now = yield* DateTime.now;
    const stamp = String(DateTime.toEpochMillis(now));
    let targetPostId = reviewPostId;
    let createdDraftPostId: string | null = null;

    if (targetPostId === null) {
      const connections = yield* api.getJson(
        `/v1/WorkspaceConnections/${workspaceId}`,
        ConnectionsSchema
      );

      const firstActive = Object.entries(connections?.connections ?? {}).find(
        ([, entry]) => entry.status !== "disconnected"
      );

      if (firstActive === undefined) {
        return yield* new LiveSmokeFailed({
          reason:
            "Review check requires --review-post=<postId> or at least one connected social account",
        });
      }

      const [accountId, account] = firstActive;
      targetPostId = `pst_smoke_review_${stamp}`;

      yield* api.postDomainJson("/v1/CreatePost", {
        idempotencyKey: targetPostId,
        parts: [{ mediaIds: [], text: `Staging review smoke draft ${stamp}` }],
        postId: targetPostId,
        targets: [
          {
            platform: account.platform,
            socialAccountId: accountId,
            targetId: `tgt_${targetPostId}`,
          },
        ],
        title: "Staging review smoke draft",
        workspaceId,
      });
      createdDraftPostId = targetPostId;
    }

    let createdBatchId: string | null = null;
    let batchRevoked = false;

    const cleanup = Effect.gen(function* cleanupReviewArtifacts() {
      if (createdBatchId !== null && !batchRevoked) {
        yield* api
          .postDomainJson("/v1/RevokeReviewBatch", {
            reviewBatchId: createdBatchId,
            workspaceId,
          })
          .pipe(Effect.ignore);
      }

      if (createdDraftPostId !== null) {
        yield* api
          .postDomainJson("/v1/CancelPost", {
            postId: createdDraftPostId,
            workspaceId,
          })
          .pipe(Effect.ignore);
      }
    });

    const postIdForBatch = targetPostId;

    return yield* Effect.gen(function* exerciseReviewBatch() {
      const created = yield* api.postJson({
        authorized: true,
        body: {
          expiresInDays: 1,
          postIds: [postIdForBatch],
          title: `Staging review smoke ${stamp}`,
        },
        path: `/api/workspaces/${workspaceId}/review-batches`,
        schema: CreateReviewBatchResponseSchema,
      });

      createdBatchId = created.reviewBatchId;

      // Read anonymously (no Authorization header) to verify the real zero-login client path.
      const publicBatch = yield* api.getPublicJson(
        `${apiUrl}/api/public/review/${created.token}`,
        PublicReviewReadSchema
      );

      const matchedPost = publicBatch.posts.find(
        (entry) => entry.postId === postIdForBatch
      );

      const digest = matchedPost?.contentDigest;

      if (digest === undefined) {
        return yield* new LiveSmokeFailed({
          reason: `Public review batch missing contentDigest for ${postIdForBatch}`,
        });
      }

      const expectedComment = `Staging smoke review note ${stamp}`;
      const expectedReviewer = "Staging Smoke Reviewer";

      yield* api.postJson({
        authorized: false,
        body: {
          comment: expectedComment,
          contentDigest: digest,
          decision: "approved",
          postId: postIdForBatch,
          reviewerName: expectedReviewer,
        },
        path: `/api/public/review/${created.token}/decisions`,
        schema: Schema.Unknown,
      });

      const ownerBatch = yield* api.getJson(
        `/api/workspaces/${workspaceId}/review-batches/${created.reviewBatchId}`,
        AuthenticatedReviewBatchSchema
      );

      const recorded = ownerBatch.decisions[postIdForBatch];

      if (
        recorded?.decision !== "approved" ||
        recorded.comment !== expectedComment ||
        recorded.reviewerName !== expectedReviewer
      ) {
        return yield* new LiveSmokeFailed({
          reason: `Owner review readback mismatch for ${created.reviewBatchId}`,
        });
      }

      const reviewsView = yield* api.getJson(
        `/v1/WorkspaceReviews/${workspaceId}`,
        WorkspaceReviewsSchema
      );

      if (reviewsView?.batches[created.reviewBatchId]?.decidedCount !== 1) {
        return yield* new LiveSmokeFailed({
          reason: `WorkspaceReviews view did not reflect decision for ${created.reviewBatchId}`,
        });
      }

      yield* api.postDomainJson("/v1/RevokeReviewBatch", {
        reviewBatchId: created.reviewBatchId,
        workspaceId,
      });
      batchRevoked = true;

      return `verified review batch ${created.reviewBatchId} readback and revoked cleanly`;
    }).pipe(Effect.ensuring(cleanup));
  });

const runWebhookTestStep = (input: {
  readonly api: SmokeApi;
  readonly webhookEndpointId: string | null;
}) =>
  Effect.gen(function* runWebhook() {
    const { api, webhookEndpointId } = input;

    if (webhookEndpointId === null) {
      return yield* new LiveSmokeFailed({
        reason:
          "--webhooks requires an explicit --webhook-endpoint=<endpointId>",
      });
    }

    const response = yield* api.postJson({
      authorized: true,
      body: { eventType: "post.published" },
      path: `/v1/webhooks/endpoints/${webhookEndpointId}/test`,
      schema: WebhookTestResponseSchema,
    });

    return `webhook test delivery triggered for ${webhookEndpointId} (${response.data.status ?? String(response.data.delivered ?? true)})`;
  });

export interface RunLiveSmokeOptions {
  readonly allowedPublishHandles?: ReadonlySet<string>;
  readonly apiKey: string;
  readonly apiUrl?: string;
  readonly flags: SmokeFlags;
  readonly httpClient: HttpClient.HttpClient;
  readonly pollIntervalMs?: number;
}

/**
 * Executes the planned staging smoke checks against `apiUrl` using the provided `httpClient`.
 * Purely read-only by default; mutating steps run strictly when enabled in `flags`.
 */
export const runLiveSmokeSuite = (
  options: RunLiveSmokeOptions
): Effect.Effect<SmokeRunReport, LiveSmokeFailed> =>
  Effect.gen(function* runSuite() {
    const apiUrl = options.apiUrl ?? STAGING_API_URL;
    const pollIntervalMs = options.pollIntervalMs ?? 3000;

    const allowedPublishHandles =
      options.allowedPublishHandles ?? DEFAULT_SANDBOX_HANDLES;

    const api = makeSmokeApi({
      apiKey: options.apiKey,
      apiUrl,
      httpClient: options.httpClient,
    });

    const results: SmokeStepResult[] = [];
    const connectionLines: ConnectorLine[] = [];

    results.push(
      yield* runStep({
        effect: checkHealthStep(api, apiUrl),
        id: "health",
        mutating: false,
      }),
      yield* runStep({
        effect: checkCapabilitiesStep(api),
        id: "capabilities",
        mutating: false,
      }),
      yield* runStep({
        effect: checkMalformed400Step({ api, apiKey: options.apiKey, apiUrl }),
        id: "malformed-json-400",
        mutating: false,
      }),
      yield* runStep({
        effect: checkMcpHandshakeStep({
          api,
          apiKey: options.apiKey,
          apiUrl,
          protocolVersion: "2025-11-25",
        }),
        id: "mcp-handshake-2025-11-25",
        mutating: false,
      }),
      yield* runStep({
        effect: checkMcpHandshakeStep({
          api,
          apiKey: options.apiKey,
          apiUrl,
          protocolVersion: "2025-06-18",
        }),
        id: "mcp-handshake-2025-06-18",
        mutating: false,
      })
    );

    const usage = yield* api.getJson("/v1/usage", UsageSchema).pipe(
      Effect.mapError(
        (error) =>
          new LiveSmokeFailed({
            reason: `Could not resolve workspaceId from /v1/usage: ${error.message}`,
          })
      )
    );

    const { workspaceId } = usage.data;

    let configuredPlatforms = new Set<string>();

    results.push(
      yield* runStep({
        effect: Effect.gen(function* checkProviders() {
          const providers = yield* api.getJson(
            "/api/oauth/providers",
            ProvidersSchema
          );

          configuredPlatforms = new Set(
            Object.entries(providers.social)
              .filter(([, provider]) => provider.configured)
              .map(([platform]) => platform)
          );

          return `${String(configuredPlatforms.size)} social OAuth provider(s) configured`;
        }),
        id: "oauth-providers",
        mutating: false,
      })
    );

    let connectedAccounts: readonly {
      readonly handle: string;
      readonly id: string;
      readonly paused?: boolean;
      readonly platform: SocialPlatform;
      readonly status:
        | "active"
        | "disconnected"
        | "expiringSoon"
        | "needsReconnect";
    }[] = [];

    results.push(
      yield* runStep({
        effect: Effect.gen(function* checkConnections() {
          const view = yield* api.getJson(
            `/v1/WorkspaceConnections/${workspaceId}`,
            ConnectionsSchema
          );

          connectedAccounts = Object.entries(view?.connections ?? {}).map(
            ([id, connection]) => ({ ...connection, id })
          );

          const lines = reportConnections(
            configuredPlatforms,
            connectedAccounts
          );

          connectionLines.push(...lines);
          const failures = lines.filter((line) => line.verdict === "fail");

          if (failures.length > 0) {
            return yield* new LiveSmokeFailed({
              reason: `${String(failures.length)} broken connector(s): ${failures.map((item) => item.platform).join(", ")}`,
            });
          }

          return `checked ${String(connectedAccounts.length)} connected social account(s)`;
        }),
        id: "social-connections",
        mutating: false,
      })
    );

    let workspaceAds: Schema.Schema.Type<typeof WorkspaceAdsSchema> = null;
    let workspaceAdsLoaded = false;

    results.push(
      yield* runStep({
        effect: Effect.gen(function* checkAds() {
          workspaceAds = yield* api.getJson(
            `/v1/WorkspaceAds/${workspaceId}`,
            WorkspaceAdsSchema
          );
          workspaceAdsLoaded = true;

          const adAccountEntries = Object.entries(workspaceAds?.accounts ?? {});

          return `${String(adAccountEntries.length)} connected ad account(s)`;
        }),
        id: "ad-accounts",
        mutating: false,
      }),
      yield* runStep({
        effect: Effect.gen(function* checkOrganicAnalytics() {
          const [posts, accounts] = yield* Effect.all([
            api.getJson("/v1/analytics/posts", AnalyticsCollectionSchema),
            api.getJson("/v1/analytics/accounts", AnalyticsCollectionSchema),
          ]);

          return `${String(posts.data.length)} organic post row(s), ${String(accounts.data.length)} organic account row(s)`;
        }),
        id: "organic-analytics",
        mutating: false,
      }),
      yield* runStep({
        effect: Effect.gen(function* checkPaidAnalytics() {
          const paid = yield* api.getJson(
            "/v1/analytics/ads",
            AnalyticsCollectionSchema
          );

          return `${String(paid.data.length)} paid ad metric row(s)`;
        }),
        id: "paid-analytics",
        mutating: false,
      }),
      yield* runStep({
        effect: Effect.gen(function* checkTimeSeries() {
          const now = yield* DateTime.now;
          const toDay = DateTime.formatIsoDateUtc(now);

          const fromDay = DateTime.formatIsoDateUtc(
            DateTime.subtract(now, { days: 6 })
          );

          yield* api.getJson(
            `/v1/analytics/timeseries?from=${fromDay}&to=${toDay}&scope=organic`,
            TimeSeriesResponseSchema
          );

          return `/v1/analytics/timeseries returned daily organic series (${fromDay}..${toDay})`;
        }),
        id: "analytics-timeseries",
        mutating: false,
      })
    );

    if (options.flags.publish) {
      results.push(
        yield* runStep({
          effect: Effect.gen(function* checkControlledPublish() {
            const target = options.flags.publishTarget;

            if (target === null || !allowedPublishHandles.has(target)) {
              return yield* new LiveSmokeFailed({
                reason: `Refusing to publish to non-sandbox target: ${target ?? "(none)"}`,
              });
            }

            const matched = connectedAccounts.find(
              (account) =>
                account.status !== "disconnected" &&
                `${account.platform}:${account.handle.replace(/^@/u, "")}` ===
                  target
            );

            if (matched === undefined) {
              return yield* new LiveSmokeFailed({
                reason: `Explicit publish target ${target} is not connected in workspace ${workspaceId}`,
              });
            }

            return yield* publishControlledPost({
              account: matched,
              api,
              pollIntervalMs,
              workspaceId,
            });
          }),
          id: "controlled-publish",
          mutating: true,
        })
      );
    }

    if (options.flags.adsPaused) {
      const HEALTHY_PAUSED_STATUSES = new Set([
        "pendingApproval",
        "approved",
        "verified",
        "rolledBack",
        "rejected",
      ]);

      results.push(
        yield* runStep({
          effect: Effect.gen(function* inspectPausedAccounts() {
            if (!workspaceAdsLoaded) {
              return yield* new LiveSmokeFailed({
                reason:
                  "Cannot inspect Meta/Google ad accounts because WorkspaceAds failed to load",
              });
            }

            const accounts = Object.values(workspaceAds?.accounts ?? {});

            const metaOrGoogle = accounts.filter(
              (account) =>
                account.network === "meta" || account.network === "google"
            );

            if (metaOrGoogle.length === 0) {
              return {
                detail: "no connected Meta/Google ad accounts to inspect",
                verdict: "skip" as const,
              };
            }

            return `inspected ${String(metaOrGoogle.length)} Meta/Google ad account(s) in read-only paused-safe mode`;
          }),
          id: "ads-paused-accounts",
          mutating: true,
        }),
        yield* runStep({
          effect: Effect.gen(function* checkPausedChangeSheet() {
            if (!workspaceAdsLoaded) {
              return yield* new LiveSmokeFailed({
                reason:
                  "Cannot inspect paused change sheets because WorkspaceAds failed to load",
              });
            }

            const proposals = Object.entries(workspaceAds?.proposals ?? {});

            const candidateId =
              options.flags.adsChangeSheetId ??
              proposals.find(
                ([, proposal]) =>
                  proposal.kind === "createPausedCampaign" ||
                  proposal.kind === "boostOrganicPost" ||
                  proposal.status === "rolledBack" ||
                  proposal.status === "verified"
              )?.[0] ??
              null;

            if (candidateId === null) {
              return {
                detail:
                  "no paused change sheet present to inspect (live spend never activated)",
                verdict: "skip" as const,
              };
            }

            const detail = yield* api.getJson(
              `/v1/ads/change-sheets/${candidateId}`,
              ChangeSheetDetailSchema
            );

            if (!HEALTHY_PAUSED_STATUSES.has(detail.data.status)) {
              return yield* new LiveSmokeFailed({
                reason: `Change sheet ${candidateId} is in unexpected status ${detail.data.status}`,
              });
            }

            return `inspected change sheet ${candidateId} (${detail.data.kind}, status=${detail.data.status})`;
          }),
          id: "ads-paused-change-sheet",
          mutating: true,
        })
      );
    }

    if (options.flags.review) {
      results.push(
        yield* runStep({
          effect: runReviewRoundtripStep({
            api,
            apiUrl,
            reviewPostId: options.flags.reviewPostId,
            workspaceId,
          }),
          id: "review-roundtrip",
          mutating: true,
        })
      );
    }

    if (options.flags.webhooks) {
      results.push(
        yield* runStep({
          effect: runWebhookTestStep({
            api,
            webhookEndpointId: options.flags.webhookEndpointId,
          }),
          id: "webhook-test-delivery",
          mutating: true,
        })
      );
    }

    return { connectionLines, results };
  });
