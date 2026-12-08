---
title: A request sent again under its Idempotency-Key gets its first answer back
date: 2026-12-08
summary: Within 24 hours of a success, the same request under the same Idempotency-Key gets its first answer back instead of running again, and the TypeScript SDK now retries keyed writes on that basis.
post: "Send a Peal API request again under the same Idempotency-Key within 24 hours of a success and you get its first answer back, so nothing is posted twice. The TypeScript SDK retries keyed writes on that basis."
---

A request that changes something, sent again under the same `Idempotency-Key` with the same payload within 24 hours of a success, no longer runs again. Peal gives back the first answer, with its status and body, and the header `Peal-Idempotent-Replay: true`. Only the caller who sent the first request gets it back.

While the first request still runs, the same one is refused with `409 idempotency_key_in_use` and a `Retry-After`. Wait that long and send it again under the same key to get the answer. A key reused with a different payload within 30 days is refused with `409 idempotency_key_reused`.

A few operations run again instead, because their answer holds a secret, a value that works once or an address that expires, such as creating a webhook endpoint or a media upload. Their reference pages say so.

The TypeScript SDK adds a key to every `POST`, `PUT` and `PATCH` you send without one, and sends a keyed write again after a dropped connection, a time limit or a `5xx`. It sends once the writes that may have acted outside Peal before failing, such as most ads writes, a mention reply or a workflow trigger: read what is there before you send one of them again. If you host Peal yourself, update the server before the SDK.

See [Idempotency & reliability](https://docs.peal.social/peal-api/conventions/idempotency) for the details.
