<img src="https://raw.githubusercontent.com/peal-social/peal/main/.github/logo/peal-mark.svg" alt="Peal" width="48" height="48" />

# Peal CLI

Use [Peal](https://peal.social) from your terminal, in scripts, and in CI. Draft and schedule posts on eight social networks, share them for review, and read your post and ad results.

## Install

You need [Node.js](https://nodejs.org).

```sh
npm install -g @peal-social/cli
```

## Set it up

1. In Peal, a workspace owner opens **Settings > API Keys** and selects **Create API key**. To follow this page, choose **Restricted** and tick `workspace:read`, `workspace:write`, and `workspace:publish`.
2. Find your workspace ID in **Settings > General**.
3. Put both in your terminal:

```sh
export PEAL_API_KEY="peal_sk_..."
export PEAL_WORKSPACE_ID="ws_..."
```

Now list your connected accounts:

```sh
peal workspace-connections get --key "$PEAL_WORKSPACE_ID"
```

There's no login command: the CLI reads `PEAL_API_KEY` each time it runs. The `--key` flag is your workspace ID.

## Schedule your first post

Create a draft. Replace `ws_northstar` with your workspace ID, and `conn_li_northstar` with an account ID from the list above:

```sh
peal create-post --json '{
  "workspaceId": "ws_northstar",
  "postId": "post_winter_menu",
  "idempotencyKey": "winter_menu",
  "parts": [{ "text": "Our winter blend is back.", "mediaIds": [] }],
  "targets": [{
    "targetId": "tgt_linkedin",
    "platform": "linkedin",
    "socialAccountId": "conn_li_northstar"
  }]
}'
```

You choose `postId`, and use it to refer to the post later. Pick a time and schedule it:

```sh
peal schedule-post \
  --workspace-id "$PEAL_WORKSPACE_ID" \
  --post-id post_winter_menu \
  --scheduled-at 2027-01-12T09:00:00.000Z \
  --time-zone Europe/Paris
```

Changed your mind?

```sh
peal cancel-post --workspace-id "$PEAL_WORKSPACE_ID" --post-id post_winter_menu
```

## Commands

| To                                | Run                                                                                    |
| --------------------------------- | -------------------------------------------------------------------------------------- |
| See accounts, posts, and reviews  | `workspace-connections get`, `workspace-posts get`, `workspace-reviews get`            |
| Read post results                 | `workspace-organic-analytics get`                                                      |
| Read ad accounts and campaigns    | `workspace-ads get`                                                                    |
| See your plan's limits and usage  | `workspace-entitlements get`                                                           |
| Write and schedule posts          | `create-post`, `update-post`, `submit-post-for-review`, `schedule-post`, `cancel-post` |
| Set your weekly posting times     | `workspace-queue-slots get`, `configure-queue-slots`                                   |
| Share posts with a client         | `create-review-batch`, `revoke-review-batch`                                           |
| Suggest an ad change for approval | `propose-ad-change`                                                                    |

Run `peal --help` for the full list, or add `--help` to any command to see its flags. For ads, your key also needs `ads:read` or `ads:propose`.

You'll also see commands for approving ads, inviting people, creating keys, and billing. Those [need a person](https://peal.social/docs/agents/permissions/#what-always-needs-a-person), so do them in the app.

## Use it in scripts

Results are JSON, so you can pipe them into tools like `jq`:

```sh
peal workspace-posts get --key "$PEAL_WORKSPACE_ID" | jq '.posts | map_values(.status)'
```

Pass fields as flags, or all at once with `--json`. If you use both, the flags win. A command that fails exits with code `1` and prints the reason to stderr.

For tab completion, `peal --completions zsh` prints a script for your shell. It also supports `bash`, `fish`, and `powershell`.

## Settings

| Variable       | What it does                                                                                 |
| -------------- | -------------------------------------------------------------------------------------------- |
| `PEAL_API_KEY` | Your API key. It works in one workspace.                                                     |
| `PEAL_API_URL` | Your server's address, if you self-host. Without it, the CLI uses `https://api.peal.social`. |

## If something goes wrong

| You see                 | What to do                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `NotSignedIn`           | Check that `PEAL_API_KEY` is set in this terminal and that the key hasn't been revoked.                                        |
| `Forbidden`             | Check the workspace ID, and that the key has the [scope](https://peal.social/docs/developers/authentication/#scopes) you need. |
| `HumanSessionRequired`  | Do this step in the app. For a YouTube post, someone has to approve it before you schedule it.                                 |
| `did not reach the Api` | Check your connection and `PEAL_API_URL`.                                                                                      |

## Links

- [CLI guide](https://peal.social/docs/developers/cli/) and [all docs](https://peal.social/docs/)
- [TypeScript SDK](https://github.com/peal-social/peal-typescript-sdk) and [Python SDK](https://github.com/peal-social/peal-python-sdk)
- [Report a bug](https://github.com/peal-social/peal/issues/new/choose) or [ask on Discord](https://discord.gg/VBZ5pPT9ss)
- [Contributing guide](https://github.com/peal-social/peal/blob/main/.github/CONTRIBUTING.md) and [source code](https://github.com/peal-social/peal/tree/main/packages/cli)
- [Report a security problem](https://github.com/peal-social/peal/blob/main/SECURITY.md) privately

## License

[AGPL-3.0-only](https://github.com/peal-social/peal/blob/main/packages/cli/LICENSE)
