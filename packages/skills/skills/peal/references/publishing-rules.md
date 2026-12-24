# Platform Publishing Rules & Pre-Flight Validation

Always run `POST /v1/posts/validate` before scheduling or publishing to catch platform-specific rules without mutating state or spending upstream quota.

## Counting Modes

- **X**: weighted character count (`280` weighted units; every URL counts as `23` weighted units). Outbound links on Peal Cloud are hard-blocked (`$0.20`/link post); use an X text override or BYO X App / self-hosting. The Free plan includes no X posts at all; `posts/validate` returns an `X_POSTS_NOT_INCLUDED` issue. Posting identical copy across multiple X accounts in the same workspace within 23 hours is blocked to prevent duplicate-post automation violations.
- **Bluesky**: Unicode grapheme clusters (`300` max) with UTF-8 byte-indexed facets.
- **YouTube**: UTF-8 byte counting (`100` bytes title, `5,000` bytes description). API/MCP posts targeting YouTube require prior human approval (`POST /v1/posts/{postId}/approve` from an interactive human session). Send `{ "revision": <n> }` with the `revision` of the version the person read, taken from `GET /v1/WorkspacePosts/{workspaceId}` (`0` until the first edit). If the post changed since, the call returns `409`: show the new version and ask again.
- **LinkedIn, Instagram, Facebook Pages**: Unicode code points (`3,000`, `2,200`, and `63,206` max).
- **Threads**: Unicode code points, except that an emoji counts as its UTF-8 byte length (`500` max).
- **TikTok**: UTF-16 code units (`2,200` max).

## Request Limits

One post holds at most 25 parts and 100 targets. Each part holds at most 65,536 characters of text and 35 media items, with up to 5,000 characters of alt text each. Larger requests return `400`. `posts/validate` returns at most 500 issues and 500 warnings.

## Options Peal Can't Send Yet

`CreatePost` and `UpdatePost` refuse a target option that Peal does not send to that network, with `PostOptionNotSent` and the option's name. `posts/validate` reports the same as an `OPTION_NOT_SENT` issue. Remove the option and tell the person it was left out.

## TikTok Commercial Disclosures & Delivery

- Direct Posts require an explicit `privacyLevel` selection (no default audience is pre-selected), and viewer interactions (`disableComment`, `disableDuet`, `disableStitch`) default to disabled (`true`) unless explicitly opted in.
- When `commercialContent` is enabled, at least one of `brandOrganic` or `brandContent` must be `true`.
- Paid brand-content posts (`brandContent: true`) cannot use `privacyLevel: SELF_ONLY`.
- Unaudited apps fall back to `draftInbox` or private self-only quarantine; Direct Posts are live-verified 5 minutes after publish.

## Single-Target Retry

On partial multi-target failure, successful targets stay live. Retry only failed targets via `POST /v1/posts/{postId}/targets/{targetId}/retry`.
