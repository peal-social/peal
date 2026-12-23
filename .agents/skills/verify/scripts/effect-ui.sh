#!/usr/bin/env bash
# Calls one tool of the Effect UI devtools over HTTP, for sessions that don't
# load .mcp.json. Usage: effect-ui.sh [tool] ['{"json":"arguments"}']
# Without a tool, it lists them with their arguments.
set -euo pipefail

url="${EFFECT_UI_MCP_URL:-http://127.0.0.1:4774/mcp}"
headers=(-H 'content-type: application/json' -H 'accept: application/json, text/event-stream')

session="$(
  curl -s -m 10 -D - -o /dev/null "$url" "${headers[@]}" \
    -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"effect-ui.sh","version":"1"}}}' |
    tr -d '\r' | awk 'tolower($1) == "mcp-session-id:" { print $2 }' || true
)"

if [ -z "$session" ]; then
  echo "No Effect UI devtools at $url. Start the app with: bun run --cwd packages/app dev" >&2
  exit 1
fi

rpc() {
  curl -sS -m 30 "$url" "${headers[@]}" -H "mcp-session-id: $session" -d "$1" | sed 's/^data: //'
}

rpc '{"jsonrpc":"2.0","method":"notifications/initialized"}' >/dev/null

if [ $# -eq 0 ]; then
  rpc '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' |
    jq -r '.result.tools[] | "\(.name) \(.inputSchema.properties // {} | keys | join(" "))"'
  exit 0
fi

rpc "$(jq -cn --arg name "$1" --argjson arguments "${2:-"{}"}" \
  '{jsonrpc: "2.0", id: 2, method: "tools/call", params: {name: $name, arguments: $arguments}}')" |
  jq -r 'if .error then .error.message else .result.content[0].text end'
