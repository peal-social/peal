# Webhooks

The webhooks model's server side: endpoint secrets, deliveries over the
guarded client, and what every other model's facts become as events.

- An endpoint's secret and its header values are drawn and sealed only by
  the routes in `WebhookRoutes.ts` and the public API's webhooks group
  (`../Public/WebhooksGroupLive.ts`): create, rotate, a change of headers,
  through `Issue.ts`. They are shown once, and kept sealed
  (`WebhookVault.ts`); the model's events hold handles, never a secret.
- `Issue.ts` settles what it drew by how the command went: recorded at the
  endpoint's version when it went through (the vault keeps what the model
  says the endpoint holds), abandoned only on a rejection the command
  declares, and kept, recorded at no version, on anything else (a
  `ConsistencyTimeout`, a failed call), since the command may have
  committed. The vault never deletes a row another command has not
  recorded yet, nor one an older version recorded over a newer one.
- A fact becomes an event through `Publish.ts`: its payload is decoded with
  the catalogue's `Told` schema before `PublishEvent`, under
  `webhook:<eventId>` (`webhook:<eventId>/<n>` when one fact makes several).
  A payload carries ids, codes, instants and amounts, never a post's text,
  a handle or an address.
- Deliveries go through `PublicHttp` (`../Outbound/AGENTS.md`), signed as
  `Signature.ts` says. Receivers check that signature: changing its format
  is a change to the public API.
