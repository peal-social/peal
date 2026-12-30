# Multi-Tenant Profiles, Connect Sessions & Media Uploads

## Multi-Tenant Profiles

Group end-customer social and paid ad accounts under a customer `Profile` keyed by your own `externalId`:

- `POST /v1/profiles` or idempotent `PUT /v1/profiles/by-external/{externalId}`
- `metadata` takes at most 50 keys of 64 characters, with values of at most 512 characters
- `GET /v1/profiles` (keyset cursor pagination) and `GET /v1/profiles/{profileId}`

## White-Label Connect Sessions

Mint short-lived `/connect/:token` OAuth links for your end users without sharing credentials:

- `POST /v1/connect-sessions` (defaults to `managed_oauth`; `byo_credentials` is supported for X with a workspace BYO X app; optional `headless: true` for custom page/channel selectors)
- `GET /v1/connect-sessions/{sessionId}`
- `POST /v1/connect-sessions/{sessionId}/finalize`
- `POST /v1/connections/bluesky/app-password` for Bluesky App Password onboarding

## Zero-Buffering S3 Multipart Media & URL Ingest

- `POST /v1/media/uploads`: returns a presigned single `PUT` (`<= 90 MiB`) or S3 multipart presigned part URLs (`> 90 MiB`, `5 MiB` minimum part size, up to `1 GiB` video cap) with zero API byte buffering and zero re-compression. Send every returned header; each address creates one object and never overwrites it.
- `POST /v1/media/uploads/{mediaId}/parts/resign`: re-signs expired multipart part URLs. Each part must be exactly `partSizeBytes` long, except the last.
- `POST /v1/media/uploads/{mediaId}/complete` and `DELETE /v1/media/uploads/{mediaId}` (abort). Completing lists every part once; an object whose size isn't the declared `byteSize` is deleted. On `503` or a client timeout, send the same request again.
- `POST /v1/media/from-url`: downloads an SSRF-checked public `https://` file once and stores Peal's own copy (images up to 50 MiB, videos and PDFs up to 100 MiB; no redirects). One download at a time per workspace.
- Upload first, then create the post: `CreatePost` and `UpdatePost` refuse a `mediaId` without an uploaded file (`MediaFileMissing`).
