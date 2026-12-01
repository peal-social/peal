# Webhooks

The webhooks model's server side: endpoint secrets, deliveries over the
guarded client, and what every other model's facts become as events.

- An endpoint's secret and its header values are drawn and sealed only by
  the routes in `WebhookRoutes.ts` (create, rotate, a change of headers,
  through `Issue.ts`), shown once, and kept sealed (`WebhookVault.ts`); the
  model's events hold handles, never a secret.
- A fact becomes an event through `Publish.ts`: its payload is decoded with
  the catalogue's `Told` schema before `PublishEvent`, under
  `webhook:<eventId>` (`webhook:<eventId>/<n>` when one fact makes several).
  A payload carries ids, codes, instants and amounts, never a post's text,
  a handle or an address.
- Deliveries go through `PublicHttp` (`../Outbound/AGENTS.md`), signed as
  `Signature.ts` says. Receivers check that signature: changing its format
  is a change to the public API.
