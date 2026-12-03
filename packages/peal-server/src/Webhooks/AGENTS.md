# Webhooks

Endpoint secret sealing, vault settling, event publishing and delivery signing.

- Only `WebhookRoutes.ts` and `../Public/WebhooksGroupLive.ts` draw and seal
  endpoint secrets and header values, via `Issue.ts`. Values are shown once and
  kept sealed in `WebhookVault.ts`; model events hold handles only.
- `Issue.ts` settles drawn rows in two phases: on command success, records them
  at the endpoint's version in one transaction (deleting replaced rows); on a
  declared command rejection, abandons them; on any other failure
  (`ConsistencyTimeout`, transport error), settles against the aggregate via
  `ReadHoldings` (never a view). Unrecorded rows older than 15 minutes (and
  legacy unversioned rows) are settled by `settleStale` and the daily
  `webhooksSettle` job (`settleAll` in `Jobs.ts`, bounded by `settleWithin`
  and `failuresInARow`). The vault never deletes an unrecorded row or a row at
  a newer version without consulting the aggregate.
- Before drawing for an existing endpoint, `Issue.ts` reads its holdings: it
  seals headers only for the caller's workspace and the model's current origin,
  copies kept values from the active set, and refuses to draw for another
  workspace's endpoint. The model validates the sealed origin and kept headers.
- `Publish.ts` decodes facts against the catalogue's `Told` schema before
  `PublishEvent` under `webhook:<eventId>` (`webhook:<eventId>/<n>` when one
  fact fans out).
- `Signature.ts` defines the delivery signature format verified by receivers:
  changing it is a breaking change to the public API.
