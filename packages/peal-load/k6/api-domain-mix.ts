// Open-model authenticated load test across Peal's live API surfaces:
// - Public REST API (/api/v1/*)
// - Domain Protocol RPC NDJSON (/api/rpc/<domain>)
// - MCP JSON-RPC (/api/mcp)
//
// Modes:
// - MODE=smoke: runs strictly within PEAL_SMOKE_KEY permissions
//   (member:read, media:read) with zero persistent writes.
// - MODE=full: runs full multi-workspace REST + Domain RPC + MCP + Tag CRUD
//   with Idempotency-Key and immediate delete cleanup.
//
// Usage:
//   MODE=smoke PROFILE=baseline PEAL_SMOKE_KEY=... k6 run k6/api-domain-mix.ts
//   MODE=full  PROFILE=steps TARGETS_FILE=.local/targets.json k6 run k6/api-domain-mix.ts
import exec from "k6/execution";
import http from "k6/http";
import { Trend } from "k6/metrics";
import type { Options } from "k6/options";

import {
  baseHeaders,
  buildStages,
  loadTargets,
  mcpRpcBody,
  recordOutcome,
  recordRpcOutcome,
  rpcQuery,
  rpcViewGet,
} from "./lib/common.ts";

const targets = loadTargets();
const mode = __ENV["MODE"] ?? "smoke";
const profile = __ENV["PROFILE"] ?? "baseline";
const runTag = __ENV["RUN_TAG"] ?? `api-${mode}-${Date.now()}`;
const allow429 = __ENV["ALLOW_429"] === "1";

const preAllocatedVUs = Number(__ENV["PRE_VUS"] ?? "80");
const maxVUs = Number(__ENV["MAX_VUS"] ?? "600");

export const options: Options = {
  scenarios: {
    api: {
      executor: "ramping-arrival-rate",
      maxVUs,
      preAllocatedVUs,
      stages: buildStages(profile),
      startRate: Number(__ENV["START_RATE"] ?? "5"),
      timeUnit: "1s",
    },
  },
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
  thresholds: {
    "checks{kind:no5xx}": ["rate>0.9995"],
    http_req_duration: ["p(95)<2000"],
    peal_rpc_failures: ["count==0"],
    peal_server_errors: ["count==0"],
  },
};

const trends = {
  mcpToolsList: new Trend("t_mcp_tools_list", true),
  restAuditLogs: new Trend("t_rest_audit_logs", true),
  restMediaList: new Trend("t_rest_media_list", true),
  restMembers: new Trend("t_rest_members", true),
  restPostsList: new Trend("t_rest_posts_list", true),
  restSocialAccounts: new Trend("t_rest_social_accounts", true),
  restTagCreate: new Trend("t_rest_tag_create", true),
  restTagDelete: new Trend("t_rest_tag_delete", true),
  restUsage: new Trend("t_rest_usage", true),
  restValidateLength: new Trend("t_rest_validate_length", true),
  restValidateMedia: new Trend("t_rest_validate_media", true),
  restWebhooks: new Trend("t_rest_webhooks", true),
  restWorkspace: new Trend("t_rest_workspace", true),
  rpcAccessMembers: new Trend("t_rpc_access_members", true),
  rpcMediaUsage: new Trend("t_rpc_media_usage", true),
  rpcPublishingList: new Trend("t_rpc_publishing_list", true),
};

interface SetupData {
  readonly workspaces: readonly {
    readonly apiKey: string;
    readonly workspaceId: string;
  }[];
}

export function setup(): SetupData {
  if (targets.workspaces.length === 0) {
    throw new Error(
      "No API credentials provided. Set PEAL_SMOKE_KEY, PEAL_API_KEY, or TARGETS_FILE.",
    );
  }

  const resolved = targets.workspaces.map((ws) => {
    if (ws.workspaceId !== "") {
      return { apiKey: ws.apiKey, workspaceId: ws.workspaceId };
    }
    const response = http.get(`${targets.apiBase}/api/v1/workspace`, {
      headers: {
        ...baseHeaders(runTag),
        authorization: `Bearer ${ws.apiKey}`,
      },
    });
    if (response.status !== 200) {
      throw new Error(
        `Failed to resolve workspace id via GET /api/v1/workspace: HTTP ${response.status}`,
      );
    }
    const body = response.json() as { id?: unknown };
    if (typeof body.id !== "string" || body.id === "") {
      throw new Error("GET /api/v1/workspace did not return a string id");
    }
    return { apiKey: ws.apiKey, workspaceId: body.id };
  });

  return { workspaces: resolved };
}

const okStatuses = (codes: readonly number[]): readonly number[] =>
  allow429 ? [...codes, 429] : codes;

export default function apiDomainMix(data: SetupData) {
  const ws = data.workspaces[exec.vu.idInTest % data.workspaces.length];
  if (ws === undefined) {
    throw new Error("Empty workspace list in setup data");
  }

  const authHeaders: Record<string, string> = {
    ...baseHeaders(runTag),
    authorization: `Bearer ${ws.apiKey}`,
    "peal-workspace": ws.workspaceId,
  };

  const roll = Math.random();

  if (mode === "smoke") {
    if (roll < 0.25) {
      const response = http.get(`${targets.apiBase}/api/v1/workspace`, {
        headers: authHeaders,
        tags: { name: "GET /api/v1/workspace" },
      });
      recordOutcome(response, "rest_workspace", trends.restWorkspace, okStatuses([200]));
    } else if (roll < 0.45) {
      const response = http.get(`${targets.apiBase}/api/v1/members`, {
        headers: authHeaders,
        tags: { name: "GET /api/v1/members" },
      });
      recordOutcome(response, "rest_members", trends.restMembers, okStatuses([200]));
    } else if (roll < 0.65) {
      const response = http.get(`${targets.apiBase}/api/v1/media`, {
        headers: authHeaders,
        tags: { name: "GET /api/v1/media" },
      });
      recordOutcome(response, "rest_media_list", trends.restMediaList, okStatuses([200]));
    } else if (roll < 0.80) {
      const response = http.post(
        `${targets.apiBase}/api/rpc/access`,
        rpcViewGet("Members", ws.workspaceId),
        {
          headers: { ...authHeaders, "content-type": "application/ndjson" },
          tags: { name: "RPC access Members.get" },
        },
      );
      recordRpcOutcome(response, "rpc_access_members", trends.rpcAccessMembers, okStatuses([200]));
    } else if (roll < 0.92) {
      const response = http.post(
        `${targets.apiBase}/api/rpc/media`,
        rpcViewGet("Usage", ws.workspaceId),
        {
          headers: { ...authHeaders, "content-type": "application/ndjson" },
          tags: { name: "RPC media Usage.get" },
        },
      );
      recordRpcOutcome(response, "rpc_media_usage", trends.rpcMediaUsage, okStatuses([200]));
    } else {
      const response = http.post(
        `${targets.apiBase}/api/mcp`,
        mcpRpcBody("tools/list", {}),
        {
          headers: {
            ...authHeaders,
            accept: "application/json, text/event-stream",
            "content-type": "application/json",
          },
          tags: { name: "MCP tools/list" },
        },
      );
      recordOutcome(response, "mcp_tools_list", trends.mcpToolsList, okStatuses([200]));
    }
    return;
  }

  // Full multi-workspace mix: REST reads, Domain RPC, validation CPU path,
  // MCP JSON-RPC, and idempotent write + immediate cleanup.
  if (roll < 0.16) {
    const response = http.get(`${targets.apiBase}/api/v1/posts?limit=20`, {
      headers: authHeaders,
      tags: { name: "GET /api/v1/posts" },
    });
    recordOutcome(response, "rest_posts_list", trends.restPostsList, okStatuses([200]));
  } else if (roll < 0.28) {
    const response = http.get(`${targets.apiBase}/api/v1/social-accounts?limit=50`, {
      headers: authHeaders,
      tags: { name: "GET /api/v1/social-accounts" },
    });
    recordOutcome(response, "rest_social_accounts", trends.restSocialAccounts, okStatuses([200]));
  } else if (roll < 0.38) {
    const response = http.get(`${targets.apiBase}/api/v1/workspace`, {
      headers: authHeaders,
      tags: { name: "GET /api/v1/workspace" },
    });
    recordOutcome(response, "rest_workspace", trends.restWorkspace, okStatuses([200]));
  } else if (roll < 0.46) {
    const response = http.get(`${targets.apiBase}/api/v1/usage`, {
      headers: authHeaders,
      tags: { name: "GET /api/v1/usage" },
    });
    recordOutcome(response, "rest_usage", trends.restUsage, okStatuses([200]));
  } else if (roll < 0.54) {
    const response = http.get(`${targets.apiBase}/api/v1/media`, {
      headers: authHeaders,
      tags: { name: "GET /api/v1/media" },
    });
    recordOutcome(response, "rest_media_list", trends.restMediaList, okStatuses([200]));
  } else if (roll < 0.62) {
    const response = http.post(
      `${targets.apiBase}/api/v1/validate/post-length`,
      JSON.stringify({
        text: `Load test post #peal @synthetic https://peal.social ${crypto.randomUUID()}`,
      }),
      {
        headers: { ...authHeaders, "content-type": "application/json" },
        tags: { name: "POST /api/v1/validate/post-length" },
      },
    );
    recordOutcome(response, "rest_validate_length", trends.restValidateLength, okStatuses([200]));
  } else if (roll < 0.68) {
    const response = http.post(
      `${targets.apiBase}/api/v1/validate/media`,
      JSON.stringify({
        byteSize: 1_048_576,
        contentType: "image/jpeg",
        height: 1080,
        width: 1920,
      }),
      {
        headers: { ...authHeaders, "content-type": "application/json" },
        tags: { name: "POST /api/v1/validate/media" },
      },
    );
    recordOutcome(response, "rest_validate_media", trends.restValidateMedia, okStatuses([200]));
  } else if (roll < 0.78) {
    const response = http.post(
      `${targets.apiBase}/api/rpc/publishing`,
      rpcQuery("List", {}, { take: 20 }),
      {
        headers: { ...authHeaders, "content-type": "application/ndjson" },
        tags: { name: "RPC publishing List" },
      },
    );
    recordRpcOutcome(response, "rpc_publishing_list", trends.rpcPublishingList, okStatuses([200]));
  } else if (roll < 0.84) {
    const response = http.get(`${targets.apiBase}/api/v1/audit-logs?limit=20`, {
      headers: authHeaders,
      tags: { name: "GET /api/v1/audit-logs" },
    });
    recordOutcome(response, "rest_audit_logs", trends.restAuditLogs, okStatuses([200]));
  } else if (roll < 0.89) {
    const response = http.get(`${targets.apiBase}/api/v1/webhooks`, {
      headers: authHeaders,
      tags: { name: "GET /api/v1/webhooks" },
    });
    recordOutcome(response, "rest_webhooks", trends.restWebhooks, okStatuses([200]));
  } else if (roll < 0.94) {
    const response = http.post(
      `${targets.apiBase}/api/mcp`,
      mcpRpcBody("tools/list", {}),
      {
        headers: {
          ...authHeaders,
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
        },
        tags: { name: "MCP tools/list" },
      },
    );
    recordOutcome(response, "mcp_tools_list", trends.mcpToolsList, okStatuses([200]));
  } else {
    // End-to-end mutating command through Effect Cluster + Idempotency-Key + AuditLog + cleanup.
    const tagName = `lt-${exec.vu.idInTest}-${Date.now().toString(36).slice(-5)}-${Math.floor(Math.random() * 1000)}`;
    const createResp = http.post(
      `${targets.apiBase}/api/v1/tags`,
      JSON.stringify({ colour: "blue", name: tagName }),
      {
        headers: {
          ...authHeaders,
          "content-type": "application/json",
          "idempotency-key": crypto.randomUUID(),
        },
        tags: { name: "POST /api/v1/tags" },
      },
    );
    const createdOk = recordOutcome(
      createResp,
      "rest_tag_create",
      trends.restTagCreate,
      okStatuses([200, 201]),
    );
    if (createdOk && (createResp.status === 200 || createResp.status === 201)) {
      const body = createResp.json() as { id?: unknown };
      if (typeof body.id === "string" && body.id !== "") {
        const delResp = http.del(`${targets.apiBase}/api/v1/tags/${body.id}`, null, {
          headers: { ...authHeaders, "idempotency-key": crypto.randomUUID() },
          tags: { name: "DELETE /api/v1/tags/:id" },
        });
        recordOutcome(delResp, "rest_tag_delete", trends.restTagDelete, okStatuses([204]));
      }
    }
  }
}
