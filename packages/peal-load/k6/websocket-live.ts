// Concurrent WebSocket live-read test against Peal's Domain Protocol:
//   wss://app.peal.social/api/rpc/<domain>/w/<workspace>?read=<json>
//
// Measures WebSocket upgrade handshake latency, sustained open connections,
// unexpected closes, and initial snapshot arrival latency.
//
// Usage:
//   VUS=100 HOLD_MS=30000 TARGETS_FILE=.local/targets.json k6 run k6/websocket-live.ts
import { check } from "k6";
import exec from "k6/execution";
import { Counter, Trend } from "k6/metrics";
import type { Options } from "k6/options";
import ws from "k6/ws";

import { baseHeaders, loadTargets } from "./lib/common.ts";

const targets = loadTargets();
const runTag = __ENV["RUN_TAG"] ?? `ws-${Date.now()}`;
const holdMs = Number(__ENV["HOLD_MS"] ?? "30000");
const vus = Number(__ENV["VUS"] ?? "50");
const domain = __ENV["WS_DOMAIN"] ?? "access";
const tag = __ENV["WS_TAG"] ?? "Members.watch";

export const options: Options = {
  scenarios: {
    liveReads: {
      duration: __ENV["DURATION"] ?? "60s",
      executor: "constant-vus",
      vus,
    },
  },
  summaryTrendStats: ["avg", "min", "med", "p(95)", "p(99)", "max"],
  thresholds: {
    peal_ws_errors: ["count==0"],
  },
};

const wsConnectTrend = new Trend("t_ws_connect", true);
const wsFirstMessageTrend = new Trend("t_ws_first_message", true);
const wsErrors = new Counter("peal_ws_errors");
const wsConnected = new Counter("peal_ws_connected");
const wsMessages = new Counter("peal_ws_messages");

export default function websocketLive() {
  const workspace = targets.workspaces[exec.vu.idInTest % targets.workspaces.length];
  if (workspace === undefined || workspace.workspaceId === "") {
    throw new Error("Need TARGETS_FILE with workspaceId and cookie/apiKey");
  }

  const wsBase = targets.apiBase.replace(/^http/u, "ws");
  const liveRequest = {
    id: `${exec.vu.idInTest}-${Date.now()}`,
    payload: { key: workspace.workspaceId },
    tag,
  };
  const url = `${wsBase}/api/rpc/${domain}/w/${encodeURIComponent(workspace.workspaceId)}?read=${encodeURIComponent(JSON.stringify(liveRequest))}`;

  const headers: Record<string, string> = {
    ...baseHeaders(runTag),
    origin: targets.apiBase,
  };
  if (workspace.cookie !== undefined && workspace.cookie !== "") {
    headers["cookie"] = workspace.cookie;
  } else {
    headers["authorization"] = `Bearer ${workspace.apiKey}`;
  }

  const startedAt = Date.now();
  let gotFirstMessage = false;

  const response = ws.connect(url, { headers }, (socket) => {
    socket.on("open", () => {
      wsConnected.add(1);
      wsConnectTrend.add(Date.now() - startedAt);
      socket.setTimeout(() => {
        socket.close();
      }, holdMs);
    });

    socket.on("message", () => {
      wsMessages.add(1);
      if (!gotFirstMessage) {
        gotFirstMessage = true;
        wsFirstMessageTrend.add(Date.now() - startedAt);
      }
    });

    socket.on("error", () => {
      wsErrors.add(1);
    });
  });

  const ok = check(response, {
    "ws 101 switching protocols": (r) => r !== null && r.status === 101,
  });
  if (!ok) {
    wsErrors.add(1);
  }
}
