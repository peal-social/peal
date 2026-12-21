# Multi-Tenant Profiles, Connect Sessions & Media Uploads

## Multi-Tenant Profiles

Group end-customer social and paid ad accounts under a customer `Profile` keyed by your own `externalId`:

- `POST /v1/profiles` or idempotent `PUT /v1/profiles/by-external/{externalId}`
- `GET /v1/profiles` (keyset cursor pagination) and `GET /v1/profiles/{profileId}`

## White-Label Connect Sessions

Mint short-lived `/connect/:token` OAuth links for your end users without sharing credentials:

- `POST /v1/connect-sessions` (supports `managed_oauth` and `byo_credentials`, optional `headless: true` for custom page/channel selectors)
- `GET /v1/connect-sessions/{sessionId}`
- `POST /v1/connect-sessions/{sessionId}/finalize`
- `POST /v1/connections/bluesky/app-password` for Bluesky App Password onboarding

## Zero-Buffering S3 Multipart Media & URL Ingest

- `POST /v1/media/uploads`: returns a presigned single `PUT` (`<= 50 MiB`) or S3 multipart presigned part URLs (`> 50 MiB`, `5 MiB` minimum part size, up to `1 GiB` video cap) with zero API byte buffering and zero re-compression.
- `POST /v1/media/uploads/{mediaId}/parts/resign`: re-signs expired multipart part URLs.
- `POST /v1/media/uploads/{mediaId}/complete` and `DELETE /v1/media/uploads/{mediaId}` (abort).
- `POST /v1/media/from-url`: registers media from an SSRF-checked public `https://` URL.
