---
name: verify
description: Check a Peal change in the running product, the way a person or an agent would use it. Use in this repository after changing anything someone can see or call in packages/{app,ui,site,server,domain,shared}; before opening or updating a pull request that touches them; and whenever asked to run, open, try or screenshot Peal. Covers the web app, the HTTP API and Remote MCP, and the site and docs. `bun run verify` runs the automated checks and doesn't replace this.
---

# Check the change in the running product

`bun run verify` proves the code passes its checks. This proves the change works. Do both.

Everything here runs from source with made-up data. It needs no database, Docker or credentials, and nothing is published. Don't point it at staging or production.

## 1. Start what you changed

Run `bun install --frozen-lockfile` first if `node_modules` is missing. Start each server as a background task, from the repository root:

| Changed                      | Command                                                       | Open                                                 |
| ---------------------------- | ------------------------------------------------------------- | ---------------------------------------------------- |
| `app`, `ui`                  | `bun run --cwd packages/app dev`                              | `http://127.0.0.1:5173/demo`                         |
| `server`, `domain`, `shared` | `PEAL_ENABLE_DEV_SEED=true bun run --cwd packages/server dev` | `http://127.0.0.1:4000/healthz`                      |
| `site`, docs                 | `bun run --cwd packages/site dev`                             | `http://localhost:4321` (`127.0.0.1` doesn't answer) |

- `/demo` works without the API. Start the API too when the change crosses both: the app forwards `/v1`, `/api` and `/rpc` to port 4000.
- A busy port usually belongs to another worktree. Check with `lsof -nP -iTCP:5173 -sTCP:LISTEN`, and never stop a server you didn't start. Serve your build from one free port instead (no Effect UI devtools there):

  ```sh
  bun run --cwd packages/app build
  PORT=4100 PEAL_APP_DIST_DIR=../app/dist PEAL_ENABLE_DEV_SEED=true bun run --cwd packages/server dev
  ```

## 2. Use the change

Do what the change is for, from start to finish: open the screen, click, type, save, then look at the result. Then try what could break it: an empty field, a value over the limit, a refused permission, going back halfway. Loading the page isn't a check.

### Web app and site

Use `chrome-devtools` with your own session, so you don't take over another agent's browser. If it's missing, run `npm install -g chrome-devtools-mcp`.

```sh
export CHROME_DEVTOOLS_SESSION_ID=$(uuidgen)   # reuse this value in every command
chrome-devtools start --headless
chrome-devtools new_page http://127.0.0.1:5173/demo   # prints the page id, 2 below
chrome-devtools take_snapshot 2                       # elements and their uid
chrome-devtools click 2 <uid>
```

Check every screen you changed at both widths:

```sh
chrome-devtools emulate 2 --viewport 1280x800x1
chrome-devtools emulate 2 --viewport 390x844x2,mobile,touch
```

At each width:

- `take_screenshot 2 --filePath <file>`, then look at the picture. Compare it with `DESIGN.md`.
- `list_console_messages 2 --types error warn` shows nothing. In development, a warning about a WebSocket to port 4774 closing is the devtools reconnecting, and is fine.
- `list_network_requests 2` shows no failed request.
- `evaluate_script '() => document.documentElement.scrollWidth > innerWidth + 1' --pageId 2` returns `false`.

Once per screen, `lighthouse_audit 2 --mode snapshot` for accessibility, and `performance_start_trace 2` for LCP. If an issue was there before your change, say so instead of hiding it.

### Effect UI devtools (web app only)

The screen can look right while a Command failed. Use the `effect-ui` MCP server. If its tools aren't loaded, this script calls them over HTTP:

```sh
.agents/skills/verify/scripts/effect-ui.sh                                       # lists the tools
.agents/skills/verify/scripts/effect-ui.sh count_entries                         # totals, failures included
.agents/skills/verify/scripts/effect-ui.sh list_entries '{"filter":"commands","limit":20}'
.agents/skills/verify/scripts/effect-ui.sh get_state '{"instance":0}'
```

After using the change, confirm that your messages arrived, the Model holds what the screen shows, the Commands finished, and nothing failed.

### API and Remote MCP

The local server has one workspace, `ws_northstar`, and two tokens: `peal_dev_owner` (a person) and `peal_dev_agent` (an API key with the editor role). Data lives in memory and is gone when the server stops.

```sh
curl -s -H 'authorization: Bearer peal_dev_agent' http://127.0.0.1:4000/v1/WorkspacePosts/ws_northstar
curl -s -H 'authorization: Bearer peal_dev_agent' -H 'content-type: application/json' \
  http://127.0.0.1:4000/v1/posts/validate \
  -d '{"parts":[{"text":"Hello"}],"targets":[{"platform":"bluesky","targetId":"t1"}]}'
```

`http://127.0.0.1:4000/openapi.json` has every path and body. Remote MCP is at `/api/mcp` and needs an `initialize` call first.

Try each changed endpoint as the person, as the agent and with no token. The answers must match who may do it: with a valid body, `POST /v1/EraseWorkspace` as the agent returns `403 HumanSessionRequired`, and `/v1/usage` without a token returns `401`.

## 3. Stop and report

Stop only what you started: your background tasks, `chrome-devtools stop`, and `bunx astro dev stop` in `packages/site` (Astro keeps running in the background when an agent starts it).

In the pull request, under "How it was tested", write what you did, at which widths, what you saw, and what you couldn't check. Attach the screenshots for a change on screen. If something failed, fix it and check again before you report.
